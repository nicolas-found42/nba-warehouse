use duckdb::{Connection, types::Value as Bind};
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};

use super::{Filters, MAX_ADDITIONAL_CONDITIONS, PAGE, choice, entity, season};

const SOURCE: &str = "Basketball Reference season statistics";
const ADVANCED: &[(&str, &str)] = &[
    ("ws", "Win shares"),
    ("ws_48", "Win shares per 48 minutes"),
    ("ows", "Offensive win shares"),
    ("dws", "Defensive win shares"),
    ("bpm", "Box plus/minus"),
    ("obpm", "Offensive box plus/minus"),
    ("dbpm", "Defensive box plus/minus"),
    ("vorp", "Value over replacement player"),
    ("per", "Player efficiency rating"),
    ("usg_percent", "Usage percentage"),
    ("ts_percent", "True shooting percentage"),
];
const PER_POSSESSION: &[(&str, &str)] = &[
    ("pts_per_100_poss", "Points"),
    ("trb_per_100_poss", "Rebounds"),
    ("ast_per_100_poss", "Assists"),
    ("stl_per_100_poss", "Steals"),
    ("blk_per_100_poss", "Blocks"),
    ("tov_per_100_poss", "Turnovers"),
    ("o_rtg", "Offensive rating per 100 possessions"),
    ("d_rtg", "Defensive rating per 100 possessions"),
];

fn stat(key: &str, calculation: &str, career: bool) -> AtlasResult<(String, String)> {
    if career && !matches!(key, "ws" | "ows" | "dws" | "vorp") {
        return Err(
            "Combined published seasons support win shares and value over replacement player."
                .into(),
        );
    }
    if let Some(&(field, label)) = ADVANCED.iter().find(|(name, _)| *name == key) {
        let expr = match field {
            "per" => "try_cast(a.per AS DOUBLE)".into(),
            "ts_percent" => "round(100.0 * a.ts_percent, 8)".into(),
            _ => format!("a.{field}"),
        };
        return Ok((expr, label.into()));
    }
    if let Some(&(field, label)) = PER_POSSESSION.iter().find(|(name, _)| *name == key) {
        if field.ends_with("_per_100_poss") {
            return Ok(if calculation == "per75" {
                (
                    format!("round(0.75 * p.{field}, 8)"),
                    format!("{label} per 75 team possessions"),
                )
            } else {
                (
                    format!("p.{field}"),
                    format!("{label} per 100 team possessions"),
                )
            });
        }
        return Ok((format!("p.{field}"), label.into()));
    }
    Err("Choose a published advanced season statistic.".into())
}

fn season_bound(value: &str) -> AtlasResult<Option<i32>> {
    let normalized = season(value)?;
    normalized
        .split_once('-')
        .map(|(year, _)| Ok(year.parse::<i32>()? + 1))
        .transpose()
}

fn finite_bounds(
    predicates: &mut Vec<String>,
    args: &mut Vec<Bind>,
    field: &str,
    minimum: Option<f64>,
    maximum: Option<f64>,
) -> AtlasResult<()> {
    if minimum.zip(maximum).is_some_and(|(min, max)| min > max) {
        return Err("The minimum must be no greater than the maximum.".into());
    }
    for (operator, limit) in [(">=", minimum), ("<=", maximum)] {
        if let Some(limit) = limit {
            if !limit.is_finite() {
                return Err("Choose a finite stat threshold.".into());
            }
            predicates.push(format!("{field} {operator} ?"));
            args.push(Bind::Double(limit));
        }
    }
    Ok(())
}

pub(super) fn run(db: &Connection, f: &Filters) -> AtlasResult<Value> {
    choice(&f.subject, &["player"])?;
    choice(&f.league, &["", "NBA", "BAA", "ABA"])?;
    choice(&f.stage, &["", "Regular", "Playoffs"])?;
    choice(&f.group, &["season", "team_season", "career"])?;
    choice(&f.calculation, &["total", "per75"])?;
    choice(&f.order, &["asc", "desc"])?;
    if f.game_context.is_active()
        || f.player_context.is_active()
        || !f.game_filter_conditions.is_empty()
        || !f.span_game_conditions.is_empty()
        || f.span_min_matches.is_some()
        || [
            &f.date_from,
            &f.date_to,
            &f.opponent,
            &f.side,
            &f.outcome,
            &f.team_season_result,
        ]
        .iter()
        .any(|value| !value.is_empty())
    {
        return Err(
            "Published season rows use league, stage, season, player, team and stat filters."
                .into(),
        );
    }
    if f.qualification_kind != "games" || f.conditions.len() > MAX_ADDITIONAL_CONDITIONS {
        return Err("Use a games minimum and at most five additional stat conditions.".into());
    }
    let from = season_bound(&f.season_from)?;
    let to = season_bound(&f.season_to)?;
    if from.zip(to).is_some_and(|(from, to)| from > to) {
        return Err("The starting season must precede the ending season.".into());
    }
    let person = f.person.trim();
    if person.chars().count() > 120 {
        return Err("Player names or IDs must be 120 characters or fewer.".into());
    }
    let team = entity(db, &f.team, false)?;
    let stints = f.group == "team_season" || team.is_some();
    let career = f.group == "career";
    if career && f.calculation != "total" {
        return Err(
            "Combined published seasons use additive stats on their published scale.".into(),
        );
    }
    let (value, label) = stat(&f.metric, &f.calculation, career)?;
    let mut source_columns = vec![format!("{value} AS value")];
    let mut summary_columns =
        vec!["CASE WHEN count(value) = count(*) THEN round(sum(value), 8) END AS value".to_owned()];
    let mut condition_columns = Vec::new();
    let mut args = vec![
        text(&f.league),
        text(&f.stage),
        from.map_or(Bind::Null, Bind::Int),
        to.map_or(Bind::Null, Bind::Int),
        text(person),
        team.map_or(Bind::Null, Bind::BigInt),
        Bind::BigInt(i64::from(f.qualification)),
    ];
    let mut measured_filters = vec!["value IS NOT NULL".to_owned(), "games >= ?".to_owned()];
    finite_bounds(
        &mut measured_filters,
        &mut args,
        "value",
        f.minimum,
        f.maximum,
    )?;
    for (index, condition) in f.conditions.iter().enumerate() {
        if condition.minimum.is_none() && condition.maximum.is_none() {
            return Err("Give each additional stat condition a minimum or maximum.".into());
        }
        let field = format!("condition_{}", index + 1);
        let (expr, name) = stat(&condition.metric, &f.calculation, career)?;
        source_columns.push(format!("{expr} AS {field}"));
        summary_columns.push(format!(
            "CASE WHEN count({field}) = count(*) THEN round(sum({field}), 8) END AS {field}"
        ));
        finite_bounds(
            &mut measured_filters,
            &mut args,
            &field,
            condition.minimum,
            condition.maximum,
        )?;
        condition_columns.push(json!({"field":field,"label":name,"metric":condition.metric}));
    }
    args.push(Bind::BigInt(i64::from(f.offset)));
    let team_filter = if stints {
        "AND NOT combined AND (f.team_id IS NULL OR p.team_id = f.team_id)"
    } else {
        ""
    };
    let team_selection = if stints {
        ""
    } else {
        // Use the published aggregate, or a single-team season. A missing
        // multi-team aggregate cannot be reconstructed from rate statistics.
        "QUALIFY combined OR count(*) OVER (PARTITION BY p.league, p.stage, p.season_end_year, p.bref_player_id) = 1"
    };
    let period_data = if career {
        let group_team = if stints { ", team_id" } else { "" };
        let team_fields = if stints {
            "team_id, arg_max(team_abbrev, season_end_year) AS team_abbrev"
        } else {
            "NULL::BIGINT AS team_id, NULL::VARCHAR AS team_abbrev"
        };
        format!(
            "SELECT entity_id, person_id, bref_player_id, arg_max(entity_name, season_end_year) AS entity_name, league, stage,
                {team_fields}, false AS combined, max(season_end_year) AS season_end_year,
                printf('%d-%02d', min(season_end_year)-1, min(season_end_year)%100) AS first_season,
                printf('%d-%02d', max(season_end_year)-1, max(season_end_year)%100) AS last_season,
                count(*) AS seasons, sum(games)::BIGINT AS games, sum(minutes)::BIGINT AS minutes,
                {} FROM selected GROUP BY entity_id, person_id, bref_player_id, league, stage{group_team}",
            summary_columns.join(", ")
        )
    } else {
        "SELECT * FROM selected".into()
    };
    let scope = if career {
        "'Career'"
    } else {
        "printf('%d-%02d', season_end_year-1, season_end_year%100)"
    };
    let order = if f.order == "asc" { "ASC" } else { "DESC" };
    let order = format!(
        "value {order}, season_end_year DESC, league, stage, entity_id, team_abbrev NULLS LAST"
    );
    let result = query(
        db,
        &format!(
            "WITH filters AS (
                SELECT ?::VARCHAR AS league, ?::VARCHAR AS stage, ?::INT AS first_year,
                    ?::INT AS last_year, ?::VARCHAR AS player, ?::BIGINT AS team_id
            ), linked_people AS (
                SELECT source_key, min(person_id) AS person_id FROM core.person_source_id
                WHERE source_system = 'basketball_reference'
                GROUP BY source_key HAVING count(DISTINCT person_id) = 1
            ), published AS (
                SELECT league, season_end_year, players.person_id, bref_player_id,
                    coalesce(players.person_id::VARCHAR, 'bref:' || bref_player_id) AS entity_id,
                    coalesce(a.player_name, p.player_name) AS entity_name, source_team_abbrev AS team_abbrev,
                    coalesce(a.team_id, p.team_id) AS team_id, coalesce(a.g, p.g) AS games,
                    coalesce(a.mp, p.mp) AS minutes, CASE WHEN is_playoffs THEN 'Playoffs' ELSE 'Regular' END AS stage,
                    regexp_full_match(source_team_abbrev, 'TOT|[0-9]+TM') AS combined, {}
                FROM raw.fact_bref_player_season_advanced a
                FULL JOIN raw.fact_bref_player_season_per100 p
                USING (league, season_end_year, bref_player_id, source_team_abbrev, is_playoffs)
                LEFT JOIN linked_people identity ON identity.source_key = bref_player_id
                CROSS JOIN LATERAL (SELECT coalesce(identity.person_id, a.person_id, p.person_id) AS person_id) players
                WHERE is_playoffs IS NOT NULL AND source_team_abbrev IS NOT NULL AND bref_player_id IS NOT NULL
            ), selected AS (
                SELECT p.* FROM published p LEFT JOIN core.dim_person person USING (person_id)
                CROSS JOIN filters f
                WHERE (f.league = '' OR p.league = f.league) AND (f.stage = '' OR p.stage = f.stage)
                    AND (f.first_year IS NULL OR p.season_end_year >= f.first_year)
                    AND (f.last_year IS NULL OR p.season_end_year <= f.last_year)
                    AND (f.player = '' OR p.entity_id = f.player OR lower(p.bref_player_id) = lower(f.player)
                        OR lower(strip_accents(p.entity_name)) = lower(strip_accents(f.player))
                        OR lower(strip_accents(person.display_name)) = lower(strip_accents(f.player)))
                    {team_filter}
                {team_selection}
            ), period_data AS ({period_data}), matching AS (
                SELECT s.* EXCLUDE(person_id,team_id), s.person_id::VARCHAR AS person_id, s.team_id::VARCHAR AS team_id,
                    CASE WHEN combined OR team_abbrev IS NULL THEN 'All teams'
                        ELSE coalesce(t.display_name, team_abbrev) END AS team_name,
                    {scope} AS scope, '{SOURCE}' AS source
                FROM period_data s LEFT JOIN core.dim_team t USING (team_id)
                WHERE {}
            ), paged AS (
                SELECT *, rank() OVER (ORDER BY value {}) AS value_rank
                FROM matching ORDER BY {order} LIMIT {PAGE} OFFSET ?
            ) SELECT (SELECT count(*) FROM matching) AS matching,
                to_json(list(paged ORDER BY {order})) AS stats FROM paged",
            source_columns.join(", "),
            measured_filters.join(" AND "),
            if f.order == "asc" { "ASC" } else { "DESC" },
        ),
        &args,
    )?.remove(0);
    let matching = result["matching"].as_u64().unwrap_or_default();
    let rows = result["stats"].as_array().cloned().unwrap_or_default();
    let source_coverage = query(db, "
        SELECT source_family, league, CASE WHEN is_playoffs THEN 'Playoffs' ELSE 'Regular' END AS stage,
            min(season_end_year) AS first_season_end, max(season_end_year) AS last_season_end
        FROM (
            SELECT 'advanced' AS source_family, league, is_playoffs, season_end_year
                FROM raw.fact_bref_player_season_advanced WHERE bref_player_id IS NOT NULL AND is_playoffs IS NOT NULL
            UNION ALL
            SELECT 'per100', league, is_playoffs, season_end_year
                FROM raw.fact_bref_player_season_per100 WHERE bref_player_id IS NOT NULL AND is_playoffs IS NOT NULL
        ) GROUP BY source_family, league, is_playoffs ORDER BY source_family, league, stage", &[])?;
    Ok(json!({
        "rows":rows, "mode":"published", "subject":"player", "metric":label, "matching":matching, "covered":matching,
        "offset":f.offset, "limit":PAGE, "more":u64::from(f.offset) + (rows.len() as u64) < matching,
        "condition_columns":condition_columns, "source_coverage":source_coverage,
    }))
}
