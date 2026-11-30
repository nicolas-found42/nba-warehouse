use std::collections::{BTreeMap, BTreeSet};

use chrono::{Datelike, NaiveDate};
use duckdb::{Connection, types::Value as Bind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};

const PAGE_SIZE: usize = 40;
const CAP_SOURCE: &str = "https://pr.nba.com/2026-27-salary-cap/";
const RULE_SOURCE: &str = "https://nbpa.com/cba";
const FIRST_APRON_2027: i64 = 209_015_000;
const SECOND_APRON_2027: i64 = 221_686_000;

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    view: String,
    team_id: String,
    person_id: String,
    person_search: String,
    transaction_id: String,
    from_date: String,
    to_date: String,
    league: String,
    kind: String,
    season: Option<i32>,
    offset: usize,
    imports: Evidence,
    excluded_options: BTreeSet<String>,
    scenario: Option<Scenario>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
struct Evidence {
    trade_assets: Vec<TradeAsset>,
    cap_sheets: Vec<CapSheet>,
    contract_years: Vec<ContractYear>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TradeAsset {
    transaction_id: String,
    asset_id: String,
    asset_type: String,
    label: String,
    person_id: Option<String>,
    from_team_id: Option<String>,
    to_team_id: Option<String>,
    pick_year: Option<i32>,
    pick_round: Option<i32>,
    conditions: Option<String>,
    source: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CapSheet {
    season: i32,
    team_id: String,
    as_of: String,
    source: String,
    active_charges: Option<i64>,
    cap_holds: Option<i64>,
    dead_money: Option<i64>,
    other_charges: Option<i64>,
    exceptions: Option<Vec<Exception>>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Exception {
    name: String,
    balance: i64,
    expires: String,
    kind: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ContractYear {
    id: String,
    person_id: String,
    person_name: String,
    team_id: String,
    season: i32,
    as_of: String,
    source: String,
    obligation: Option<i64>,
    guarantee: Option<i64>,
    option_owner: Option<String>,
    option_state: Option<String>,
    deadline: Option<String>,
    status: Option<String>,
    qualifying_offer: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scenario {
    date: String,
    rule_version: String,
    teams: Vec<ScenarioTeam>,
    assets: Vec<ScenarioAsset>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScenarioTeam {
    name: String,
    apron_salary: Option<i64>,
    post_trade_team_salary: Option<i64>,
    hard_cap: Option<String>,
    roster_count: Option<i32>,
    first_round_years: Option<Vec<i32>>,
    exceptions: Option<Vec<Exception>>,
    source: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScenarioAsset {
    id: String,
    kind: String,
    label: String,
    from: String,
    to: String,
    amount: Option<i64>,
    incoming_amount: Option<i64>,
    outgoing_apron_charge: Option<i64>,
    incoming_apron_charge: Option<i64>,
    standard_slot: Option<bool>,
    eligible: Option<bool>,
    round: Option<i32>,
    year: Option<i32>,
    protection: Option<String>,
    non_simultaneous_exception: Option<String>,
    source: Option<String>,
}

fn date(value: &str) -> AtlasResult<NaiveDate> {
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")?;
    if date.format("%Y-%m-%d").to_string() != value {
        return Err("Use YYYY-MM-DD for dates.".into());
    }
    Ok(date)
}

fn matches_date(value: &str) -> AtlasResult<()> {
    if !value.is_empty() {
        date(value)?;
    }
    Ok(())
}

fn key(value: &str) -> bool {
    value.parse::<i64>().is_ok_and(|id| id > 0) && value.bytes().all(|digit| digit.is_ascii_digit())
}

fn documented(source: &str) -> bool {
    !source.trim().is_empty() && source.len() <= 500
}

fn money(amount: Option<i64>) -> bool {
    amount.is_none_or(|value| (0..=10_000_000_000).contains(&value))
}

impl Evidence {
    fn validate(&self) -> AtlasResult<()> {
        if self.trade_assets.len() + self.cap_sheets.len() + self.contract_years.len() > 5_000 {
            return Err("Import a file with at most 5,000 evidence rows.".into());
        }
        let mut identifiers = BTreeSet::new();
        for asset in &self.trade_assets {
            if asset.transaction_id.is_empty()
                || asset.asset_id.is_empty()
                || asset.label.trim().is_empty()
                || !matches!(
                    asset.asset_type.as_str(),
                    "player" | "pick" | "swap" | "draft_rights" | "cash" | "exception" | "other"
                )
                || !documented(&asset.source)
                || asset.person_id.as_deref().is_some_and(|id| !key(id))
                || asset.pick_round.is_some_and(|round| round < 1)
                || asset.from_team_id.as_deref().is_some_and(|id| !key(id))
                || asset.to_team_id.as_deref().is_some_and(|id| !key(id))
                || asset.from_team_id.is_some() && asset.from_team_id == asset.to_team_id
                || !identifiers.insert((asset.transaction_id.as_str(), asset.asset_id.as_str()))
            {
                return Err("Trade assets require a unique asset ID per transaction, a recognized type, distinct teams when known, a label, and a source.".into());
            }
        }
        let mut sheets = BTreeSet::new();
        for sheet in &self.cap_sheets {
            date(&sheet.as_of)?;
            if !key(&sheet.team_id)
                || !documented(&sheet.source)
                || !(1947..=2200).contains(&sheet.season)
                || ![
                    sheet.active_charges,
                    sheet.cap_holds,
                    sheet.dead_money,
                    sheet.other_charges,
                ]
                .into_iter()
                .all(money)
                || !sheets.insert((&sheet.team_id, sheet.season, &sheet.as_of))
            {
                return Err("Cap sheets require a unique team, season and effective date, nonnegative components, and a source.".into());
            }
            for exception in sheet.exceptions.iter().flatten() {
                date(&exception.expires)?;
                if exception.name.trim().is_empty() || !money(Some(exception.balance)) {
                    return Err(
                        "Exceptions require a name, expiry, and nonnegative balance.".into(),
                    );
                }
            }
        }
        let mut contract_keys = BTreeSet::new();
        for year in &self.contract_years {
            date(&year.as_of)?;
            if let Some(deadline) = &year.deadline {
                date(deadline)?;
            }
            if year.id.trim().is_empty()
                || !key(&year.person_id)
                || !key(&year.team_id)
                || !documented(&year.source)
                || year.person_name.trim().is_empty()
                || !(1947..=2200).contains(&year.season)
                || ![year.obligation, year.guarantee, year.qualifying_offer]
                    .into_iter()
                    .all(money)
                || year
                    .guarantee
                    .zip(year.obligation)
                    .is_some_and(|(guaranteed, obligation)| guaranteed > obligation)
                || !matches!(
                    year.option_owner.as_deref(),
                    None | Some("player" | "team" | "early_termination")
                )
                || !matches!(
                    year.option_state.as_deref(),
                    None | Some("pending" | "exercised" | "declined")
                )
                || (year.option_state.is_some() && year.option_owner.is_none())
                || !matches!(
                    year.status.as_deref(),
                    None | Some("signed" | "unrestricted" | "restricted" | "waived")
                )
                || !contract_keys.insert((year.id.as_str(), year.season, &year.as_of))
            {
                return Err("Contract rows require a unique contract, season and effective date, valid player and team IDs, a source, and consistent amounts and statuses.".into());
            }
        }
        Ok(())
    }
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let selection: Selection = serde_json::from_value(request)?;
    for id in [&selection.team_id, &selection.person_id] {
        if !id.is_empty() && !key(id) {
            return Err("Team and player IDs must be positive integers.".into());
        }
    }
    matches_date(&selection.from_date)?;
    matches_date(&selection.to_date)?;
    if !selection.from_date.is_empty()
        && !selection.to_date.is_empty()
        && selection.from_date > selection.to_date
    {
        return Err("The first date must be on or before the last date.".into());
    }
    if selection
        .season
        .is_some_and(|year| !(1947..=2200).contains(&year))
    {
        return Err("Choose a valid season-ending year.".into());
    }
    selection.imports.validate()?;
    match selection.view.as_str() {
        "validate-import" => Ok(json!(selection.imports)),
        "people-picker" => {
            let needle = selection
                .person_search
                .trim()
                .chars()
                .take(100)
                .collect::<String>();
            Ok(
                json!({"rows":query(db, "SELECT person_id,display_name,from_year,to_year FROM core.dim_person
                 WHERE $1<>'' AND (person_id=try_cast($1 AS BIGINT) OR contains(lower(strip_accents(display_name)),lower(strip_accents($1))))
                 ORDER BY starts_with(lower(display_name),lower($1)) DESC, to_year DESC,display_name,person_id LIMIT 20", &[text(&needle)])?}),
            )
        }
        "transaction-finder" => transactions(db, &selection),
        "trade-assets" => trade_assets(db, &selection),
        "roster-acquisitions" => acquisitions(db, &selection),
        "payroll-explorer" => payroll(db, &selection),
        "contract-outlook" | "free-agent-tracker" => contracts(db, &selection),
        "trade-scenarios" => selection
            .scenario
            .as_ref()
            .map(evaluate)
            .transpose()
            .map(|scenario| json!({"scenario":scenario})),
        _ => Err("Unknown team operations view.".into()),
    }
}

fn choices(db: &Connection) -> AtlasResult<Vec<Value>> {
    query(
        db,
        "SELECT team_id, display_name AS team_name FROM core.dim_team ORDER BY team_name,team_id",
        &[],
    )
}

fn transactions(db: &Connection, selection: &Selection) -> AtlasResult<Value> {
    if !matches!(selection.league.as_str(), "" | "NBA" | "BAA" | "ABA") {
        return Err("Choose NBA, BAA or ABA.".into());
    }
    let kinds = query(
        db,
        "SELECT DISTINCT kind FROM core.fact_transaction ORDER BY kind",
        &[],
    )?;
    if !selection.kind.is_empty() && !kinds.iter().any(|row| row["kind"] == selection.kind) {
        return Err("Choose a transaction type in the warehouse.".into());
    }
    let mut rows = query(db, "
      WITH matching AS (
        SELECT t.* FROM core.fact_transaction t
        WHERE ($1='' OR t.league=$1) AND ($2='' OR t.kind=$2)
          AND ($3='' OR t.transaction_date>=TRY_CAST($3 AS DATE))
          AND ($4='' OR t.transaction_date<=TRY_CAST($4 AS DATE))
          AND ($5='' OR EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.team_id=TRY_CAST($5 AS BIGINT)))
          AND ($6='' OR EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.person_id=TRY_CAST($6 AS BIGINT)))
        ORDER BY transaction_date DESC, transaction_id DESC LIMIT 41 OFFSET $7
      )
      SELECT t.*, (SELECT count(*) FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id) AS party_count,
        (SELECT count(*) FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.team_id IS NULL AND p.person_id IS NULL AND p.coach_key IS NULL) AS unresolved_parties
      FROM matching t ORDER BY transaction_date DESC, transaction_id DESC
    ", &[
        text(&selection.league), text(&selection.kind), text(&selection.from_date), text(&selection.to_date),
        text(&selection.team_id), text(&selection.person_id), Bind::BigInt(i64::try_from(selection.offset.min(100_000))?),
    ])?;
    let more = rows.len() > PAGE_SIZE;
    rows.truncate(PAGE_SIZE);
    Ok(json!({"rows":rows,"more":more,"kinds":kinds,"teams":choices(db)?}))
}

fn trade_assets(db: &Connection, selection: &Selection) -> AtlasResult<Value> {
    if selection.transaction_id.is_empty() {
        let recent = query(
            db,
            "SELECT transaction_id,transaction_date,description,source FROM core.fact_transaction WHERE kind='trade' ORDER BY transaction_date DESC,transaction_id DESC LIMIT 30",
            &[],
        )?;
        return Ok(json!({"rows":recent}));
    }
    let mut result = crate::people::transaction(db, &selection.transaction_id)?;
    let imports = selection
        .imports
        .trade_assets
        .iter()
        .filter(|asset| asset.transaction_id == selection.transaction_id)
        .collect::<Vec<_>>();
    let mut assets = imports
        .iter()
        .map(|asset| serde_json::to_value(asset))
        .collect::<Result<Vec<_>, _>>()?;
    if result["header"]["kind"] == "trade" {
        let observed = match selection.transaction_id.strip_prefix("NBA_") {
            Some(group) => nba_trade_assets(db, group)?,
            None => historical_trade_assets(&result),
        };
        assets.extend(observed.into_iter().filter(|asset| {
            !imports
                .iter()
                .any(|imported| replaces_asset(asset, imported))
        }));
    }
    assets.sort_by(|a, b| {
        (
            a["toTeamId"].as_str(),
            a["fromTeamId"].as_str(),
            a["label"].as_str(),
        )
            .cmp(&(
                b["toTeamId"].as_str(),
                b["fromTeamId"].as_str(),
                b["label"].as_str(),
            ))
    });
    result["assets"] = json!(assets);
    result["teams"] = json!(choices(db)?);
    Ok(result)
}

fn replaces_asset(observed: &Value, imported: &TradeAsset) -> bool {
    if imported.to_team_id.as_deref() != observed["toTeamId"].as_str()
        || imported.from_team_id.as_deref() != observed["fromTeamId"].as_str()
    {
        return false;
    }
    let label = observed["label"].as_str().unwrap_or("");
    label.eq_ignore_ascii_case(&imported.label)
        || (imported.person_id.is_some()
            && imported.person_id.as_deref() == observed["personId"].as_str())
        || (imported.asset_type == "cash" && observed["assetType"] == "cash")
        || (label.eq_ignore_ascii_case("draft consideration")
            && matches!(
                imported.asset_type.as_str(),
                "pick" | "swap" | "draft_rights"
            ))
}

fn historical_trade_assets(detail: &Value) -> Vec<Value> {
    let Some(parties) = detail["parties"].as_array() else {
        return Vec::new();
    };
    let unique = |role: &str| {
        let mut matching = parties.iter().filter(|row| row["role"] == role);
        let row = matching.next()?;
        matching.next().is_none().then_some(row)
    };
    let (Some(person), Some(from), Some(to)) =
        (unique("player"), unique("from_team"), unique("to_team"))
    else {
        return Vec::new();
    };
    if from["team_id"].is_null()
        || to["team_id"].is_null()
        || from["team_id"] == to["team_id"]
        || person["person_name"].is_null()
    {
        return Vec::new();
    }
    let rights = detail["header"]["description"]
        .as_str()
        .is_some_and(|description| description.to_lowercase().contains("draft rights"));
    vec![
        json!({"assetType":if rights {"draft_rights"} else {"player"},"label":person["person_name"],"personId":person["person_id"],"fromTeamId":from["team_id"],"toTeamId":to["team_id"],"source":detail["header"]["source"]}),
    ]
}

fn nba_trade_assets(db: &Connection, group: &str) -> AtlasResult<Vec<Value>> {
    // Only entries stating receipt explicitly carry direction. Generic consideration remains generic.
    let rows = query(db,"SELECT DISTINCT move.description, move.team_id, move.player_id, move.source_file,
        split_part(move.description, ' received ', 2) receipt,
        (SELECT min(id) FROM (
            SELECT t.team_id AS id FROM core.dim_team t
            WHERE lower(t.display_name)=lower(rtrim(split_part(move.description, ' from ', 2), '. '))
            UNION
            SELECT side.team_id AS id FROM raw.nba_player_movement side
            WHERE side.group_sort=move.group_sort AND side.team_id>0 AND contains(side.description,' received ')
              AND lower(split_part(side.description,' received ',1))=lower(rtrim(split_part(move.description,' from ',2),'. '))
            UNION
            SELECT v.team_id AS id FROM core.dim_team_version v
            WHERE year(move.transaction_date) BETWEEN v.valid_from AND coalesce(v.valid_to,9999)
              AND lower(v.full_name)=lower(rtrim(split_part(move.description, ' from ', 2), '. '))
        ) names HAVING count(DISTINCT id)=1) sender_id
        FROM raw.nba_player_movement move WHERE move.group_sort=$1 AND contains(move.description,' received ') AND contains(move.description,' from ')
        ORDER BY move.team_id,move.player_id,move.description,move.source_file",&[text(group)])?;
    Ok(rows.iter().filter_map(|row| {
        let (label, sender) = row["receipt"].as_str()?.rsplit_once(" from ")?;
        let player = row["player_id"].as_str().is_some_and(|id| id != "0");
        let asset_type = if player { "player" } else if label.eq_ignore_ascii_case("cash considerations") { "cash" } else { "other" };
        Some(json!({"assetType":asset_type,"label":label,"personId":player.then_some(&row["player_id"]),"fromTeamId":row["sender_id"],"senderLabel":sender.trim_end_matches('.'),"toTeamId":row["team_id"],"source":row["source_file"]}))
    }).collect())
}

fn acquisitions(db: &Connection, selection: &Selection) -> AtlasResult<Value> {
    let teams = choices(db)?;
    if selection.team_id.is_empty() {
        return Ok(json!({"teams":teams,"rows":[]}));
    }
    let mut rows = query(db, "
      WITH cutoff AS (
        SELECT COALESCE(TRY_CAST($2 AS DATE), GREATEST(
            (SELECT max(r.source_date) FROM raw.nba_roster_capture r WHERE r.team_id=TRY_CAST($1 AS BIGINT)),
            (SELECT max(last_game) FROM core.fact_roster_spell WHERE team_id=TRY_CAST($1 AS BIGINT))
        )) AS as_of
      ), captures AS (
        SELECT r.*, p.available_at FROM raw.nba_roster_capture r
        JOIN raw.nba_roster_publication p USING (source_url,sha256)
        CROSS JOIN cutoff
        WHERE r.team_id=TRY_CAST($1 AS BIGINT) AND r.source_date BETWEEN as_of - 14 AND as_of
          AND CAST(p.available_at AT TIME ZONE 'America/New_York' AS DATE)<=as_of
        QUALIFY p.available_at=max(p.available_at) OVER ()
      ), cohort AS (
        SELECT c.person_id, c.player_name, c.source_date, c.source_url AS roster_source,
          'dated roster capture' AS membership
        FROM (SELECT DISTINCT person_id,player_name,source_date,source_url FROM captures) c
        QUALIFY count(*) OVER (PARTITION BY c.person_id)=1
        UNION ALL
        SELECT DISTINCT s.person_id,p.display_name,as_of,NULL,'observed roster spell'
        FROM core.fact_roster_spell s JOIN core.dim_person p USING (person_id) CROSS JOIN cutoff
        WHERE s.team_id=TRY_CAST($1 AS BIGINT) AND as_of BETWEEN s.start_date AND s.end_date
          AND NOT EXISTS (SELECT 1 FROM captures)
      )
      SELECT c.person_id, c.player_name, c.membership, c.source_date, c.roster_source, cut.as_of,
        spell.first_game, CASE WHEN d.draft_year IS NOT NULL THEN 'drafted' ELSE move.kind END AS acquisition,
        CASE WHEN d.draft_year IS NULL THEN move.transaction_date END AS acquisition_date, d.draft_year,
        CASE WHEN d.draft_year IS NULL THEN move.transaction_id END AS transaction_id,
        CASE WHEN d.draft_year IS NOT NULL THEN 'warehouse draft record' ELSE move.source END AS acquisition_source
      FROM cohort c CROSS JOIN cutoff cut
      LEFT JOIN LATERAL (
        SELECT s.* FROM core.fact_roster_spell s
        WHERE s.person_id=c.person_id AND s.team_id=TRY_CAST($1 AS BIGINT) AND s.start_date<=cut.as_of
        ORDER BY s.start_date DESC,s.spell_no DESC LIMIT 1
      ) spell ON true
      LEFT JOIN LATERAL (
        SELECT t.* FROM core.fact_transaction t
        WHERE t.kind IN ('signed','trade','claimed_waivers','drafted')
          AND t.transaction_date BETWEEN coalesce(spell.first_game,cut.as_of)-180 AND least(coalesce(spell.first_game,cut.as_of),cut.as_of)
          AND EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.person_id=c.person_id)
          AND (
           (t.kind IN ('signed','claimed_waivers') AND EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id
                  AND p.team_id=TRY_CAST($1 AS BIGINT) AND (p.person_id=c.person_id OR p.role='to_team')))
           OR (t.kind='trade' AND t.source='nba_player_movement' AND EXISTS (SELECT 1 FROM raw.nba_player_movement m
                WHERE 'NBA_' || m.group_sort=t.transaction_id AND m.player_id=c.person_id AND m.team_id=TRY_CAST($1 AS BIGINT)
                  AND contains(m.description,' received ') AND contains(m.description,' from ')))
           OR (t.kind IN ('trade','drafted') AND EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id
                  AND p.team_id=TRY_CAST($1 AS BIGINT) AND p.role='to_team')
              AND (SELECT count(DISTINCT p2.team_id) FROM core.bridge_transaction_party p2 WHERE p2.transaction_id=t.transaction_id AND p2.role='to_team')=1
              AND (SELECT count(DISTINCT p2.person_id) FROM core.bridge_transaction_party p2 WHERE p2.transaction_id=t.transaction_id)=1)
          )
        ORDER BY t.transaction_date DESC,t.transaction_id DESC LIMIT 1
      ) move ON true
      LEFT JOIN LATERAL (
        SELECT d.draft_year FROM core.fact_draft_pick d
        WHERE d.person_id=c.person_id AND d.team_id=TRY_CAST($1 AS BIGINT)
          AND d.draft_year BETWEEN year(spell.first_game)-1 AND year(spell.first_game)
          AND NOT EXISTS (SELECT 1 FROM core.fact_roster_spell other WHERE other.person_id=c.person_id AND other.first_game<spell.first_game)
          AND NOT EXISTS (SELECT 1 FROM core.fact_transaction t WHERE t.kind IN ('trade','sold')
             AND t.transaction_date BETWEEN make_date(d.draft_year,1,1) AND spell.first_game
             AND EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.person_id=c.person_id)
             AND EXISTS (SELECT 1 FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id AND p.team_id=TRY_CAST($1 AS BIGINT) AND p.role='from_team'))
        ORDER BY d.draft_year DESC LIMIT 1
      ) d ON move.kind IS NULL OR move.kind='signed'
      ORDER BY c.player_name, c.person_id
    ", &[text(&selection.team_id),text(&selection.to_date)])?;
    let as_of = rows
        .first()
        .and_then(|row| row["as_of"].as_str())
        .unwrap_or(&selection.to_date)
        .to_owned();
    for row in &mut rows {
        row.as_object_mut().map(|record| record.remove("as_of"));
    }
    Ok(json!({"teams":teams,"rows":rows,"asOf":as_of}))
}

fn thresholds(season: Option<i32>) -> Value {
    let (salary_cap, tax_level, first_apron, second_apron, source) = match season {
        Some(2024) => (
            136_021_000,
            165_294_000,
            172_346_000,
            182_794_000,
            "https://www.nba.com/news/nba-sets-salary-cap-at-136-million-for-2023-24-season",
        ),
        Some(2025) => (
            140_588_000,
            170_814_000,
            178_132_000,
            188_931_000,
            "https://pr.nba.com/2024-25-nba-season-salary-cap/",
        ),
        Some(2026) => (
            154_647_000,
            187_895_000,
            195_945_000,
            207_824_000,
            "https://pr.nba.com/nba-salary-cap-2025-26-season/",
        ),
        Some(2027) => (
            164_961_000,
            200_428_000,
            FIRST_APRON_2027,
            SECOND_APRON_2027,
            CAP_SOURCE,
        ),
        _ => return Value::Null,
    };
    json!({"salary_cap":salary_cap,"tax_level":tax_level,"first_apron":first_apron,"second_apron":second_apron,"source":source})
}

fn payroll(db: &Connection, selection: &Selection) -> AtlasResult<Value> {
    let teams = choices(db)?;
    let seasons = query(
        db,
        "SELECT DISTINCT season_end_year FROM core.fact_player_salary WHERE ($1='' OR team_id=TRY_CAST($1 AS BIGINT)) ORDER BY season_end_year DESC",
        &[text(&selection.team_id)],
    )?;
    let season = selection.season.or_else(|| {
        seasons
            .first()
            .and_then(|r| r["season_end_year"].as_i64())
            .map(|year| year as i32)
    });
    if selection.team_id.is_empty() {
        return Ok(json!({"teams":teams,"seasons":seasons,"rows":[]}));
    }
    let rows = query(db, "
        SELECT s.*, p.display_name,
          (SELECT count(*) FROM core.fact_player_salary o WHERE o.season_end_year=s.season_end_year AND o.person_id=s.person_id) reported_teams
        FROM core.fact_player_salary s LEFT JOIN core.dim_person p USING (person_id)
        WHERE team_id=TRY_CAST($1 AS BIGINT) AND season_end_year=$2 ORDER BY salary_usd DESC,person_id
    ", &[text(&selection.team_id),Bind::Int(season.unwrap_or_default())])?;
    let total = if rows.is_empty() {
        None
    } else {
        Some(
            rows.iter()
                .map(|row| row["salary_usd"].as_i64().unwrap_or_default())
                .sum::<i64>(),
        )
    };
    let sheet = selection
        .imports
        .cap_sheets
        .iter()
        .filter(|sheet| {
            sheet.team_id == selection.team_id
                && Some(sheet.season) == season
                && (selection.to_date.is_empty() || sheet.as_of <= selection.to_date)
        })
        .max_by_key(|sheet| &sheet.as_of);
    let accounted_total = sheet.and_then(|sheet| {
        Some(sheet.active_charges? + sheet.cap_holds? + sheet.dead_money? + sheet.other_charges?)
    });
    let mut season_choices = seasons
        .iter()
        .filter_map(|row| row["season_end_year"].as_i64())
        .collect::<BTreeSet<_>>();
    season_choices.extend(
        selection
            .imports
            .cap_sheets
            .iter()
            .filter(|sheet| sheet.team_id == selection.team_id)
            .map(|sheet| i64::from(sheet.season)),
    );
    Ok(
        json!({"teams":teams,"seasons":season_choices.into_iter().rev().map(|year|json!({"season_end_year":year})).collect::<Vec<_>>(),
        "season":season,"rows":rows,"reportedTotal":total,"thresholds":thresholds(season),"capSheet":sheet,"accountedTotal":accounted_total}),
    )
}

fn contracts(db: &Connection, selection: &Selection) -> AtlasResult<Value> {
    let select_latest = |year: &&ContractYear| {
        (selection.team_id.is_empty() || selection.team_id == year.team_id)
            && (selection.person_id.is_empty() || selection.person_id == year.person_id)
            && selection.season.is_none_or(|season| season == year.season)
            && (selection.to_date.is_empty() || year.as_of <= selection.to_date)
    };
    let mut known = BTreeMap::<(&str, i32), &ContractYear>::new();
    for year in selection
        .imports
        .contract_years
        .iter()
        .filter(|year| selection.to_date.is_empty() || year.as_of <= selection.to_date)
    {
        let slot = known.entry((year.id.as_str(), year.season)).or_insert(year);
        if year.as_of > slot.as_of {
            *slot = year;
        }
    }
    let mut known = known
        .into_values()
        .filter(select_latest)
        .collect::<Vec<_>>();
    known.sort_by_key(|year| {
        (
            std::cmp::Reverse(year.season),
            year.deadline.as_deref(),
            year.person_name.as_str(),
            year.id.as_str(),
        )
    });
    let mut projection = BTreeMap::<i32, (i64, i64, usize, usize)>::new();
    let mut rows = Vec::new();
    for year in &known {
        let excluded = selection
            .excluded_options
            .contains(&format!("{}:{}", year.id, year.season));
        let optional = year.option_owner.is_some()
            && !matches!(year.option_state.as_deref(), Some("exercised" | "declined"));
        let base = match (year.option_owner.as_deref(), year.option_state.as_deref()) {
            (Some("early_termination"), Some("exercised"))
            | (Some("player" | "team"), Some("declined")) => Some(0),
            (_, _) if optional && excluded => Some(0),
            _ => year.obligation,
        };
        let projected = if year.status.as_deref() == Some("waived") {
            None
        } else {
            base
        };
        let (sum, known_guarantees, missing, missing_guarantees) =
            projection.entry(year.season).or_default();
        *sum += projected.unwrap_or_default();
        *known_guarantees += year.guarantee.unwrap_or_default();
        *missing += usize::from(projected.is_none());
        *missing_guarantees += usize::from(year.guarantee.is_none());
        let mut row = serde_json::to_value(year)?;
        row["optionKey"] = json!(format!("{}:{}", year.id, year.season));
        row["optionEditable"] = json!(optional);
        row["included"] = json!(!excluded);
        row["projectedObligation"] = json!(projected);
        rows.push(row);
    }
    let projections = projection.into_iter().rev().map(|(season,(sum,guarantees,missing,missing_guarantees))|json!({
        "season":season,"imported_obligations":(missing==0).then_some(sum),"imported_guarantees":(missing_guarantees==0).then_some(guarantees),
        "missing_obligations":missing,"missing_guarantees":missing_guarantees
    })).collect::<Vec<_>>();
    let mut observed: Vec<Value> = if !selection.team_id.is_empty()
        || !selection.person_id.is_empty()
    {
        query(db,"SELECT s.season_end_year,s.person_id,s.team_id,p.display_name,t.display_name AS team_name,s.salary_usd,s.source,s.sources_agreeing
         FROM core.fact_player_salary s LEFT JOIN core.dim_person p USING(person_id) LEFT JOIN core.dim_team t USING(team_id)
         WHERE ($1='' OR s.team_id=TRY_CAST($1 AS BIGINT)) AND ($2='' OR s.person_id=TRY_CAST($2 AS BIGINT)) AND ($3=0 OR s.season_end_year=$3)
         ORDER BY season_end_year DESC,display_name,team_id LIMIT 2001",
        &[text(&selection.team_id),text(&selection.person_id),Bind::Int(selection.season.unwrap_or_default())])?
    } else {
        Vec::new()
    };
    let observed_limited = observed.len() > 2000;
    observed.truncate(2000);
    {
        observed.retain(|row| {
            !known.iter().any(|contract| {
                json!(contract.person_id) == row["person_id"]
                    && json!(contract.team_id) == row["team_id"]
                    && json!(contract.season) == row["season_end_year"]
            })
        });
    }
    Ok(
        json!({"teams":choices(db)?,"rows":rows,"reported":observed,"reportedLimited":observed_limited,"projections":projections}),
    )
}

fn rule(title: &str, outcome: Option<bool>, explanation: &str) -> Value {
    json!({"rule":title,"result":match outcome{ Some(true)=>"Pass",Some(false)=>"Fail",None=>"Unknown"},"explanation":explanation})
}

fn evaluate(scenario: &Scenario) -> AtlasResult<Value> {
    let effective = date(&scenario.date)?;
    if !(2..=5).contains(&scenario.teams.len()) || scenario.assets.len() > 150 {
        return Err("Use two to five teams and at most 150 assets.".into());
    }
    let names = scenario
        .teams
        .iter()
        .map(|team| team.name.trim())
        .collect::<BTreeSet<_>>();
    if names.len() != scenario.teams.len()
        || names.contains("")
        || scenario
            .teams
            .iter()
            .any(|team| team.name.trim() != team.name)
    {
        return Err("Assign each team a different nonempty name.".into());
    }
    for team in &scenario.teams {
        if !money(team.apron_salary)
            || !money(team.post_trade_team_salary)
            || !matches!(
                team.hard_cap.as_deref(),
                None | Some("none" | "first" | "second")
            )
            || team
                .roster_count
                .is_some_and(|total| !(0..=30).contains(&total))
            || team.first_round_years.as_ref().is_some_and(|years| {
                years.len() > 28 || years.iter().any(|year| !(1947..=2200).contains(year))
            })
        {
            return Err("Enter valid apron, roster and pick inputs for each team.".into());
        }
        for exception in team.exceptions.iter().flatten() {
            date(&exception.expires)?;
            if !money(Some(exception.balance)) || exception.name.trim().is_empty() {
                return Err(
                    "Scenario exceptions need a name, expiry, and nonnegative balance.".into(),
                );
            }
        }
    }
    let mut asset_ids = BTreeSet::new();
    for asset in &scenario.assets {
        if !asset_ids.insert(asset.id.as_str())
            || asset.id.trim().is_empty()
            || asset.label.trim().is_empty()
            || asset.from == asset.to
            || !names.contains(asset.from.as_str())
            || !names.contains(asset.to.as_str())
            || !matches!(asset.kind.as_str(), "player" | "pick" | "swap" | "cash")
            || !money(asset.amount)
            || !money(asset.incoming_amount)
            || !money(asset.incoming_apron_charge)
            || !money(asset.outgoing_apron_charge)
            || asset.round.is_some_and(|round| !(1..=2).contains(&round))
            || asset
                .year
                .is_some_and(|year| !(1947..=2200).contains(&year))
        {
            return Err("Each asset needs a unique ID, a recognized type, a label, and different teams. Amounts and pick inputs must be valid.".into());
        }
    }
    let season = effective.year() + i32::from(effective.month() >= 7);
    let supported = scenario.rule_version == "nba-2023-cba-2026-27"
        && season == 2027
        && effective >= NaiveDate::from_ymd_opt(2026, 11, 1).unwrap()
        && effective <= NaiveDate::from_ymd_opt(2027, 2, 11).unwrap();
    let mut results = Vec::new();
    for team in &scenario.teams {
        let incoming = scenario
            .assets
            .iter()
            .filter(|asset| asset.to == team.name)
            .collect::<Vec<_>>();
        let outgoing = scenario
            .assets
            .iter()
            .filter(|asset| asset.from == team.name)
            .collect::<Vec<_>>();
        let player_out = outgoing
            .iter()
            .filter(|asset| asset.kind == "player")
            .collect::<Vec<_>>();
        let player_in = incoming
            .iter()
            .filter(|asset| asset.kind == "player")
            .collect::<Vec<_>>();
        let add = player_in
            .iter()
            .map(|asset| asset.incoming_amount)
            .sum::<Option<i64>>();
        let subtract = player_out
            .iter()
            .map(|asset| asset.amount)
            .sum::<Option<i64>>();
        let delta = add.zip(subtract).map(|(add, subtract)| add - subtract);
        let apron_add = player_in
            .iter()
            .map(|asset| asset.incoming_apron_charge)
            .sum::<Option<i64>>();
        let apron_subtract = player_out
            .iter()
            .map(|asset| asset.outgoing_apron_charge)
            .sum::<Option<i64>>();
        let apron_delta = apron_add
            .zip(apron_subtract)
            .map(|(incoming, outgoing)| incoming - outgoing);
        let projected = team
            .apron_salary
            .zip(apron_delta)
            .map(|(salary, delta)| salary + delta);
        let hard_cap = match (supported, team.hard_cap.as_deref(), projected) {
            (true, Some("none"), _) => Some(true),
            (true, Some("first"), Some(salary)) => Some(salary <= FIRST_APRON_2027),
            (true, Some("second"), Some(salary)) => Some(salary <= SECOND_APRON_2027),
            _ => None,
        };
        let exceptional = player_in
            .iter()
            .filter_map(|asset| {
                asset
                    .non_simultaneous_exception
                    .as_deref()
                    .map(|name| (name, *asset))
            })
            .collect::<Vec<_>>();
        let exception_kind = |name: &str| {
            team.exceptions
                .as_ref()?
                .iter()
                .find(|item| item.name == name)?
                .kind
                .as_deref()
        };
        let apron_match = if player_in.is_empty() {
            Some(true)
        } else if supported && projected.is_some_and(|salary| salary > FIRST_APRON_2027) {
            if exceptional
                .iter()
                .any(|(name, _)| exception_kind(name) == Some("standard_prior_year"))
            {
                Some(false)
            } else if exceptional.is_empty() {
                delta.and_then(|change| match change {
                    ..=0 => Some(true),
                    250_001.. => Some(false),
                    _ => team
                        .post_trade_team_salary
                        .map(|salary| salary <= FIRST_APRON_2027),
                })
            } else {
                None
            }
        } else {
            None
        };
        let second_apron = match (supported, projected) {
            (true, Some(salary)) if salary <= SECOND_APRON_2027 => Some(true),
            (true, Some(_))
                if outgoing.iter().any(|asset| asset.kind == "cash")
                    || exceptional.iter().any(|(name, _)| {
                        matches!(exception_kind(name), Some("aggregated" | "sign_and_trade"))
                    }) =>
            {
                Some(false)
            }
            (true, Some(_))
                if !exceptional.is_empty() || (player_out.len() > 1 && !player_in.is_empty()) =>
            {
                None
            }
            (true, Some(_)) => Some(true),
            _ => None,
        };
        let eligibility = if player_out.iter().any(|asset| asset.eligible == Some(false)) {
            Some(false)
        } else if player_out.iter().all(|asset| asset.eligible == Some(true)) {
            Some(true)
        } else {
            None
        };
        let known_slots = |assets: &[&&ScenarioAsset]| {
            assets
                .iter()
                .map(|asset| asset.standard_slot.map(i32::from))
                .sum::<Option<i32>>()
        };
        let slot_delta = known_slots(&player_in)
            .zip(known_slots(&player_out))
            .map(|(incoming, outgoing)| incoming - outgoing);
        let roster = team
            .roster_count
            .zip(slot_delta)
            .map(|(count, delta)| count + delta);
        let maximum = if supported {
            roster.map(|count| (0..=15).contains(&count))
        } else {
            None
        };
        let mut exception_amounts = BTreeMap::<&str, Option<i64>>::new();
        for (name, asset) in exceptional {
            let value = exception_amounts.entry(name).or_insert(Some(0));
            *value = value
                .zip(asset.incoming_amount)
                .map(|(total, amount)| total + amount);
        }
        let exception_checks = exception_amounts
            .iter()
            .map(|(name, amount)| {
                if !supported {
                    return None;
                }
                let records = team.exceptions.as_ref()?;
                let record = records.iter().find(|entry| entry.name == *name);
                match record {
                    Some(record) => Some(
                        date(&record.expires).ok()? >= effective && (*amount)? <= record.balance,
                    ),
                    None => Some(false),
                }
            })
            .collect::<Vec<_>>();
        let exception_check = if exception_checks.contains(&Some(false)) {
            Some(false)
        } else if exception_checks.iter().all(|check| *check == Some(true)) {
            Some(true)
        } else {
            None
        };
        let pick_inputs = incoming
            .iter()
            .chain(&outgoing)
            .filter(|asset| matches!(asset.kind.as_str(), "pick" | "swap"))
            .collect::<Vec<_>>();
        let picks = if pick_inputs.is_empty() {
            Some(true)
        } else if supported
            && pick_inputs.iter().all(|asset| {
                asset.kind == "pick"
                    && asset.protection.as_deref() == Some("unprotected")
                    && asset.round.is_some()
                    && asset.year.is_some()
            })
        {
            team.first_round_years.as_ref().map(|baseline| {
                let mut years = BTreeMap::<i32, u32>::new();
                for year in baseline {
                    *years.entry(*year).or_default() += 1;
                }
                let mut supplies_outgoing_pick = true;
                for asset in &outgoing {
                    if asset.round == Some(1) && asset.kind == "pick" {
                        let count = years.entry(asset.year.unwrap()).or_default();
                        supplies_outgoing_pick &= *count > 0;
                        *count = count.saturating_sub(1);
                    }
                }
                for year in incoming
                    .iter()
                    .filter(|asset| asset.round == Some(1) && asset.kind == "pick")
                    .filter_map(|asset| asset.year)
                {
                    *years.entry(year).or_default() += 1;
                }
                let available = |year| years.get(&year).copied().unwrap_or(0) > 0;
                supplies_outgoing_pick
                    && (season..season + 6).all(|year| available(year) || available(year + 1))
            })
        } else {
            None
        };
        let mut checks = vec![
            rule(
                "Existing hard cap",
                hard_cap,
                "Uses the imported hard-cap tier and projected Apron Team Salary.",
            ),
            rule(
                "First-apron matching",
                apron_match,
                "Checks matching above the first apron when no separate exception is used. The $250,000 allowance requires post-trade Team Salary at or below the first apron.",
            ),
            rule(
                "Second-apron restrictions",
                second_apron,
                "Checks outgoing cash and identified prohibited exceptions. Multiple outgoing player contracts need allocation details to assess aggregation.",
            ),
            rule(
                "Trade eligibility",
                eligibility,
                "Uses supplied eligibility for outgoing players, including consent and waiting periods when known.",
            ),
            rule(
                "Roster maximum",
                maximum,
                "Uses the supplied standard-slot count and each player’s slot classification. The check is scoped to the regular-season window supported here.",
            ),
            rule(
                "Named exception balance and expiry",
                exception_check,
                "Compares the combined incoming charge with the supplied exception and effective date. Eligibility for the exception is evaluated separately.",
            ),
            rule(
                "Consecutive first-round draft years",
                picks,
                "Uses the supplied complete inventory of years with an available first-round selection. Protected picks and swaps need conditional ownership inputs.",
            ),
        ];
        checks.push(rule("Additional CBA and league review",None,"These results cover the listed rules. Team Salary adjustments, newly triggered hard caps, ownership, league approvals and other exceptions may require further evidence."));
        results.push(json!({"team":team.name,"source":team.source,"incoming":incoming.len(),"outgoing":outgoing.len(),"incoming_salary":add,
            "outgoing_salary":subtract,"salary_delta":delta,"apron_delta":apron_delta,"projected_apron_salary":projected,"standard_roster_projection":roster,"checks":checks}));
    }
    Ok(
        json!({"teams":results,"ruleVersion":scenario.rule_version,"ruleSupported":supported,"ruleSource":RULE_SOURCE,"seasonSource":CAP_SOURCE}),
    )
}

#[cfg(test)]
#[path = "front_office_tests.rs"]
mod tests;
