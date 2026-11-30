use crate::db::AtlasResult;

use super::{COUNTS, PERCENTAGES, Search};

pub(super) fn sequence_sql(
    base: &str,
    selection: &Search,
    streak: bool,
    stat_filter: &str,
    outcome: &str,
) -> AtlasResult<String> {
    let length = selection.length.unwrap_or(if streak { 2 } else { 5 });
    if !(2..=9999).contains(&length) {
        return Err("Choose a sequence length from 2 through 9999 games.".into());
    }
    let aggregate = match selection.basis.as_str() {
        "" | "total" => "sum",
        "per_game" => "avg",
        _ => return Err("Choose totals or per-game statistics.".into()),
    };
    let streak_anchor = match selection.anchor.as_str() {
        "" | "any" => "true",
        "first" => "min(ordinal) = 1",
        "last" => "max(ordinal) = max(cohort_games)",
        "active" => "max(ordinal) = max(cohort_games) AND max(season) = max(latest_season)",
        _ => {
            return Err(
                "Choose any sequence, the first or last games, or an active sequence.".into(),
            );
        }
    };
    let cohort = if selection.cross_season {
        "entity_id"
    } else {
        "entity_id, season"
    };
    let numbered = format!(
        "{base}, numbered AS (
            SELECT *, row_number() OVER (PARTITION BY {cohort} ORDER BY game_date, game_id) AS ordinal,
                count(*) OVER (PARTITION BY {cohort}) AS cohort_games,
                max(season) OVER (PARTITION BY entity_id) AS latest_season
            FROM boxes WHERE entity_id IS NOT NULL
        )"
    );
    let rates = percentage_projection();
    if streak {
        let totals = count_projection(aggregate, "");
        let win_loss = result_projection("");
        return Ok(format!(
            "{numbered}, game_values AS (
                SELECT *, {rates}, 1 AS games, won::INTEGER AS wins, (NOT won)::INTEGER AS losses
                FROM numbered
            ), streak_hits AS (
                SELECT *, coalesce(({outcome}) AND ({stat_filter}), false) AS qualifies FROM game_values
            ), streak_groups AS (
                SELECT *, count(*) FILTER (WHERE NOT qualifies) OVER (
                    PARTITION BY {cohort} ORDER BY ordinal ROWS UNBOUNDED PRECEDING
                ) AS segment
                FROM streak_hits
            ), streak_totals AS (
                SELECT entity_id, arg_max(display_name, ordinal) AS display_name,
                    arg_min(season, ordinal) AS first_season, arg_max(season, ordinal) AS last_season,
                    arg_min(game_id, ordinal) AS first_game, arg_max(game_id, ordinal) AS last_game,
                    min(game_date) AS first_date, max(game_date) AS last_date,
                    count(*) AS games, {win_loss}, {totals}
                FROM streak_groups WHERE qualifies GROUP BY {cohort}, segment
                HAVING count(*) >= {length} AND ({streak_anchor})
            ), matched AS (SELECT *, {rates} FROM streak_totals)"
        ));
    }

    let span_anchor = match selection.anchor.as_str() {
        "first" => "ordinal = games",
        "last" => "ordinal = cohort_games",
        "active" => "ordinal = cohort_games AND last_season = latest_season",
        _ => "true",
    };
    let sort = if selection.sort.is_empty() {
        "pts"
    } else {
        selection.sort.as_str()
    };
    let sort_coverage = if COUNTS.contains(&sort)
        || PERCENTAGES.iter().any(|(key, _, _)| *key == sort)
        || matches!(sort, "games" | "wins" | "losses")
    {
        format!("{sort} IS NOT NULL")
    } else {
        "true".into()
    };
    let outcome_coverage = if selection.result.is_empty() {
        "true"
    } else {
        "outcome_games = games"
    };
    let preceding = length - 1;
    let totals = count_projection(aggregate, " OVER span");
    let win_loss = result_projection(" OVER span");
    Ok(format!(
        "{numbered}, span_totals AS (
            SELECT entity_id, display_name, ordinal, cohort_games, latest_season,
                first_value(season) OVER span AS first_season, season AS last_season,
                first_value(game_id) OVER span AS first_game, game_id AS last_game,
                first_value(game_date) OVER span AS first_date, game_date AS last_date,
                count(*) OVER span AS games, count(*) FILTER (WHERE {outcome}) OVER span AS outcome_games,
                {win_loss}, {totals}
            FROM numbered WINDOW span AS (
                PARTITION BY {cohort} ORDER BY ordinal ROWS BETWEEN {preceding} PRECEDING AND CURRENT ROW
            )
        ), span_values AS (SELECT *, {rates} FROM span_totals), matched AS (
            SELECT * EXCLUDE (ordinal, cohort_games, latest_season, outcome_games) FROM span_values
            WHERE games = {length} AND ({span_anchor}) AND ({outcome_coverage})
                AND ({sort_coverage}) AND ({stat_filter})
        )"
    ))
}

fn count_projection(aggregate: &str, window: &str) -> String {
    COUNTS
        .iter()
        .map(|key| {
            format!("CASE WHEN count({key}){window} = count(*){window} THEN {aggregate}({key}){window} END AS {key}")
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn result_projection(window: &str) -> String {
    format!("CASE WHEN count(won){window} = count(*){window} THEN count(*) FILTER (WHERE won){window} END AS wins,
            CASE WHEN count(won){window} = count(*){window} THEN count(*) FILTER (WHERE NOT won){window} END AS losses")
}

fn percentage_projection() -> String {
    PERCENTAGES
        .iter()
        .map(|(key, made, attempts)| format!("100.0 * {made} / nullif({attempts}, 0) AS {key}"))
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use duckdb::{Connection, types::Value as Bind};

    use crate::db::query;

    use super::*;

    fn box_scores() -> String {
        let other_counts = COUNTS
            .iter()
            .filter(|key| !["pts", "fgm", "fga"].contains(key))
            .map(|key| format!("NULL::DOUBLE AS {key}"))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "WITH boxes AS (
            SELECT 'example-id' AS entity_id, 'Example Player' AS display_name, *, {other_counts}
            FROM (VALUES
                (2023, DATE '2023-05-01', 'a', true, 12, 1, 1),
                (2023, DATE '2023-05-02', 'b', true, 16, 9, 19),
                (2023, DATE '2023-05-03', 'c', true, NULL, NULL, NULL),
                (2023, DATE '2023-05-04', 'd', false, 20, 9, 9),
                (2023, DATE '2023-05-05', 'e', true, 22, 3, 5),
                (2024, DATE '2024-05-01', 'f', true, 24, 4, 5),
                (2024, DATE '2024-05-02', 'g', NULL, 26, 1, 1)
            ) g(season, game_date, game_id, won, pts, fgm, fga)
        )"
        )
    }

    #[test]
    fn streaks_break_on_missing_stats_and_outcomes() -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        let mut filter = Search {
            length: Some(2),
            result: "win".into(),
            ..Default::default()
        };
        let base = box_scores();
        for (cross_season, expected) in [
            (false, vec![("a", "b")]),
            (true, vec![("a", "b"), ("e", "f")]),
        ] {
            filter.cross_season = cross_season;
            let sql = sequence_sql(&base, &filter, true, "pts >= ?", "won")?;
            let rows = query(
                &db,
                &format!("{sql} SELECT * FROM matched ORDER BY first_date"),
                &[Bind::Int(12)],
            )?;
            let actual = rows
                .iter()
                .map(|row| {
                    (
                        row["first_game"].as_str().unwrap(),
                        row["last_game"].as_str().unwrap(),
                    )
                })
                .collect::<Vec<_>>();
            assert_eq!(actual, expected);
        }
        filter.anchor = "active".into();
        let sql = sequence_sql(&base, &filter, true, "pts >= 12", "won")?;
        assert!(query(&db, &format!("{sql} SELECT * FROM matched"), &[])?.is_empty());
        Ok(())
    }

    #[test]
    fn spans_weight_shooting_rates_and_require_complete_selected_stats() -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        let mut filter = Search {
            length: Some(2),
            basis: "per_game".into(),
            sort: "fg_pct".into(),
            anchor: "first".into(),
            result: "win".into(),
            ..Default::default()
        };
        let base = box_scores();
        let sql = sequence_sql(&base, &filter, false, "fg_pct >= ?", "won")?;
        let select = format!("{sql} SELECT * FROM matched");
        assert!(query(&db, &select, &[Bind::Int(60)])?.is_empty());
        let rows = query(&db, &select, &[Bind::Int(50)])?;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["first_game"], "a");
        assert_eq!(rows[0]["last_game"], "b");
        assert_eq!(rows[0]["games"], 2);
        assert_eq!(rows[0]["wins"], 2);
        assert_eq!(rows[0]["pts"], 14.0);
        assert_eq!(rows[0]["fg_pct"], 50.0);
        assert!(rows[0]["reb"].is_null());

        filter.anchor.clear();
        filter.result.clear();
        let sql = sequence_sql(&base, &filter, false, "true", "true")?;
        let rows = query(
            &db,
            &format!("{sql} SELECT last_game FROM matched ORDER BY last_date"),
            &[],
        )?;
        assert_eq!(
            rows.iter()
                .map(|row| row["last_game"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["b", "e", "g"]
        );
        Ok(())
    }
}
