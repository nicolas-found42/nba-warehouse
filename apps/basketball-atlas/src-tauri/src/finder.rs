use chrono::NaiveDate;
use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};

mod period_stats;

mod game_context;
mod player_context;
mod published;

const PAGE: u32 = 30;
const MAX_ADDITIONAL_CONDITIONS: usize = 5;

#[derive(Clone, Deserialize, serde::Serialize)]
struct StatCondition {
    metric: String,
    minimum: Option<f64>,
    maximum: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(default)]
struct Filters {
    mode: String,
    subject: String,
    league: String,
    stage: String,
    season_from: String,
    season_to: String,
    date_from: String,
    date_to: String,
    person: String,
    team: String,
    opponent: String,
    side: String,
    outcome: String,
    team_season_result: String,
    metric: String,
    minimum: Option<f64>,
    maximum: Option<f64>,
    conditions: Vec<StatCondition>,
    game_filter_conditions: Vec<StatCondition>,
    count_by: String,
    span_min_matches: Option<u32>,
    span_game_conditions: Vec<StatCondition>,
    known_appearances_only: bool,
    qualification: u32,
    qualification_kind: String,
    group: String,
    calculation: String,
    order: String,
    length: u32,
    anchor: String,
    period: String,
    period_report: String,
    offset: u32,
    question: String,
    #[serde(flatten)]
    game_context: game_context::GameContext,
    #[serde(flatten)]
    player_context: player_context::PlayerContext,
}

impl Default for Filters {
    fn default() -> Self {
        Self {
            mode: "games".into(),
            subject: "player".into(),
            league: String::new(),
            stage: "Regular".into(),
            season_from: String::new(),
            season_to: String::new(),
            date_from: String::new(),
            date_to: String::new(),
            person: String::new(),
            team: String::new(),
            opponent: String::new(),
            side: String::new(),
            outcome: String::new(),
            team_season_result: String::new(),
            metric: "points".into(),
            minimum: None,
            maximum: None,
            conditions: Vec::new(),
            game_filter_conditions: Vec::new(),
            count_by: "entity".into(),
            span_min_matches: None,
            span_game_conditions: Vec::new(),
            known_appearances_only: false,
            qualification: 1,
            qualification_kind: "games".into(),
            group: "season".into(),
            calculation: "total".into(),
            order: "desc".into(),
            length: 3,
            anchor: "rolling".into(),
            period: String::new(),
            period_report: "details".into(),
            offset: 0,
            question: String::new(),
            game_context: game_context::GameContext::default(),
            player_context: player_context::PlayerContext::default(),
        }
    }
}

struct Metric {
    key: &'static str,
    name: &'static str,
    denominator: Option<&'static str>,
}

fn metric(key: &str) -> AtlasResult<Metric> {
    let (key, name, denominator) = match key {
        "points" => ("points", "Points", None),
        "rebounds" => ("rebounds", "Rebounds", None),
        "offensive_rebounds" => ("offensive_rebounds", "Offensive rebounds", None),
        "defensive_rebounds" => ("defensive_rebounds", "Defensive rebounds", None),
        "assists" => ("assists", "Assists", None),
        "steals" => ("steals", "Steals", None),
        "blocks" => ("blocks", "Blocks", None),
        "turnovers" => ("turnovers", "Turnovers", None),
        "fouls" => ("fouls", "Personal fouls", None),
        "plus_minus" => ("plus_minus", "Plus/minus", None),
        "double_doubles" => ("double_doubles", "Double-doubles", None),
        "triple_doubles" => ("triple_doubles", "Triple-doubles", None),
        "minutes" => ("minutes", "Minutes", None),
        "field_goals" => ("field_goals", "Field goals made", None),
        "field_goal_attempts" => ("field_goal_attempts", "Field goal attempts", None),
        "two_pointers" => ("two_pointers", "Two-pointers made", None),
        "two_point_attempts" => ("two_point_attempts", "Two-point attempts", None),
        "threes" => ("threes", "Three-pointers made", None),
        "three_point_attempts" => ("three_point_attempts", "Three-point attempts", None),
        "free_throws" => ("free_throws", "Free throws made", None),
        "free_throw_attempts" => ("free_throw_attempts", "Free throw attempts", None),
        "wins" => ("wins", "Wins", None),
        "field_goal_pct" => (
            "field_goals",
            "Field goal percentage",
            Some("field_goal_attempts"),
        ),
        "three_point_pct" => (
            "threes",
            "Three-point percentage",
            Some("three_point_attempts"),
        ),
        "free_throw_pct" => (
            "free_throws",
            "Free throw percentage",
            Some("free_throw_attempts"),
        ),
        "two_point_pct" => (
            "two_pointers",
            "Two-point percentage",
            Some("two_point_attempts"),
        ),
        "effective_field_goal_pct" => (
            "effective_field_goals",
            "Effective field goal percentage",
            Some("field_goal_attempts"),
        ),
        "true_shooting_pct" => (
            "points",
            "True shooting percentage",
            Some("true_shooting_denominator"),
        ),
        "margin" => ("margin", "Margin", None),
        "opponent_points" => ("opponent_points", "Opponent points", None),
        "combined_points" => ("combined_points", "Combined points", None),
        _ => return Err("Choose a supported basketball metric.".into()),
    };
    Ok(Metric {
        key,
        name,
        denominator,
    })
}

fn subject_metric(key: &str, subject: &str) -> AtlasResult<Metric> {
    let metric = metric(key)?;
    let supported = match key {
        "plus_minus" | "double_doubles" | "triple_doubles" => subject == "player",
        "opponent_points" => subject == "team",
        "combined_points" => subject == "fixture",
        "points" | "margin" => true,
        _ => subject != "fixture",
    };
    if !supported {
        return Err("Choose a metric supported by the selected result type.".into());
    }
    Ok(metric)
}

fn aggregate_label(metric: &Metric, calculation: &str) -> String {
    minute_scale(metric, calculation).map_or_else(
        || metric.name.into(),
        |scale| format!("{} per {scale} minutes", metric.name),
    )
}

const SCOPE: &str = "
WITH filters AS (
    SELECT $1::VARCHAR league, $2::VARCHAR stage, $3::VARCHAR season_from, $4::VARCHAR season_to,
           $5::DATE date_from, $6::DATE date_to, $7::BIGINT person, $8::BIGINT team, $9::BIGINT opponent,
           $10::VARCHAR side, $11::VARCHAR outcome
), fixtures AS (
    SELECT g.*, r.home_score, r.away_score, r.winner_team_id,
           r.home_score + r.away_score AS combined_points,
           ot.last_period, coalesce(ot.is_overtime, r.is_overtime) AS is_overtime,
           native.game_label, native.series_game_number,
           (CASE WHEN ep.game_id IS NOT NULL THEN ep.regulation_periods ELSE 4 END) AS regulation_periods,
           ep.game_id IS NOT NULL AS special_format
    FROM core.game_all_leagues g
    JOIN core.game_result_all_leagues r USING (game_id)
    LEFT JOIN core.dim_game native USING (game_id)
    LEFT JOIN core.game_overtime ot USING (game_id)
    LEFT JOIN core.event_period_format ep USING (game_id)
    CROSS JOIN filters f
    WHERE (f.league = '' OR f.league = g.league)
      AND (f.stage = '' OR f.stage = g.season_type)
      AND (f.season_from = '' OR g.season_year >= f.season_from)
      AND (f.season_to = '' OR g.season_year <= f.season_to)
      AND (f.date_from IS NULL OR g.game_date >= f.date_from)
      AND (f.date_to IS NULL OR g.game_date <= f.date_to)
      AND (f.team IS NULL OR f.team IN (g.home_team_id,g.away_team_id))
      AND (f.opponent IS NULL OR f.opponent IN (g.home_team_id,g.away_team_id))
), sides AS (
    SELECT g.*, s.team_id, s.opponent_id, CASE WHEN s.home THEN 'home' ELSE 'away' END AS side,
           g.winner_team_id = s.team_id AS won,
           CASE WHEN s.home THEN g.home_score ELSE g.away_score END AS score,
           CASE WHEN s.home THEN g.away_score ELSE g.home_score END AS opponent_points,
           CASE WHEN s.home THEN g.home_score-g.away_score ELSE g.away_score-g.home_score END AS margin
    FROM fixtures g
    CROSS JOIN LATERAL (VALUES (g.home_team_id,g.away_team_id,true),(g.away_team_id,g.home_team_id,false))
       AS s(team_id,opponent_id,home)
)
";

const PLAYER_BOXES: &str = "
    SELECT b.game_id,b.team_id,b.person_id,b.participation_status AS participation,b.points,b.reb AS rebounds,
           b.assists,b.steals,b.blocks,b.num_minutes AS minutes,b.fg3m AS threes,b.fgm AS field_goals,
           b.fga AS field_goal_attempts,b.fg3a AS three_point_attempts,b.ftm AS free_throws,
           b.fta AS free_throw_attempts,b.oreb AS offensive_rebounds,b.dreb AS defensive_rebounds,
           b.turnovers,b.fouls_personal AS fouls,b.plus_minus,'NBA/BAA box score' AS source
    FROM core.fact_player_game_stats b SEMI JOIN fixtures g USING (game_id)
    CROSS JOIN filters f WHERE f.person IS NULL OR b.person_id = f.person
    UNION ALL
    SELECT b.game_id,b.team_id,b.person_id,b.participation_status,b.pts,b.reb,b.ast,b.stl,b.blk,
           CASE WHEN contains(b.minutes_text, ':')
                THEN try_cast(split_part(b.minutes_text, ':', 1) AS DOUBLE) +
                     try_cast(split_part(b.minutes_text, ':', 2) AS DOUBLE) / 60
                ELSE try_cast(b.minutes_text AS DOUBLE) END,
           b.fg3m,b.fgm,b.fga,b.fg3a,b.ftm,b.fta,b.oreb,b.dreb,b.tov,b.pf,NULL,b.box_source
    FROM core.aba_player_game_stats b SEMI JOIN fixtures g USING (game_id)
    CROSS JOIN filters f WHERE f.person IS NULL OR b.person_id = f.person
";

const TEAM_BOXES: &str = "
    SELECT b.game_id,b.team_id,b.reb AS rebounds,b.ast AS assists,b.stl AS steals,b.blk AS blocks,
           b.min AS minutes,b.fg3m AS threes,b.fgm AS field_goals,b.fga AS field_goal_attempts,
           b.fg3a AS three_point_attempts,b.ftm AS free_throws,b.fta AS free_throw_attempts,
           b.oreb AS offensive_rebounds,b.dreb AS defensive_rebounds,b.tov AS turnovers,b.pf AS fouls,'NBA/BAA box score' AS source
    FROM core.fact_team_game_stats b SEMI JOIN fixtures g USING (game_id)
    UNION ALL
    SELECT b.game_id,b.team_id,b.reb,b.ast,b.stl,b.blk,NULL,b.fg3m,b.fgm,b.fga,b.fg3a,b.ftm,b.fta,
           b.oreb,b.dreb,b.tov,b.pf,b.box_source
    FROM core.aba_team_game_stats b SEMI JOIN fixtures g USING (game_id)
";

fn choice(value: &str, allowed: &[&str]) -> AtlasResult<()> {
    if !allowed.contains(&value) {
        return Err(format!("Unsupported finder option: {value}").into());
    }
    Ok(())
}

pub(crate) fn date(value: &str) -> AtlasResult<Bind> {
    if value.is_empty() {
        return Ok(Bind::Null);
    }
    NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| "Use dates in YYYY-MM-DD format.")?;
    Ok(text(value))
}

pub(crate) fn season(value: &str) -> AtlasResult<String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    let start = value.split('-').next().unwrap_or("").parse::<u32>()?;
    if !(1900..=2200).contains(&start) {
        return Err("Choose a season from 1900 through 2200.".into());
    }
    let season = format!("{start}-{:02}", (start + 1) % 100);
    if value != start.to_string() && value != season {
        return Err("Use a starting year or a season like 2023-24.".into());
    }
    Ok(season)
}

pub(crate) fn entity(db: &Connection, input: &str, player: bool) -> AtlasResult<Option<i64>> {
    let input = input.trim();
    if input.is_empty() {
        return Ok(None);
    }
    let sql = if player {
        "SELECT person_id AS id,display_name AS name,from_year,to_year
          FROM core.dim_person
          WHERE person_id=try_cast($1 AS BIGINT)
             OR lower(strip_accents(display_name))=lower(strip_accents($1))
          ORDER BY to_year DESC,person_id LIMIT 12"
    } else {
        "SELECT t.team_id AS id,t.display_name AS name
          FROM core.dim_team t WHERE t.team_id=try_cast($1 AS BIGINT)
             OR lower(strip_accents(t.display_name))=lower(strip_accents($1))
             OR lower(t.abbreviation)=lower($1)
             OR ends_with(lower(strip_accents(t.display_name)),' ' || lower(strip_accents($1)))
             OR EXISTS (SELECT 1 FROM core.team_source_id s WHERE s.team_id=t.team_id
                        AND lower(strip_accents(s.team_name))=lower(strip_accents($1)))
          ORDER BY t.team_id LIMIT 12"
    };
    let matches = query(db, sql, &[text(input)])?;
    let [matched] = matches.as_slice() else {
        if matches.is_empty() {
            return Err(format!(
                "No {} matches ‘{input}’. Use the exact name or its Atlas ID.",
                if player { "player" } else { "team" }
            )
            .into());
        }
        let choices = matches
            .iter()
            .map(|row| {
                let id = row["id"]
                    .as_i64()
                    .map(|v| v.to_string())
                    .unwrap_or_default();
                let name = row["name"].as_str().unwrap_or("");
                let seasons = match (row["from_year"].as_i64(), row["to_year"].as_i64()) {
                    (Some(from), Some(to)) => format!(", {from}–{to}"),
                    _ => String::new(),
                };
                format!("{name} (ID {id}{seasons})")
            })
            .collect::<Vec<_>>()
            .join("; ");
        return Err(
            format!("Several matches for ‘{input}’. Choose an Atlas ID: {choices}.").into(),
        );
    };
    let id = matched["id"]
        .as_i64()
        .or_else(|| matched["id"].as_str().and_then(|id| id.parse().ok()));
    Ok(Some(id.ok_or(
        "The matching entity has an unreadable identifier.",
    )?))
}

fn filters(db: &Connection, f: &Filters) -> AtlasResult<Vec<Bind>> {
    choice(&f.league, &["", "NBA", "BAA", "ABA"])?;
    choice(
        &f.stage,
        &[
            "",
            "Regular",
            "Playoffs",
            "PlayIn",
            "Preseason",
            "AllStar",
            "Cup",
            "Exhibition",
            "Tiebreaker",
        ],
    )?;
    choice(&f.side, &["", "home", "away"])?;
    choice(&f.outcome, &["", "win", "loss"])?;
    let season_from = season(&f.season_from)?;
    let season_to = season(&f.season_to)?;
    if !season_to.is_empty() && season_from > season_to {
        return Err("The starting season must precede the ending season.".into());
    }
    let date_from = date(&f.date_from)?;
    let date_to = date(&f.date_to)?;
    if !f.date_to.is_empty() && f.date_from > f.date_to {
        return Err("The start date must precede the end date.".into());
    }
    if matches!((f.minimum,f.maximum), (Some(min),Some(max)) if min > max) {
        return Err("The minimum value must be no greater than the maximum.".into());
    }
    let person = entity(db, &f.person, true)?.map_or(Bind::Null, Bind::BigInt);
    let team = entity(db, &f.team, false)?.map_or(Bind::Null, Bind::BigInt);
    let opponent = entity(db, &f.opponent, false)?.map_or(Bind::Null, Bind::BigInt);
    if team != Bind::Null && team == opponent {
        return Err("Choose different teams for the two sides.".into());
    }
    Ok(vec![
        text(&f.league),
        text(&f.stage),
        text(&season_from),
        text(&season_to),
        date_from,
        date_to,
        person,
        team,
        opponent,
        text(&f.side),
        text(&f.outcome),
    ])
}

fn postseason_filter(db: &Connection, f: &Filters, args: &mut Vec<Bind>) -> AtlasResult<String> {
    if f.team_season_result.is_empty() {
        return Ok(String::new());
    }
    choice(
        &f.team_season_result,
        &["playoffs", "missed", "finalist", "champion"],
    )?;
    if f.subject == "fixture"
        || !matches!(
            f.mode.as_str(),
            "games" | "counts" | "records" | "totals" | "leaders" | "season_counts"
        )
    {
        return Err("Team season results apply to player and team game or season reports.".into());
    }
    if f.team_season_result == "playoffs" {
        return Ok("AND EXISTS (SELECT 1 FROM core.game_all_leagues p
            SEMI JOIN core.game_result_all_leagues r USING (game_id)
            WHERE p.league=s.league AND p.season_year=s.season_year AND p.season_type='Playoffs'
              AND s.team_id IN (p.home_team_id,p.away_team_id))"
            .into());
    }
    if f.team_season_result == "missed" {
        let seasons = crate::postseason::verified_nba_playoff_fields(db)?;
        args.push(text(&serde_json::to_string(&seasons)?));
        return Ok(format!("AND s.league='NBA' AND EXISTS (SELECT 1 FROM json_each(${}) season_field
            WHERE (season_field.value->>'season_year')=s.season_year AND NOT EXISTS (
              SELECT 1 FROM json_each(season_field.value->'teams') team WHERE json_extract_string(team.value,'$')=s.team_id::VARCHAR
            ))", args.len()));
    }
    let teams =
        crate::postseason::verified_finalists(db, &f.league, f.team_season_result == "champion")?;
    args.push(text(&serde_json::to_string(&teams)?));
    Ok(format!(
        "AND EXISTS (SELECT 1 FROM json_each(${0}) p
        WHERE (p.value->>'league')=s.league AND (p.value->>'season_year')=s.season_year
          AND try_cast(p.value->>'team_id' AS BIGINT)=s.team_id)",
        args.len()
    ))
}

fn base(f: &Filters, player_predicate: &str, team_predicate: &str) -> AtlasResult<String> {
    let shooting = "
        b.field_goals - three_makes AS two_pointers,
        b.field_goal_attempts - three_attempts AS two_point_attempts,
        b.field_goals + 0.5 * three_makes AS effective_field_goals,
        2 * (b.field_goal_attempts + 0.44 * b.free_throw_attempts) AS true_shooting_denominator";
    let shooting_era = "
        CROSS JOIN LATERAL (SELECT
            CASE WHEN s.league IN ('NBA','BAA') AND s.season_year < '1979-80' THEN 0 ELSE b.threes END AS three_makes,
            CASE WHEN s.league IN ('NBA','BAA') AND s.season_year < '1979-80' THEN 0 ELSE b.three_point_attempts END AS three_attempts
        )";
    let side_filters = format!(
        "
        (f.side = '' OR f.side = s.side)
        AND (f.team IS NULL OR f.team = s.team_id)
        AND (f.opponent IS NULL OR f.opponent = s.opponent_id)
        {} {team_predicate}
    ",
        if matches!(f.mode.as_str(), "streak" | "span") {
            ""
        } else {
            "AND (f.outcome = '' OR s.won = (f.outcome = 'win'))"
        }
    );
    match f.subject.as_str() {
        "player" => Ok(format!("{SCOPE},
        boxes AS ({PLAYER_BOXES}),
        base AS (
          SELECT s.*, b.person_id,b.person_id AS entity_id, p.display_name AS entity_name,
                 t.display_name AS team_name, o.display_name AS opponent_name,
                 b.participation, b.points,b.rebounds,b.assists,b.steals,b.blocks,b.minutes,
                 b.threes,b.field_goals,b.field_goal_attempts,b.three_point_attempts,b.free_throws,
                 b.free_throw_attempts,b.offensive_rebounds,b.defensive_rebounds,b.turnovers,b.fouls,
                 b.plus_minus,b.source,s.won::INTEGER AS wins,
                 CASE WHEN doubles >= 2 THEN 1 WHEN doubles + missing < 2 THEN 0 END AS double_doubles,
                 CASE WHEN doubles >= 3 THEN 1 WHEN doubles + missing < 3 THEN 0 END AS triple_doubles,
                 {shooting}
          FROM sides s JOIN boxes b USING (game_id,team_id)
          JOIN core.dim_person p USING (person_id)
          LEFT JOIN core.dim_team t ON t.team_id=s.team_id
          LEFT JOIN core.dim_team o ON o.team_id=s.opponent_id
          CROSS JOIN LATERAL (SELECT [b.points,b.rebounds,b.assists,b.steals,b.blocks] AS categories)
          CROSS JOIN LATERAL (
              SELECT len(list_filter(categories, lambda stat: stat >= 10)) AS doubles,
                     len(list_filter(categories, lambda stat: stat IS NULL)) AS missing
          )
          {shooting_era}
          CROSS JOIN filters f WHERE {side_filters} {player_predicate}
        )")),
        "team" => Ok(format!("{SCOPE},
        boxes AS ({TEAM_BOXES}),
        base AS (
          SELECT s.*, s.team_id AS entity_id,t.display_name AS entity_name,t.display_name AS team_name,
                 o.display_name AS opponent_name,'final' AS participation,s.score AS points,b.rebounds,b.assists,
                 b.steals,b.blocks,b.minutes,b.threes,b.field_goals,b.field_goal_attempts,b.three_point_attempts,
                 b.free_throws,b.free_throw_attempts,b.offensive_rebounds,b.defensive_rebounds,b.turnovers,b.fouls,
                 coalesce(b.source,'Verified final score') AS source,
                 s.won::INTEGER AS wins,{shooting}
          FROM sides s LEFT JOIN boxes b USING (game_id,team_id)
          LEFT JOIN core.dim_team t ON t.team_id=s.team_id
          LEFT JOIN core.dim_team o ON o.team_id=s.opponent_id
          {shooting_era}
          CROSS JOIN filters f WHERE {side_filters}
        )")),
        "fixture" => {
            if !f.person.is_empty() || !f.side.is_empty() || !f.outcome.is_empty() {
                return Err("Use player or team mode for player, side or result conditions.".into());
            }
            Ok(format!("{SCOPE}, base AS (
              SELECT g.*, h.display_name AS team_name,a.display_name AS opponent_name,
                     concat(a.display_name,' at ',h.display_name) AS entity_name,NULL::BIGINT AS entity_id,
                     abs(home_score-away_score) AS margin,
                     greatest(home_score,away_score) AS points,
                     'Verified final score' AS source, 'final' AS participation
              FROM fixtures g LEFT JOIN core.dim_team h ON h.team_id=g.home_team_id
                 LEFT JOIN core.dim_team a ON a.team_id=g.away_team_id
            )"))
        }
        _ => Err("Choose players, teams or fixtures.".into()),
    }
}

fn minute_scale(metric: &Metric, calculation: &str) -> Option<u32> {
    if metric.denominator.is_some()
        || matches!(
            metric.key,
            "minutes" | "wins" | "margin" | "double_doubles" | "triple_doubles"
        )
    {
        return None;
    }
    match calculation {
        "per36" => Some(36),
        "per48" => Some(48),
        _ => None,
    }
}

fn aggregate(metric: &Metric, calculation: &str, window: &str) -> String {
    let rate = metric
        .denominator
        .map(|denominator| (100, denominator))
        .or_else(|| minute_scale(metric, calculation).map(|scale| (scale, "minutes")));
    if let Some((scale, denominator)) = rate {
        let available = recorded_value(metric, calculation);
        return format!(
            "{scale}.0 * sum({}::DOUBLE) FILTER (WHERE {available}){window} /
             nullif(sum({denominator}::DOUBLE) FILTER (WHERE {available}){window},0)",
            metric.key
        );
    }
    let function = if calculation == "average" {
        "avg"
    } else {
        "sum"
    };
    format!("{function}({}::DOUBLE){window}", metric.key)
}

fn game_value(metric: &Metric) -> String {
    match metric.denominator {
        Some(denominator) => format!("100 * {}::DOUBLE / nullif({denominator},0)", metric.key),
        None => format!("{}::DOUBLE", metric.key),
    }
}

fn recorded_value(metric: &Metric, calculation: &str) -> String {
    if minute_scale(metric, calculation).is_some() {
        return format!("{} IS NOT NULL AND minutes > 0", metric.key);
    }
    match metric.denominator {
        Some(denominator) => format!("{} IS NOT NULL AND {denominator} IS NOT NULL", metric.key),
        None => format!("{} IS NOT NULL", metric.key),
    }
}

fn measure_cte(metric: &Metric, filter: &str, condition_values: &str) -> String {
    format!(
        ", measured AS (SELECT *, {} AS value{condition_values} FROM base WHERE {filter})",
        game_value(metric)
    )
}

fn length(f: &Filters) -> AtlasResult<u32> {
    if !(1..=82).contains(&f.length) {
        return Err("Choose a length from 1 through 82 games.".into());
    }
    Ok(f.length)
}

struct GameConditions {
    values: String,
    matches: String,
    available: String,
    columns: Vec<Value>,
}

fn validated_stat_condition(condition: &StatCondition, subject: &str) -> AtlasResult<Metric> {
    if condition.minimum.is_none() && condition.maximum.is_none() {
        return Err("Give each additional stat condition a minimum or maximum.".into());
    }
    if matches!((condition.minimum, condition.maximum), (Some(min),Some(max)) if min > max) {
        return Err("A stat condition’s minimum must not exceed its maximum.".into());
    }
    subject_metric(&condition.metric, subject)
}

fn game_conditions(f: &Filters, args: &mut Vec<Bind>) -> AtlasResult<GameConditions> {
    if f.conditions.len() > MAX_ADDITIONAL_CONDITIONS {
        return Err("Use at most five additional stat conditions.".into());
    }
    let mut values = String::new();
    let mut matches = "(min_filter IS NULL OR value >= min_filter)
                       AND (max_filter IS NULL OR value <= max_filter)"
        .to_owned();
    let mut available =
        "(min_filter IS NULL AND max_filter IS NULL OR value IS NOT NULL)".to_owned();
    let mut columns = Vec::new();
    for (index, condition) in f.conditions.iter().enumerate() {
        let metric = validated_stat_condition(condition, &f.subject)?;
        let field = format!("condition_{}", index + 1);
        let window = if f.mode == "span" { " OVER span" } else { "" };
        if matches!(
            f.mode.as_str(),
            "totals" | "leaders" | "season_counts" | "span"
        ) {
            let expression = aggregate(&metric, &f.calculation, window);
            let recorded = recorded_value(&metric, &f.calculation);
            values.push_str(&format!(
                ", {expression} AS {field},
                count(*) FILTER (WHERE {recorded}){window} AS {field}_observations"
            ));
            matches.push_str(&format!(" AND {field}_observations = games"));
        } else {
            values.push_str(&format!(", {} AS {field}", game_value(&metric)));
        }
        available.push_str(&format!(" AND {field} IS NOT NULL"));
        for (operator, bound) in [(">=", condition.minimum), ("<=", condition.maximum)] {
            if let Some(bound) = bound {
                args.push(Bind::Double(bound));
                matches.push_str(&format!(" AND {field} {operator} ${}::DOUBLE", args.len()));
            }
        }
        let label = if f.subject == "fixture" && metric.key == "points" {
            "Higher team score".into()
        } else if matches!(
            f.mode.as_str(),
            "totals" | "leaders" | "season_counts" | "span"
        ) {
            aggregate_label(&metric, &f.calculation)
        } else {
            metric.name.into()
        };
        columns.push(json!({ "field":field, "label":label, "metric":condition.metric }));
    }
    Ok(GameConditions {
        values,
        matches,
        available,
        columns,
    })
}

fn run_games(
    f: &Filters,
    metric: &Metric,
    base: &str,
    conditions: &GameConditions,
) -> (String, String) {
    let chronology = if f.order == "recent" {
        "game_date DESC,game_id DESC,entity_name,coalesce(cast(entity_id AS VARCHAR),'')"
    } else {
        "value_rank,game_date ASC,game_id ASC,entity_name,coalesce(cast(entity_id AS VARCHAR),'')"
    };
    let participation =
        if f.mode == "records" || f.known_appearances_only || !f.conditions.is_empty() {
            "participation IN ('played','final')"
        } else {
            "true"
        };
    let measured = measure_cte(metric, participation, &conditions.values);
    let ranked = format!(
        "
        SELECT *, rank() OVER (ORDER BY value DESC NULLS LAST) AS high_rank,
                  rank() OVER (ORDER BY value ASC NULLS LAST) AS low_rank
        FROM measured CROSS JOIN limit_values WHERE {}
    ",
        conditions.matches
    );
    let rank = if f.order == "asc" {
        "low_rank"
    } else {
        "high_rank"
    };
    let sql = format!(
        "{base}{measured},
      limit_values AS (SELECT $12::DOUBLE min_filter,$13::DOUBLE max_filter),
      ranked AS ({ranked}), result AS (SELECT *,{rank} AS value_rank FROM ranked)
    "
    );
    (sql, chronology.into())
}

fn run_counts(
    f: &Filters,
    metric: &Metric,
    base: &str,
    conditions: &GameConditions,
) -> (String, String) {
    let direction = if f.order == "asc" { "ASC" } else { "DESC" };
    let measured = measure_cte(
        metric,
        "participation IN ('played','final')",
        &conditions.values,
    );
    let (entities, identity, distinct, order) = match f.count_by.as_str() {
        "entity_season" => (
            "entity_id,max(entity_name) AS entity_name,league,season_year",
            "entity_id,league,season_year",
            "game_id",
            "value_rank,entity_name,entity_id,league,season_year",
        ),
        "team_season" | "players_team_season" => (
            "team_id,max(team_name) AS entity_name,league,season_year",
            "team_id,league,season_year",
            "game_id",
            "value_rank,entity_name,team_id,league,season_year",
        ),
        "league_season" | "players_league_season" => (
            "league AS entity_name,league,season_year",
            "league,season_year",
            "game_id",
            "value_rank,league,season_year",
        ),
        "team_game" => (
            "game_id,game_date,team_id,max(team_name) AS entity_name,league,season_year",
            "game_id,game_date,team_id,league,season_year",
            "entity_id",
            "value_rank,game_date,game_id,team_id",
        ),
        _ => (
            "entity_id,max(entity_name) AS entity_name",
            "entity_id",
            "game_id",
            "value_rank,entity_name,entity_id",
        ),
    };
    let distinct = if f.count_by.starts_with("players_") {
        "entity_id"
    } else {
        distinct
    };
    let sql = format!(
        "{base}{measured},
        limit_values AS (SELECT $12::DOUBLE min_filter,$13::DOUBLE max_filter),
        counts AS (
          SELECT {entities},
            count(DISTINCT {distinct}) AS appearances,
            count(DISTINCT {distinct}) FILTER (WHERE {}) AS evaluated_games,
            count(DISTINCT {distinct}) FILTER (WHERE {})::DOUBLE AS value
          FROM measured CROSS JOIN limit_values GROUP BY {identity}
        ), result AS (
          SELECT *,rank() OVER (ORDER BY value {direction}) AS value_rank
          FROM counts WHERE value > 0
        )",
        conditions.available, conditions.matches
    );
    (sql, order.into())
}

fn run_totals(
    f: &Filters,
    metric: &Metric,
    base: &str,
    conditions: &GameConditions,
    game_filter: &str,
) -> (String, String) {
    let count_seasons = f.mode == "season_counts";
    let grouping = if f.group == "season" || f.group == "team_season" || count_seasons {
        "season_year"
    } else {
        "'Career'"
    };
    let team_grouping = if f.group == "team_season" && !count_seasons {
        ",team_id,team_name"
    } else {
        ""
    };
    let observations = format!(
        "count(*) FILTER (WHERE {})",
        recorded_value(metric, &f.calculation)
    );
    let opportunities = metric.denominator.map_or_else(
        || "NULL::DOUBLE".into(),
        |d| format!("sum({d}::DOUBLE) FILTER (WHERE {} IS NOT NULL)", metric.key),
    );
    let value = aggregate(metric, &f.calculation, "");
    let qualification = match f.qualification_kind.as_str() {
        "opportunities" => "opportunities >= $14",
        "nba_shooting" => match metric.key {
            "field_goals" => "makes >= 300",
            "free_throws" => "makes >= 125",
            _ => "makes >= 82",
        },
        _ => "games >= $14",
    };
    let makes = metric.denominator.map_or_else(
        || "NULL::DOUBLE".into(),
        |denominator| {
            format!(
                "sum({}::DOUBLE) FILTER (WHERE {denominator} IS NOT NULL)",
                metric.key
            )
        },
    );
    let schedule_check = if f.qualification_kind == "nba_shooting" {
        "AND EXISTS (SELECT 1 FROM sides GROUP BY season_year HAVING count(*) > 0)
         AND NOT EXISTS (SELECT 1 FROM sides GROUP BY team_id,season_year HAVING count(*) != 82)"
    } else {
        ""
    };
    let order = if f.order == "asc" { "ASC" } else { "DESC" };
    let matches = &conditions.matches;
    let additional_values = &conditions.values;
    let (report, output_order) = if count_seasons {
        (format!(", season_counts AS (
            SELECT entity_id, max(entity_name) AS entity_name, league,
                count(*) AS seasons, count(*) FILTER (WHERE {qualification} AND ({matches}))::DOUBLE AS value
            FROM totals CROSS JOIN limit_values GROUP BY entity_id,league
          ), result AS (
            SELECT *,rank() OVER (ORDER BY value {order}) AS value_rank FROM season_counts WHERE value > 0
          )"), "value_rank,entity_name,entity_id,league")
    } else {
        (format!(", result AS (
            SELECT totals.*,rank() OVER (ORDER BY value {order} NULLS LAST) AS value_rank
            FROM totals CROSS JOIN limit_values WHERE {qualification} {schedule_check} AND ({matches})
          )"), if team_grouping.is_empty() { "value_rank,entity_name,entity_id,scope,league" }
            else { "value_rank,entity_name,entity_id,scope,league,team_id" })
    };
    let sql = format!(
        "{base},
      totals AS (
        SELECT entity_id,entity_name,league,{grouping} AS scope{team_grouping},
               count(*) AS games,{observations} AS observations,{opportunities} AS opportunities,
               {makes} AS makes,{value} AS value{additional_values}
        FROM base WHERE participation IN ('played','final') {game_filter}
        GROUP BY ALL
      ), limit_values AS (SELECT $12::DOUBLE min_filter,$13::DOUBLE max_filter){report}
    "
    );
    (sql, output_order.into())
}

fn chronology(f: &Filters) -> &'static str {
    if f.group == "season" {
        "entity_id,league,season_year"
    } else if f.group == "stint" {
        "entity_id,league,stint"
    } else {
        "entity_id,league"
    }
}

fn sequenced(base: &str, f: &Filters) -> String {
    let scope = chronology(f);
    // Consecutive appearances skip known DNPs. Unresolved lines remain and break proof of a run.
    format!(
        "{base}, eligible AS (
      SELECT *,team_id IS DISTINCT FROM lag(team_id) OVER appearance AS changed_team
      FROM base WHERE participation IN ('played','unknown','final')
      WINDOW appearance AS (PARTITION BY entity_id,league ORDER BY game_date,game_id)
    ), anchored AS (
      SELECT *,sum(changed_team::INTEGER) OVER
         (PARTITION BY entity_id,league ORDER BY game_date,game_id) AS stint FROM eligible
    ), sequenced AS (
      SELECT *,row_number() OVER appearance AS ordinal,
               count(*) OVER (PARTITION BY {scope}) AS appearances
      FROM anchored WINDOW appearance AS (PARTITION BY {scope} ORDER BY game_date,game_id)
    )"
    )
}

fn outcome_condition(f: &Filters) -> &'static str {
    match f.outcome.as_str() {
        "win" => "won IS TRUE",
        "loss" => "won IS FALSE",
        _ => "true",
    }
}

fn run_streaks(
    f: &Filters,
    metric: &Metric,
    base: &str,
    conditions: &GameConditions,
) -> AtlasResult<(String, String)> {
    length(f)?;
    if f.minimum.is_none() && f.maximum.is_none() && f.conditions.is_empty() && f.outcome.is_empty()
    {
        return Err(
            "Choose a result or enter at least one stat threshold to search for a streak.".into(),
        );
    }
    let sequence = sequenced(base, f);
    let scope = chronology(f);
    let value = game_value(metric);
    let outcome = outcome_condition(f);
    let anchor = match f.anchor.as_str() {
        "first" => "AND min(ordinal) = 1",
        "last" => "AND max(ordinal) = max(appearances)",
        "rolling" => "",
        _ => return Err("Choose any streak, or one at the start or end of the scope.".into()),
    };
    let sql = format!("{sequence},
      measured AS (SELECT *, {value} AS value{} FROM sequenced),
      qualified AS (
        SELECT *, participation != 'unknown' AND ({outcome}) AND ({}) AS qualifies
        FROM measured CROSS JOIN (SELECT $12::DOUBLE min_filter, $13::DOUBLE max_filter)
      ),
      grouped AS (
        SELECT *,sum(CASE WHEN qualifies THEN 0 ELSE 1 END)
               OVER (PARTITION BY {scope} ORDER BY ordinal) AS segment FROM qualified
      ), result AS (
        SELECT entity_id,entity_name,league,segment, count(*) AS games,max(ordinal) = max(appearances) AS current,
               count(value) AS observations, avg(value) AS value,
               arg_min(game_id,ordinal) AS first_game_id,arg_max(game_id,ordinal) AS last_game_id,
               min(game_date) AS first_date,max(game_date) AS last_date
        FROM grouped WHERE qualifies GROUP BY {scope},entity_name,segment
        HAVING count(*) >= $15 {anchor}
      )
    ", conditions.values, conditions.matches);
    Ok((
        sql,
        "games DESC,last_date DESC,entity_name,entity_id,first_game_id".into(),
    ))
}

fn game_predicates(
    conditions: &[StatCondition],
    subject: &str,
    args: &mut Vec<Bind>,
) -> AtlasResult<(String, String)> {
    let mut matches = Vec::new();
    let mut evaluated = Vec::new();
    for condition in conditions {
        let metric = validated_stat_condition(condition, subject)?;
        let value = game_value(&metric);
        evaluated.push(format!("({value}) IS NOT NULL"));
        for (operator, bound) in [(">=", condition.minimum), ("<=", condition.maximum)] {
            if let Some(bound) = bound {
                args.push(Bind::Double(bound));
                matches.push(format!("({value}) {operator} ${}::DOUBLE", args.len()));
            }
        }
    }
    Ok((matches.join(" AND "), evaluated.join(" AND ")))
}

fn span_match_window(f: &Filters, args: &mut Vec<Bind>) -> AtlasResult<(String, String)> {
    if f.span_min_matches.is_none() && f.span_game_conditions.is_empty() {
        return Ok((String::new(), String::new()));
    }
    let min_games = f
        .span_min_matches
        .filter(|count| (1..=f.length).contains(count))
        .ok_or("Choose a qualifying game count from 1 through the span length.")?;
    if !(1..=MAX_ADDITIONAL_CONDITIONS).contains(&f.span_game_conditions.len()) {
        return Err("Set one to five per-game stat conditions for the qualifying count.".into());
    }
    let (matching_games, evaluated_games) =
        game_predicates(&f.span_game_conditions, &f.subject, args)?;
    args.push(Bind::BigInt(i64::from(min_games)));
    let projections = format!(", count(*) FILTER (WHERE participation != 'unknown' AND {matching_games}) OVER span AS span_qualifying_games,
        count(*) FILTER (WHERE participation != 'unknown' AND {evaluated_games}) OVER span AS span_evaluated_games");
    Ok((
        projections,
        format!("AND span_qualifying_games >= ${}::BIGINT", args.len()),
    ))
}

fn run_spans(
    f: &Filters,
    metric: &Metric,
    base: &str,
    conditions: &GameConditions,
    args: &mut Vec<Bind>,
) -> AtlasResult<(String, String)> {
    let length = length(f)?;
    let preceding = length - 1;
    let sequence = sequenced(base, f);
    let scope = chronology(f);
    let value = aggregate(metric, &f.calculation, " OVER span");
    let outcome = outcome_condition(f);
    let value_condition = recorded_value(metric, &f.calculation);
    let (match_values, match_filter) = span_match_window(f, args)?;
    let anchor = match f.anchor.as_str() {
        "first" => "AND ordinal = $15",
        "last" => "AND ordinal = appearances",
        "rolling" => "",
        _ => return Err("Choose first, last or rolling windows.".into()),
    };
    let order = if f.order == "asc" { "ASC" } else { "DESC" };
    let sql = format!("{sequence},
      windows AS (
        SELECT entity_id,entity_name,league,ordinal,appearances, count(*) OVER span AS games,
               count(*) FILTER (WHERE participation != 'unknown' AND {value_condition} AND ({outcome})) OVER span AS observations,
               {value} AS value{}{match_values},
               first_value(game_id) OVER span AS first_game_id, game_id AS last_game_id,
               first_value(game_date) OVER span AS first_date,game_date AS last_date
        FROM sequenced WINDOW span AS
          (PARTITION BY {scope} ORDER BY ordinal ROWS BETWEEN {preceding} PRECEDING AND CURRENT ROW)
      ), result AS (
        SELECT windows.* FROM windows CROSS JOIN (SELECT $12::DOUBLE min_filter,$13::DOUBLE max_filter)
        WHERE games = $15 AND observations = games AND value IS NOT NULL {anchor} {match_filter} AND ({})
      )
    ", conditions.values, conditions.matches);
    Ok((
        sql,
        format!("value {order},last_date DESC,entity_name,entity_id,first_game_id,last_game_id"),
    ))
}

fn parse_question(f: &mut Filters) -> AtlasResult<String> {
    let question = f
        .question
        .trim()
        .trim_end_matches(['?', '.', '!'])
        .to_owned();
    if question.chars().count() > 160 {
        return Err("Keep the question under 160 characters.".into());
    }
    let mut words: Vec<&str> = question.split_whitespace().collect();
    if words.is_empty() {
        return Err("Try ‘Stephen Curry last 10 games’ or ‘Stephen Curry average assists vs Lakers in 2023-24’.".into());
    }
    let mut interpretation = Vec::new();
    let lower: Vec<String> = words.iter().map(|word| word.to_ascii_lowercase()).collect();
    let mut end = words.len();
    for idx in (0..words.len()).rev() {
        match lower[idx].as_str() {
            "in" if lower[idx..end] == ["in", "nba", "history"] => {
                f.league = "NBA".into();
                interpretation.push("NBA history".into());
                end = idx;
            }
            "in" | "since" | "through" if end == idx + 2 => {
                let token = words[idx + 1];
                let (name, from, to) = if token.len() == 10 && date(token).is_ok() {
                    ("date", &mut f.date_from, &mut f.date_to)
                } else if season(token).is_ok() {
                    ("season", &mut f.season_from, &mut f.season_to)
                } else {
                    continue;
                };
                match lower[idx].as_str() {
                    "in" => {
                        *from = token.into();
                        *to = token.into();
                    }
                    "since" => *from = token.into(),
                    _ => *to = token.into(),
                }
                interpretation.push(format!("{} {name} {token}", lower[idx]));
                end = idx;
            }
            "vs" | "versus" | "against" if idx + 1 < end => {
                f.opponent = words[idx + 1..end].join(" ");
                interpretation.push(format!("vs {}", f.opponent));
                end = idx;
            }
            _ => {}
        }
    }
    words.truncate(end);
    let lower = &lower[..end];
    let ranking = match lower {
        [most, games, with, ..] if most == "most" && games == "games" && with == "with" => Some(3),
        [most, nba, games, with, ..]
            if most == "most" && nba == "nba" && games == "games" && with == "with" =>
        {
            f.league = "NBA".into();
            Some(4)
        }
        _ => None,
    };
    if let Some(index) = ranking {
        f.mode = "counts".into();
        f.order = "desc".into();
        f.subject = "player".into();
        f.person.clear();
        interpretation.insert(0, "Players by qualifying games".into());
        apply_question_conditions(f, &lower[index..], &mut interpretation)?;
        return Ok(interpretation.join(" · "));
    }
    if words
        .last()
        .is_some_and(|word| word.eq_ignore_ascii_case("games"))
        && words.len() >= 4
    {
        let end = words.len();
        if lower[end - 3] == "last" {
            f.length = words[end - 2]
                .parse()
                .map_err(|_| "Use a number in a request such as ‘last 10 games’.")?;
            length(f)?;
            f.mode = "games".into();
            f.order = "recent".into();
            words.truncate(end - 3);
            interpretation.push(format!("last {} appearances", f.length));
        }
    }
    if let Some(index) = lower[..words.len()]
        .iter()
        .position(|word| matches!(word.as_str(), "total" | "average" | "averaged" | "per-game"))
    {
        if index + 2 != words.len() {
            return Err(
                "Put a total or average before a metric, such as ‘Stephen Curry average assists’."
                    .into(),
            );
        }
        f.mode = "totals".into();
        f.group = "career".into();
        f.calculation = if lower[index] == "total" {
            "total".into()
        } else {
            "average".into()
        };
        f.metric = question_metric(&lower[index + 1])?.into();
        words.truncate(index);
        interpretation.push(format!("{} {}", f.calculation, f.metric));
    }
    let remaining = &lower[..words.len()];
    let first_threshold = remaining.iter().enumerate().position(|(index, word)| {
        word.ends_with('+')
            || (word == "at" && remaining.get(index + 1).is_some_and(|next| next == "least"))
    });
    if let Some(index) = first_threshold {
        apply_question_conditions(f, &remaining[index..], &mut interpretation)?;
        f.mode = "games".into();
        words.truncate(index);
        if words
            .last()
            .is_some_and(|word| word.eq_ignore_ascii_case("with"))
        {
            words.pop();
        }
    }
    if f.mode == "ask" || words.is_empty() {
        return Err("Try ‘Stephen Curry last 10 games’, ‘Stephen Curry 40+ points in 2023-24’, or ‘Stephen Curry average assists vs Lakers’.".into());
    }
    if words[0].eq_ignore_ascii_case("team") && words.len() > 1 {
        f.subject = "team".into();
        f.team = words[1..].join(" ");
        interpretation.insert(0, f.team.clone());
    } else {
        f.subject = "player".into();
        f.person = words.join(" ");
        interpretation.insert(0, f.person.clone());
    }
    Ok(interpretation.join(" · "))
}

fn apply_question_conditions(
    f: &mut Filters,
    words: &[String],
    interpretation: &mut Vec<String>,
) -> AtlasResult<()> {
    let mut conditions = Vec::new();
    for clause in words.split(|word| word == "and") {
        let pair = match clause {
            [at, least, value, stat] if at == "at" && least == "least" => (value, stat),
            [value, stat] => (value, stat),
            _ => return Err("Use stat thresholds such as ‘30+ points and 10+ assists’.".into()),
        };
        let minimum: f64 = pair
            .0
            .trim_end_matches('+')
            .parse()
            .map_err(|_| "Use a numeric stat threshold.")?;
        if !minimum.is_finite() {
            return Err("Use a finite stat threshold.".into());
        }
        let stat = question_metric(pair.1)?;
        interpretation.push(format!(
            "at least {minimum} {}",
            metric(stat)?.name.to_lowercase()
        ));
        conditions.push(StatCondition {
            metric: stat.into(),
            minimum: Some(minimum),
            maximum: None,
        });
    }
    let mut conditions = conditions.into_iter();
    let first = conditions
        .next()
        .ok_or("Use at least one stat threshold.")?;
    f.metric = first.metric;
    f.minimum = first.minimum;
    f.maximum = None;
    f.conditions = conditions.collect();
    Ok(())
}

fn question_metric(word: &str) -> AtlasResult<&'static str> {
    let key = match word {
        "pts" | "points" => "points",
        "reb" | "rebounds" => "rebounds",
        "ast" | "assists" => "assists",
        "steals" | "blocks" | "minutes" | "threes" => {
            return Ok(match word {
                "steals" => "steals",
                "blocks" => "blocks",
                "minutes" => "minutes",
                _ => "threes",
            });
        }
        _ => {
            return Err(
                "Ask about points, rebounds, assists, steals, blocks, minutes or threes.".into(),
            );
        }
    };
    Ok(key)
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let mut f: Filters = serde_json::from_value(request)?;
    if f.mode == "published" {
        return published::run(db, &f);
    }
    if f.game_context.is_playoff() {
        f.stage = "Playoffs".into();
    }
    let interpreted = if f.mode == "ask" {
        Some(parse_question(&mut f)?)
    } else {
        None
    };
    choice(
        &f.mode,
        &[
            "games",
            "counts",
            "records",
            "totals",
            "leaders",
            "season_counts",
            "streak",
            "span",
            "period",
        ],
    )?;
    choice(&f.order, &["desc", "asc", "recent"])?;
    choice(&f.subject, &["player", "team", "fixture"])?;
    choice(&f.group, &["season", "career", "team_season", "stint"])?;
    choice(&f.calculation, &["total", "average", "per36", "per48"])?;
    if matches!(f.calculation.as_str(), "per36" | "per48")
        && (f.subject != "player"
            || !matches!(
                f.mode.as_str(),
                "totals" | "leaders" | "season_counts" | "span"
            ))
    {
        return Err("Per-minute rates apply to aggregate player stats.".into());
    }
    choice(
        &f.qualification_kind,
        &["games", "opportunities", "nba_shooting"],
    )?;
    let period_records = f.mode == "records" && !f.period.is_empty() && f.subject != "fixture";
    if period_records {
        f.mode = "period".into();
    }
    if !f.conditions.is_empty() && matches!(f.mode.as_str(), "records" | "period") {
        return Err("Additional stat conditions are unavailable in this report.".into());
    }
    if f.mode == "counts" && f.minimum.is_none() && f.maximum.is_none() && f.conditions.is_empty() {
        return Err("Set at least one stat threshold to count qualifying games.".into());
    }
    if f.mode == "counts" {
        choice(
            &f.count_by,
            &[
                "entity",
                "entity_season",
                "team_season",
                "league_season",
                "team_game",
                "players_team_season",
                "players_league_season",
            ],
        )?;
        if (f.count_by == "team_game" || f.count_by.starts_with("players_"))
            && f.subject != "player"
        {
            return Err("Choose player results to count qualifying players.".into());
        }
    }
    if f.mode != "span" && (f.span_min_matches.is_some() || !f.span_game_conditions.is_empty()) {
        return Err("Per-game match counts apply to game spans.".into());
    }
    if !f.game_filter_conditions.is_empty()
        && (!matches!(f.mode.as_str(), "totals" | "leaders" | "season_counts")
            || f.game_filter_conditions.len() > MAX_ADDITIONAL_CONDITIONS)
    {
        return Err("Use up to five per-game filters in a season or career report.".into());
    }
    let metric = subject_metric(&f.metric, &f.subject)?;
    if f.qualification_kind == "nba_shooting"
        && (f.mode != "leaders"
            || f.subject != "player"
            || f.league != "NBA"
            || f.stage != "Regular"
            || f.group != "season"
            || f.game_context.is_active()
            || f.player_context.is_active()
            || !f.game_filter_conditions.is_empty()
            || !f.team_season_result.is_empty()
            || f.season_from.is_empty()
            || season(&f.season_from)? != season(&f.season_to)?
            || [
                &f.date_from,
                &f.date_to,
                &f.person,
                &f.team,
                &f.opponent,
                &f.side,
                &f.outcome,
            ]
            .iter()
            .any(|filter| !filter.is_empty())
            || !matches!(
                f.metric.as_str(),
                "field_goal_pct" | "three_point_pct" | "free_throw_pct"
            ))
    {
        return Err("NBA shooting minimums require a single unfiltered NBA regular season and a shooting percentage.".into());
    }
    if f.qualification_kind == "opportunities"
        && (metric.denominator.is_none() || f.metric == "true_shooting_pct")
    {
        return Err("A minimum number of attempts requires a shooting-percentage metric.".into());
    }
    if f.subject == "fixture" && !["games", "records"].contains(&f.mode.as_str()) {
        return Err("Fixture results are available in Game finder and Single-game records.".into());
    }
    f.player_context.validate(&f.subject, &f.mode)?;
    let mut args = filters(db, &f)?;
    let count = if interpreted.is_some() && f.order == "recent" {
        f.length
    } else {
        PAGE
    };
    let limited = interpreted.is_some() && f.order == "recent";
    let nullable_bound = |value: Option<f64>| value.map_or(Bind::Null, Bind::Double);
    args.extend([
        nullable_bound(f.minimum),
        nullable_bound(f.maximum),
        Bind::BigInt(i64::from(f.qualification)),
        Bind::BigInt(i64::from(f.length)),
        Bind::BigInt(i64::from(count)),
        Bind::BigInt(i64::from(if limited { 0 } else { f.offset })),
    ]);
    let player_predicate = f.player_context.predicate(db, &mut args)?;
    let team_predicate = postseason_filter(db, &f, &mut args)?;
    let base = if f.mode == "period" {
        String::new()
    } else {
        base(&f, &player_predicate, &team_predicate)?
    };
    let base = game_context::apply(&f, base, &mut args)?;
    let conditions = game_conditions(&f, &mut args)?;
    let (sql, order) = match f.mode.as_str() {
        "totals" | "leaders" | "season_counts" => {
            let (matches, _) = game_predicates(&f.game_filter_conditions, &f.subject, &mut args)?;
            let game_filter = if matches.is_empty() {
                String::new()
            } else {
                format!("AND ({matches})")
            };
            run_totals(&f, &metric, &base, &conditions, &game_filter)
        }
        "streak" => run_streaks(&f, &metric, &base, &conditions)?,
        "span" => run_spans(&f, &metric, &base, &conditions, &mut args)?,
        "period" => period_stats::query(&f, &metric)?,
        "counts" => run_counts(&f, &metric, &base, &conditions),
        _ => run_games(&f, &metric, &base, &conditions),
    };
    let played_filter = if limited && f.subject == "player" {
        "WHERE participation='played'"
    } else {
        ""
    };
    let summary_aggregate =
        if metric.denominator.is_some() || minute_scale(&metric, &f.calculation).is_some() {
            "NULL::DOUBLE total_value,NULL::DOUBLE average_value".into()
        } else {
            "sum(value) OVER() AS total_value,avg(value) OVER() AS average_value".to_owned()
        };
    let limit_to_latest = if limited {
        format!("ORDER BY {order} LIMIT (SELECT page_size FROM paging)")
    } else {
        String::new()
    };
    let evidence = if matches!(f.mode.as_str(), "streak" | "span") {
        let value = game_value(&metric);
        format!(
            "SELECT page.*,e.stats FROM page
          LEFT JOIN LATERAL (
             SELECT to_json(list(struct_pack(game_id := b.game_id, game_date := b.game_date,
                    value := {value}, source := b.source) ORDER BY b.game_date,b.game_id)) AS stats
             FROM base b WHERE b.entity_id=page.entity_id AND b.league=page.league
                   AND (b.game_date,b.game_id) >= (page.first_date,page.first_game_id)
                   AND (b.game_date,b.game_id) <= (page.last_date,page.last_game_id)
                   AND b.participation IN ('played','final')
          ) e ON true"
        )
    } else {
        "SELECT * FROM page".into()
    };
    let query = format!("{sql},
      paging AS (SELECT $14::BIGINT qualifying,$15::BIGINT length,$16::BIGINT page_size,$17::BIGINT start_row),
      selected AS (SELECT * FROM result {played_filter} {limit_to_latest}),
      page AS (
        SELECT *,count(*) OVER() AS matching,count(value) OVER() AS covered,{summary_aggregate}
        FROM selected ORDER BY {order} LIMIT (SELECT page_size FROM paging) OFFSET (SELECT start_row FROM paging)
      ) {evidence} ORDER BY {order}");
    let rows = crate::db::query(db, &query, &args)?;
    let first = rows.first();
    let matching = first.and_then(|row| row["matching"].as_u64()).unwrap_or(0);
    let more = !limited && u64::from(f.offset) + (rows.len() as u64) < matching;
    let mut game_scope = matches!(f.mode.as_str(), "counts" | "season_counts").then(|| {
        json!({
            "subject": f.subject, "league": f.league, "stage": f.stage,
            "season_from": f.season_from, "season_to": f.season_to, "date_from": f.date_from,
            "date_to": f.date_to, "team": f.team, "opponent": f.opponent, "side": f.side,
            "outcome": f.outcome, "metric": f.metric, "minimum": f.minimum, "maximum": f.maximum,
            "team_season_result": f.team_season_result,
            "qualification": f.qualification, "qualification_kind": f.qualification_kind,
            "calculation": f.calculation,
            "conditions": f.conditions,
            "game_filter_conditions": f.game_filter_conditions,
            "game_ordinal": f.game_context.game_ordinal, "ordinal_scope": f.game_context.ordinal_scope,
            "game_ordinal_through": f.game_context.game_ordinal_through,
            "playoff_round": f.game_context.playoff_round, "series_game_number": f.game_context.series_game_number,
            "playoff_seed": f.game_context.playoff_seed, "opponent_seed": f.game_context.opponent_seed,
            "venue_status": f.game_context.venue_status, "game_duration": f.game_context.game_duration,
            "through_quarter": f.game_context.through_quarter,
            "quarter_margin_min": f.game_context.quarter_margin_min,
            "quarter_margin_max": f.game_context.quarter_margin_max,
        })
    });
    if let Some(Value::Object(scope)) = &mut game_scope
        && let Value::Object(context) = serde_json::to_value(&f.player_context)?
    {
        scope.extend(context);
    }
    let label = match (f.mode.as_str(), f.period_report.as_str()) {
        ("counts", _) if f.count_by == "team_game" || f.count_by.starts_with("players_") => {
            "Qualifying players".into()
        }
        ("counts", _) => "Qualifying games".into(),
        ("season_counts", _) => "Qualifying seasons".into(),
        ("period", "counts") => "Qualifying periods".into(),
        _ => aggregate_label(&metric, &f.calculation),
    };
    Ok(json!({
        "rows": rows, "mode": f.mode, "subject": f.subject, "metric": label, "interpreted": interpreted,
        "count_by": f.count_by,
        "period_report": f.period_report,
        "condition_columns": conditions.columns, "game_scope": game_scope,
        "matching":matching,"more":more,
        "covered":first.and_then(|row|row["covered"].as_u64()).unwrap_or(0),
        "total":first.and_then(|row|row["total_value"].as_f64()),
        "average":first.and_then(|row|row["average_value"].as_f64()),
        "limit":count, "offset":if limited { 0 } else { f.offset },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const APPEARANCES: &str = "
        WITH bind_fixture AS (
          SELECT $1::INTEGER,$2::INTEGER,$3::INTEGER,$4::INTEGER,$5::INTEGER,$6::INTEGER,
                 $7::INTEGER,$8::INTEGER,$9::INTEGER,$10::INTEGER,$11::INTEGER,$14::INTEGER
        ), base AS (
          SELECT 'NBA' AS league,101 AS team_id,1 AS entity_id,'Example Player' AS entity_name,t.*
          FROM (VALUES
            ('a',DATE '2023-10-01','2023-24','played',5),
            ('b',DATE '2023-10-02','2023-24','played',30),
            ('c',DATE '2023-10-03','2023-24','dnp',NULL),
            ('d',DATE '2023-10-04','2023-24','played',31),
            ('e',DATE '2023-10-05','2023-24','unknown',NULL),
            ('f',DATE '2023-10-06','2023-24','played',32),
            ('g',DATE '2023-10-07','2023-24','played',33),
            ('h',DATE '2024-10-01','2024-25','played',34),
            ('i',DATE '2024-10-02','2024-25','played',35)
          ) t(game_id,game_date,season_year,participation,points)
          CROSS JOIN bind_fixture
        )
    ";

    fn example(mode: &str, f: &Filters) -> Records {
        let db = Connection::open_in_memory().unwrap();
        let points = metric("points").unwrap();
        let mut args = vec![Bind::Int(0); 15];
        args[11] = f.minimum.map_or(Bind::Null, Bind::Double);
        args[12] = f.maximum.map_or(Bind::Null, Bind::Double);
        args[14] = Bind::Int(f.length as i32);
        let conditions = game_conditions(f, &mut args).unwrap();
        let (sql, order) = if mode == "streak" {
            run_streaks(f, &points, APPEARANCES, &conditions).unwrap()
        } else {
            run_spans(f, &points, APPEARANCES, &conditions, &mut args).unwrap()
        };
        crate::db::query(
            &db,
            &format!("{sql} SELECT * FROM result ORDER BY {order}"),
            &args,
        )
        .unwrap()
    }

    type Records = Vec<Value>;

    #[test]
    fn streaks_skip_known_dnp_and_respect_unknown_and_season_boundary() {
        let mut f = Filters {
            minimum: Some(25.0),
            length: 2,
            ..Filters::default()
        };
        let within = example("streak", &f);
        assert_eq!(
            within
                .iter()
                .map(|r| (
                    r["first_game_id"].as_str().unwrap(),
                    r["last_game_id"].as_str().unwrap(),
                    r["games"].as_u64().unwrap()
                ))
                .collect::<Vec<_>>(),
            vec![("h", "i", 2), ("f", "g", 2), ("b", "d", 2)]
        );
        f.group = "career".into();
        let across = example("streak", &f);
        assert_eq!(across[0]["first_game_id"], "f");
        assert_eq!(across[0]["last_game_id"], "i");
        assert_eq!(across[0]["games"], 4);
        f.minimum = Some(32.0);
        assert_eq!(example("streak", &f).len(), 1);
    }

    #[test]
    fn span_does_not_rank_windows_with_unresolved_values() {
        let f = Filters {
            group: "career".into(),
            length: 3,
            ..Filters::default()
        };
        let results = example("span", &f);
        let totals = results
            .iter()
            .map(|row| row["value"].as_f64().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(totals, vec![102.0, 99.0, 66.0]);
    }

    #[test]
    fn plain_question_builds_typed_season_opponent_and_stat_filters() {
        let mut request = Filters {
            mode: "ask".into(),
            question: "Stephen Curry average assists vs Lakers in 2023-24".into(),
            ..Filters::default()
        };
        assert!(parse_question(&mut request).is_ok());
        assert_eq!(request.person, "Stephen Curry");
        assert_eq!(request.opponent, "Lakers");
        assert_eq!(request.metric, "assists");
        assert_eq!(request.calculation, "average");
        assert_eq!(request.mode, "totals");
        assert_eq!(request.season_from, "2023-24");
        assert_eq!(request.season_to, "2023-24");
    }

    #[test]
    fn compound_bounds_rank_only_games_with_every_required_stat() {
        let db = Connection::open_in_memory().unwrap();
        let base = "
            WITH bind_fixture AS (
              SELECT $1::INTEGER,$2::INTEGER,$3::INTEGER,$4::INTEGER,$5::INTEGER,$6::INTEGER,
                     $7::INTEGER,$8::INTEGER,$9::INTEGER,$10::INTEGER,$11::INTEGER,
                     $14::INTEGER,$15::INTEGER,$16::INTEGER,$17::INTEGER
            ), base AS (
              SELECT * FROM (VALUES
                (1, 'Ada', 'a', DATE '2024-01-01', 'played', 30, 10),
                (1, 'Ada', 'b', DATE '2024-01-02', 'played', 40, 8),
                (1, 'Ada', 'c', DATE '2024-01-03', 'played', 35, NULL),
                (1, 'Ada', 'd', DATE '2024-01-04', 'dnp', 37, 11),
                (2, 'Bo',  'b', DATE '2024-01-02', 'played', 30, 10),
                (2, 'Bo',  'c', DATE '2024-01-03', 'played', 32, 11),
                (2, 'Bo',  'd', DATE '2024-01-04', 'played', 42, 12),
                (3, 'Cy',  'd', DATE '2024-01-04', 'played', 20, 10)
              ) t(entity_id, entity_name, game_id, game_date, participation, points, assists)
              CROSS JOIN bind_fixture
            )
        ";
        let request = Filters {
            minimum: Some(30.0),
            conditions: vec![StatCondition {
                metric: "assists".into(),
                minimum: Some(10.0),
                maximum: Some(11.0),
            }],
            ..Filters::default()
        };
        let mut args = vec![Bind::Int(0); 17];
        args[11] = Bind::Double(30.0);
        args[12] = Bind::Null;
        let conditions = game_conditions(&request, &mut args).unwrap();
        let points = metric("points").unwrap();
        let (sql, order) = run_games(&request, &points, base, &conditions);
        let games = query(
            &db,
            &format!("{sql} SELECT * FROM result ORDER BY {order}"),
            &args,
        )
        .unwrap();
        assert_eq!(
            games
                .iter()
                .map(|row| (
                    row["entity_name"].as_str().unwrap(),
                    row["game_id"].as_str().unwrap()
                ))
                .collect::<Vec<_>>(),
            vec![("Bo", "c"), ("Ada", "a"), ("Bo", "b")]
        );
        let (sql, order) = run_counts(&request, &points, base, &conditions);
        let counts = query(
            &db,
            &format!("{sql} SELECT * FROM result ORDER BY {order}"),
            &args,
        )
        .unwrap();
        assert_eq!(counts.len(), 2);
        assert_eq!(counts[0]["entity_name"], "Bo");
        assert_eq!(counts[0]["value"], 2.0);
        assert_eq!(counts[1]["entity_name"], "Ada");
        assert_eq!(counts[1]["value"], 1.0);
        assert_eq!(counts[1]["appearances"], 3);
        assert_eq!(counts[1]["evaluated_games"], 2);
    }

    #[test]
    fn plain_question_ranks_compound_conditions_or_filters_one_player() {
        let mut request = Filters {
            mode: "ask".into(),
            question: "Most games with at least 30 points and 10 assists in NBA history".into(),
            ..Filters::default()
        };
        parse_question(&mut request).unwrap();
        assert_eq!(request.mode, "counts");
        assert_eq!(request.league, "NBA");
        assert_eq!(request.metric, "points");
        assert_eq!(request.minimum, Some(30.0));
        assert_eq!(request.conditions[0].metric, "assists");
        assert_eq!(request.conditions[0].minimum, Some(10.0));

        request.mode = "ask".into();
        request.question = "Example Player with 30+ points and 10+ assists".into();
        parse_question(&mut request).unwrap();
        assert_eq!(request.mode, "games");
        assert_eq!(request.person, "Example Player");
        assert_eq!(request.conditions.len(), 1);
    }
}
