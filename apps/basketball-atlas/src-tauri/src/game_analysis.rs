use std::collections::HashMap;

use duckdb::Connection;
use serde::Serialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};

const MIN_STATES: u64 = 40;

// Keep the most recent prior season separate from the training data. A game
// contributes one observation per clock bucket, even when it goes to multiple OTs.
const MODEL_STATES: &str = "
WITH eligible AS MATERIALIZED (
    SELECT g.game_id, g.season_start, r.home_score, r.away_score
    FROM core.dim_game g JOIN core.fact_game_result r USING (game_id)
    WHERE g.league_era = 'NBA' AND g.season_type IN ('Regular', 'Playoffs')
      AND g.game_date < $1::DATE
      AND g.season_start BETWEEN $2::INT - 5 AND $2::INT - 1
), recorded AS (
    SELECT game_id, season_start, home_score, away_score, period,
           least(period, 5) AS phase, seconds_remaining, action_number,
           coalesce(last_value(reported_home_score IGNORE NULLS) OVER play_order, 0) AS home,
           coalesce(last_value(reported_away_score IGNORE NULLS) OVER play_order, 0) AS away,
           CASE WHEN (reported_home_score IS NULL) <> (reported_away_score IS NULL) THEN true
                WHEN reported_home_score IS NOT NULL THEN false
                ELSE (action_kind='field_goal' AND shot_made IS DISTINCT FROM false)
                     OR (action_kind='free_throw' AND NOT regexp_matches(
                         coalesce(description,''), '\\bmiss(es|ed)?\\b', 'i'))
                END AS unreported_scoring_event
    FROM core.fact_play_event p JOIN eligible USING (game_id)
    WINDOW play_order AS (
        PARTITION BY game_id ORDER BY period, seconds_remaining DESC, action_number
    )
), observed AS (
    SELECT *, ROW_NUMBER() OVER play_order AS first_play,
           ROW_NUMBER() OVER (
               PARTITION BY game_id ORDER BY period DESC, seconds_remaining, action_number DESC
           ) AS last_play,
           lag(home, 1, 0) OVER play_order AS previous_home,
           lag(away, 1, 0) OVER play_order AS previous_away
    FROM recorded
    WINDOW play_order AS (
        PARTITION BY game_id ORDER BY period, seconds_remaining DESC, action_number
    )
), verified AS (
    SELECT game_id
    FROM observed
    GROUP BY game_id
    HAVING count(*) FILTER (WHERE unreported_scoring_event) = 0
       AND min(period) = 1 AND max(period) >= 4
       AND count(DISTINCT period) = max(period)
       AND min(seconds_remaining) FILTER (WHERE last_play=1) = 0
       AND max(seconds_remaining) FILTER (WHERE first_play=1) >= 695
       AND bool_and(seconds_remaining <= CASE WHEN period <= 4 THEN 720 ELSE 300 END)
       AND bool_and(home >= previous_home AND away >= previous_away)
       AND bool_and(home + away - previous_home - previous_away <= 4
                    AND (home = previous_home OR away = previous_away))
       AND max(home) FILTER (WHERE last_play=1) = max(home_score)
       AND max(away) FILTER (WHERE last_play=1) = max(away_score)
), bucketed AS (
    SELECT o.*, CAST(CASE WHEN seconds_remaining < 120 THEN floor(seconds_remaining / 15)
                        ELSE floor(seconds_remaining / 60) + 6 END AS INT) AS bucket
    FROM observed o SEMI JOIN verified USING (game_id)
    WHERE seconds_remaining > 0
    QUALIFY row_number() OVER (
        PARTITION BY game_id, phase, bucket
        ORDER BY period, seconds_remaining DESC, action_number
    ) = 1
)
SELECT phase, bucket, home-away AS margin, home_score-away_score AS final_margin,
       season_start = $2::INT - 1 AS holdout, count(*) AS n
FROM bucketed
GROUP BY ALL
";

const CHOSEN_SPREAD: &str = "
WITH latest AS (
    SELECT handicap, source, book, observed_at::VARCHAR AS quote,
           tipoff_at::VARCHAR AS tip, decimal_home_or_over, decimal_away_or_under
    FROM betting.closing_price
    WHERE game_id = $1 AND market = 'spread'
    QUALIFY observed_at = max(observed_at) OVER ()
)
SELECT handicap, source, book, quote, tip, decimal_home_or_over, decimal_away_or_under
FROM latest
WHERE (SELECT count(DISTINCT handicap) FROM latest) = 1
ORDER BY source, book
";

#[derive(Clone, Copy, Eq, Hash, PartialEq)]
struct State {
    phase: i64,
    bucket: i64,
    margin: i64,
}

impl State {
    fn new(period: i64, seconds: f64, margin: i64) -> Self {
        let bucket = if seconds < 120.0 {
            (seconds / 15.0).floor() as i64
        } else {
            (seconds / 60.0).floor() as i64 + 6
        };
        Self {
            phase: period.min(5),
            bucket,
            margin,
        }
    }
}

type Outcomes = HashMap<State, Vec<(i64, u64)>>;

#[derive(Clone, Copy, Serialize)]
struct Estimate {
    samples: u64,
    home_win: f64,
    home_cover: Option<f64>,
    push: Option<f64>,
}

fn estimate(pool: &Outcomes, state: State, handicap: Option<f64>) -> Option<Estimate> {
    // Expand the margin neighborhood only where exact-state support is sparse.
    for radius in [0, 1, 2, 3, 5, 8] {
        let records = (state.margin - radius..=state.margin + radius)
            .filter_map(|margin| pool.get(&State { margin, ..state }))
            .flatten();
        let (samples, wins, covers, pushes) = records.fold(
            (0, 0, 0, 0),
            |(samples, wins, covers, pushes), &(final_margin, count)| {
                let margin = handicap.map(|line| line + final_margin as f64);
                (
                    samples + count,
                    wins + if final_margin > 0 { count } else { 0 },
                    covers
                        + if margin.is_some_and(|m| m > 0.0) {
                            count
                        } else {
                            0
                        },
                    pushes + if margin == Some(0.0) { count } else { 0 },
                )
            },
        );
        if samples >= MIN_STATES {
            return Some(Estimate {
                samples,
                home_win: wins as f64 / samples as f64,
                home_cover: handicap.map(|_| covers as f64 / samples as f64),
                push: handicap.map(|_| pushes as f64 / samples as f64),
            });
        }
    }
    None
}

#[derive(Default)]
struct CalibrationBin {
    states: u64,
    predicted: f64,
    won: u64,
    squared_error: f64,
}

fn calibration(pool: &Outcomes, holdout: &Outcomes, season: i64) -> Value {
    let mut bins: [CalibrationBin; 10] = Default::default();
    let mut holdout_states = 0;
    for (&state, outcomes) in holdout {
        holdout_states += outcomes.iter().map(|(_, count)| count).sum::<u64>();
        let Some(prediction) = estimate(pool, state, None) else {
            continue;
        };
        let bin = &mut bins[((prediction.home_win * 10.0) as usize).min(9)];
        for &(final_margin, count) in outcomes {
            let won = final_margin > 0;
            bin.states += count;
            bin.predicted += prediction.home_win * count as f64;
            bin.won += if won { count } else { 0 };
            bin.squared_error += (prediction.home_win - f64::from(won)).powi(2) * count as f64;
        }
    }
    let states: u64 = bins.iter().map(|bin| bin.states).sum();
    let brier = bins.iter().map(|bin| bin.squared_error).sum::<f64>();
    let bins = bins
        .iter()
        .enumerate()
        .filter(|(_, bin)| bin.states > 0)
        .map(|(index, bin)| {
            json!({
                "low": index * 10, "high": (index + 1) * 10, "states": bin.states,
                "predicted": bin.predicted / bin.states as f64,
                "actual": bin.won as f64 / bin.states as f64,
            })
        })
        .collect::<Vec<_>>();
    json!({
        "season": season, "brier": (states > 0).then(|| brier / states as f64),
        "states": states, "holdout_states": holdout_states, "bins": bins,
    })
}

fn number(row: &Value, field: &str) -> Option<i64> {
    row[field].as_i64()
}

fn non_scoring_event(row: &Value) -> bool {
    match row["action_kind"].as_str() {
        Some("field_goal") => row["shot_made"] == false,
        Some("free_throw") => row["description"].as_str().is_some_and(|description| {
            description
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|word| {
                    ["miss", "misses", "missed"]
                        .iter()
                        .any(|miss| word.eq_ignore_ascii_case(miss))
                })
        }),
        _ => true,
    }
}

fn valid_trace(events: &mut [Value], home: i64, away: i64) -> bool {
    if events.first().is_none_or(|first| {
        number(first, "period") != Some(1)
            || first["seconds_remaining"]
                .as_f64()
                .is_none_or(|seconds| seconds < 695.0)
    }) || events.last().is_none_or(|last| {
        number(last, "period").is_none_or(|period| period < 4)
            || last["seconds_remaining"].as_f64() != Some(0.0)
    }) {
        return false;
    }
    let (mut previous_home, mut previous_away, mut previous_period) = (0, 0, 1);
    for row in events {
        if row["home"].is_null() && row["away"].is_null() && non_scoring_event(row) {
            row["home"] = json!(previous_home);
            row["away"] = json!(previous_away);
        }
        let (Some(home), Some(away), Some(period), Some(seconds)) = (
            number(row, "home"),
            number(row, "away"),
            number(row, "period"),
            row["seconds_remaining"].as_f64(),
        ) else {
            return false;
        };
        let length = if period <= 4 { 720.0 } else { 300.0 };
        let (home_change, away_change) = (home - previous_home, away - previous_away);
        if home_change < 0
            || away_change < 0
            || home_change + away_change > 4
            || (home_change > 0 && away_change > 0)
            || !(0.0..=length).contains(&seconds)
            || !(previous_period..=previous_period + 1).contains(&period)
        {
            return false;
        }
        previous_home = home;
        previous_away = away;
        previous_period = period;
    }
    (previous_home, previous_away) == (home, away)
}

fn settled(margin: i64, handicap: Option<f64>) -> Estimate {
    let adjusted = handicap.map(|line| line + margin as f64);
    Estimate {
        samples: 0,
        home_win: f64::from(margin > 0),
        home_cover: adjusted.map(|value| f64::from(value > 0.0)),
        push: adjusted.map(|value| f64::from(value == 0.0)),
    }
}

fn probability(db: &Connection, id: &str) -> AtlasResult<Value> {
    let header = query(
        db,
        "SELECT g.game_date, g.season_start, g.league_era, g.home_team_id, r.home_score, r.away_score,
                g.season_type, (f.game_id IS NOT NULL) AS special_format
         FROM core.dim_game g JOIN core.fact_game_result r USING (game_id)
         LEFT JOIN core.event_period_format f USING (game_id)
         WHERE g.game_id=$1",
        &[text(id)],
    )?;
    let Some(game) = header.first() else {
        return Ok(json!({"reason": "This fixture has no verified final result."}));
    };
    if game["league_era"] != "NBA"
        || game["special_format"] == true
        || !matches!(
            game["season_type"].as_str(),
            Some("Regular" | "Playoffs" | "Play-In" | "Cup")
        )
    {
        return Ok(json!({"reason": "Estimates cover standard timed NBA games."}));
    }
    let mut events = query(
        db,
        "SELECT action_number, period, seconds_remaining,
                action_kind, shot_made, description,
                reported_home_score AS home, reported_away_score AS away
         FROM core.fact_play_event WHERE game_id=$1
         ORDER BY period, seconds_remaining DESC, action_number",
        &[text(id)],
    )?;
    let Some(home) = number(game, "home_score") else {
        return Ok(json!({"reason": "This fixture has no verified final result."}));
    };
    let Some(away) = number(game, "away_score") else {
        return Ok(json!({"reason": "This fixture has no verified final result."}));
    };
    let season = number(game, "season_start").ok_or("Game season is missing.")?;
    let date = game["game_date"].as_str().ok_or("Game date is missing.")?;
    let spreads = query(db, CHOSEN_SPREAD, &[text(id)])?;
    let handicap = spreads.first().and_then(|row| row["handicap"].as_f64());
    let final_result = settled(home - away, handicap);
    let has_trace = valid_trace(&mut events, home, away);
    if !has_trace {
        return Ok(json!({
            "reason": "A complete, final-matching event score trace is unavailable.",
            "final_score": {"home": home, "away": away},
            "settled": final_result,
            "line": spreads.first(),
        }));
    }
    let states = query(db, MODEL_STATES, &[text(date), text(&season.to_string())])?;
    let (mut training, mut holdout) = (Outcomes::new(), Outcomes::new());
    for row in states {
        let (Some(phase), Some(bucket), Some(margin), Some(final_margin), Some(n)) = (
            number(&row, "phase"),
            number(&row, "bucket"),
            number(&row, "margin"),
            number(&row, "final_margin"),
            row["n"].as_u64(),
        ) else {
            continue;
        };
        let pool = if row["holdout"] == true {
            &mut holdout
        } else {
            &mut training
        };
        pool.entry(State {
            phase,
            bucket,
            margin,
        })
        .or_default()
        .push((final_margin, n));
    }
    let mut estimates = HashMap::<State, Option<Estimate>>::new();
    let mut by_action = HashMap::new();
    let points = events
        .iter()
        .enumerate()
        .map(|(index, row)| {
            let action = number(row, "action_number").expect("published action number");
            let period = number(row, "period").expect("validated period");
            let seconds = row["seconds_remaining"].as_f64().expect("validated clock");
            let margin = number(row, "home").expect("validated home score")
                - number(row, "away").expect("validated away score");
            let is_final = index == events.len() - 1;
            let prediction = if is_final {
                Some(final_result)
            } else {
                let state = State::new(period, seconds, margin);
                *estimates
                    .entry(state)
                    .or_insert_with(|| estimate(&training, state, handicap))
            };
            if let Some(prediction) = prediction {
                by_action.insert(action, prediction.home_win);
            }
            json!({
                "action": action, "period": period, "seconds": seconds, "margin": margin,
                "estimate": prediction, "final": is_final,
            })
        })
        .collect::<Vec<_>>();
    let possessions = crate::lineups::game_possessions(db, id);
    let leverage_error = possessions.as_ref().err().map(ToString::to_string);
    let mut leverage = possessions
        .as_deref()
        .unwrap_or_default()
        .iter()
        .filter_map(|possession| {
            let start = number(possession, "start_action")?;
            let end = number(possession, "end_action")?;
            let home_offense = possession["offense_team_id"] == game["home_team_id"];
            let margin = number(possession, "margin")? * if home_offense { 1 } else { -1 };
            let state = State::new(
                number(possession, "period")?,
                possession["start_clock"].as_f64()?,
                margin,
            );
            let before = estimates
                .entry(state)
                .or_insert_with(|| estimate(&training, state, handicap))
                .as_ref()?
                .home_win;
            let after = *by_action.get(&end)?;
            Some((after - before, start, end, possession))
        })
        .collect::<Vec<_>>();
    leverage.sort_by(|a, b| b.0.abs().total_cmp(&a.0.abs()).then(a.1.cmp(&b.1)));
    let leverage = leverage
        .into_iter()
        .take(20)
        .map(|(swing, start, end, row)| {
            json!({
                "swing": swing, "start": start, "end": end, "period": row["period"],
                "offense_team_id": row["offense_team_id"],
            })
        })
        .collect::<Vec<_>>();
    Ok(json!({
        "points": points, "line": spreads.first(), "line_sources": spreads,
        "calibration": calibration(&training, &holdout, season - 1),
        "training_start": season - 5, "training_end": season - 2, "leverage": leverage,
        "leverage_error": leverage_error,
    }))
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let id = request["game_id"].as_str().ok_or("Choose a game first.")?;
    if request["operation"] != "probability" {
        return Err("Unknown game analysis operation.".into());
    }
    probability(db, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outcomes_use_balanced_samples_and_return_a_separate_push_probability() {
        let early = State::new(4, 220.0, 0);
        let late = State::new(4, 12.0, 0);
        let overtime = State::new(5, 12.0, 0);
        let pool = Outcomes::from([
            (early, vec![(-2, 20), (2, 20)]),
            (late, vec![(-2, 10), (2, 10), (3, 20)]),
            (overtime, vec![(-2, 30), (2, 10)]),
        ]);
        assert_eq!(estimate(&pool, early, None).unwrap().home_win, 0.5);
        let cover = estimate(&pool, late, Some(-2.0)).unwrap();
        assert_eq!(cover.samples, 40);
        assert_eq!(cover.home_win, 0.75);
        assert_eq!(cover.home_cover, Some(0.5));
        assert_eq!(cover.push, Some(0.25));
        assert_eq!(estimate(&pool, overtime, None).unwrap().home_win, 0.25);
        assert!(estimate(&pool, State::new(1, 12.0, 0), None).is_none());
    }

    #[test]
    fn training_excludes_target_season_and_holdout_is_separate() -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        db.execute_batch("
            CREATE SCHEMA core;
            CREATE TABLE core.dim_game(game_id VARCHAR, season_start SMALLINT, game_date DATE,
                league_era VARCHAR, season_type VARCHAR);
            CREATE TABLE core.fact_game_result(game_id VARCHAR, home_score INT, away_score INT);
            CREATE TABLE core.fact_play_event(game_id VARCHAR, period SMALLINT, seconds_remaining DOUBLE,
                action_number INT, reported_home_score INT, reported_away_score INT, action_kind VARCHAR,
                shot_made BOOLEAN,description VARCHAR);
            INSERT INTO core.dim_game VALUES
                ('early',2020,'2021-01-01','NBA','Regular'),
                ('holdout',2023,'2024-01-01','NBA','Regular'),
                ('same_season',2024,'2025-01-01','NBA','Regular'),
                ('future',2025,'2026-01-01','NBA','Regular'),
                ('wrong_league',2020,'2021-01-01','ABA','Regular'),
                ('invalid_score',2020,'2021-01-01','NBA','Regular');
            INSERT INTO core.fact_game_result
            SELECT game_id, IF(game_id='invalid_score',4,2), 0 FROM core.dim_game;
            INSERT INTO core.fact_play_event
            SELECT game_id, x.*, 'period', NULL, NULL FROM core.dim_game CROSS JOIN (VALUES
                (1,720,1,0,0), (1,719,2,0,0), (2,720,3,0,0),
                (3,720,4,0,0), (4,720,5,0,0), (4,0,6,2,0)
            ) x;
        ")?;
        let states = query(&db, MODEL_STATES, &[text("2025-02-01"), text("2024")])?;
        let first_bucket = states
            .iter()
            .filter(|row| row["phase"] == 1 && row["bucket"] == 18)
            .collect::<Vec<_>>();
        assert_eq!(first_bucket.len(), 2);
        assert_eq!(
            first_bucket
                .iter()
                .filter(|row| row["holdout"] == true)
                .count(),
            1
        );
        assert!(states.iter().all(|row| row["n"] == 1));
        Ok(())
    }

    #[test]
    fn cover_settlement_uses_home_handicap_and_keeps_unquoted_games_empty() {
        assert_eq!(settled(4, Some(-4.0)).push, Some(1.0));
        assert_eq!(settled(4, Some(-3.5)).home_cover, Some(1.0));
        assert_eq!(settled(4, Some(-4.5)).home_cover, Some(0.0));
        assert_eq!(settled(-4, None).home_cover, None);
    }
}
