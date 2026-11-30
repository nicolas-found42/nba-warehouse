use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    db::{AtlasResult, query, text},
    finder::{date, entity, season},
};

mod event_type;
mod score;

const PAGE_SIZE: i64 = 40;

// The fixture scope is independent of event type and actor. The coverage denominator
// therefore includes games even when none of their published events match the search.
const SCOPE: &str = "
WITH fixtures AS (
    SELECT g.game_id, g.game_date, g.season_year, g.league, g.season_type,
           g.home_team_id, g.away_team_id
    FROM core.game_all_leagues g
    WHERE ($1::VARCHAR = '' OR g.season_year >= $1)
      AND ($2::VARCHAR = '' OR g.season_year <= $2)
      AND ($3::DATE IS NULL OR g.game_date >= $3)
      AND ($4::DATE IS NULL OR g.game_date <= $4)
      AND ($5::BIGINT IS NULL OR $5 IN (g.home_team_id, g.away_team_id))
      AND ($6::BIGINT IS NULL OR $6 IN (g.home_team_id, g.away_team_id))
      AND ($7::VARCHAR = '' OR g.season_type = $7
          OR ($7 = 'regular_playoffs' AND g.season_type IN ('Regular', 'Playoffs')))
)";

#[derive(Default, Deserialize)]
#[serde(default)]
struct Selection {
    season_from: String,
    season_to: String,
    date_from: String,
    date_to: String,
    player: String,
    team: String,
    opponent: String,
    stage: String,
    kind: String,
    period: String,
    clock_min: Option<f64>,
    clock_max: Option<f64>,
    clock_bucket: String,
    score_after: String,
    margin_after: String,
    mode: String,
    offset: u32,
}

impl Selection {
    fn scope(&self, db: &Connection) -> AtlasResult<Vec<Bind>> {
        let first = season(&self.season_from)?;
        let last = season(&self.season_to)?;
        if !last.is_empty() && first > last {
            return Err("The starting season must precede the ending season.".into());
        }
        let from = date(&self.date_from)?;
        let to = date(&self.date_to)?;
        if !self.date_to.is_empty() && self.date_from > self.date_to {
            return Err("The start date must precede the end date.".into());
        }
        if !matches!(
            self.stage.as_str(),
            "" | "Regular"
                | "Playoffs"
                | "regular_playoffs"
                | "PlayIn"
                | "Preseason"
                | "AllStar"
                | "Cup"
                | "Exhibition"
                | "Tiebreaker"
        ) {
            return Err("Choose a supported season stage.".into());
        }
        let team = entity(db, &self.team, false)?;
        let opponent = entity(db, &self.opponent, false)?;
        if team.is_some() && team == opponent {
            return Err("Choose different teams for the event side and its opponent.".into());
        }
        Ok(vec![
            text(&first),
            text(&last),
            from,
            to,
            team.map_or(Bind::Null, Bind::BigInt),
            opponent.map_or(Bind::Null, Bind::BigInt),
            text(&self.stage),
        ])
    }
}

fn candidate_sql(candidates: &str, clock_filter: &str, timed_only: bool) -> String {
    let time_format = if timed_only {
        "AND (CASE WHEN e.period <= coalesce(fmt.regulation_periods, 4) THEN fmt.regulation_mode
                    ELSE fmt.overtime_mode END) IS DISTINCT FROM 'target_score'"
    } else {
        ""
    };
    format!(
        "{SCOPE},
        scoped_events AS (
            SELECT e.game_id, e.action_number, e.period, e.seconds_remaining,
                e.event_person_id AS person_id, e.event_team_id AS team_id
            FROM ({candidates}) e JOIN fixtures g USING (game_id)
            LEFT JOIN core.event_period_format fmt USING (game_id)
            WHERE ($5 IS NULL OR e.event_team_id = $5)
              AND ($6 IS NULL OR ($6 = g.away_team_id AND e.event_team_id = g.home_team_id)
                             OR ($6 = g.home_team_id AND e.event_team_id = g.away_team_id))
              AND ($8::BIGINT IS NULL OR e.event_person_id = $8)
              AND ($9::VARCHAR = '' OR e.period = try_cast($9 AS SMALLINT)
                  OR ($9 = 'ot' AND e.period > coalesce(fmt.regulation_periods, 4)))
              AND ($10::DOUBLE IS NULL OR e.seconds_remaining >= $10)
              AND ($11::DOUBLE IS NULL OR e.seconds_remaining <= $11)
              AND ({clock_filter}) {time_format}
        )
        "
    )
}

fn event_rows(score_filtered: bool) -> String {
    let score_ctes = if score_filtered {
        String::new()
    } else {
        score::ctes("SELECT game_id FROM page")
    };
    format!("
, totals AS (
    SELECT count(*) AS matching, count(person_id) AS attributed, count(*) AS matched_events FROM matches
), page AS (
    SELECT m.*
    FROM matches m JOIN fixtures g USING (game_id)
    ORDER BY g.game_date DESC, m.game_id DESC, m.period, m.seconds_remaining DESC, m.action_number, m.team_id, m.person_id
    LIMIT $12 OFFSET $13
){score_ctes}
SELECT t.*, g.game_date, g.season_year, g.league, g.season_type,
       e.game_id, e.action_number, e.period, e.seconds_remaining,
       e.action_kind, e.source_action, e.source_subtype, e.description, e.shot_made, e.field_goal_value,
       m.team_id, m.person_id, CASE WHEN m.person_id IS NOT NULL THEN 'person' ELSE e.actor_kind END AS actor_kind,
       p.display_name, e.person_id AS source_person_id, e.team_id AS source_team_id, {},
       score.before_score.home AS score_home_before, score.before_score.away AS score_away_before,
       score.after_score.home AS score_home_after, score.after_score.away AS score_away_after,
       team.display_name AS team_name, opponent.team_id AS opponent_id, opponent.display_name AS opponent_name,
       home.display_name AS home_name, away.display_name AS away_name,
       source.source AS play_source, coalesce(fmt.regulation_periods, 4) AS regulation_periods,
       (CASE WHEN e.period <= coalesce(fmt.regulation_periods, 4) THEN fmt.regulation_mode
             ELSE fmt.overtime_mode END = 'target_score') AS untimed
FROM totals t LEFT JOIN page m ON true
LEFT JOIN fixtures g USING (game_id)
LEFT JOIN core.fact_play_event e USING (game_id, action_number)
LEFT JOIN event_scores score USING (game_id, action_number)
LEFT JOIN core.dim_person p ON m.person_id = p.person_id
LEFT JOIN core.dim_team team ON team.team_id = m.team_id
LEFT JOIN core.dim_team opponent ON opponent.team_id = CASE WHEN m.team_id = g.home_team_id THEN g.away_team_id
    WHEN m.team_id = g.away_team_id THEN g.home_team_id END
LEFT JOIN core.dim_team home ON home.team_id = g.home_team_id
LEFT JOIN core.dim_team away ON away.team_id = g.away_team_id
LEFT JOIN audit.play_event_game_source source ON source.game_id = e.game_id
LEFT JOIN core.event_period_format fmt ON fmt.game_id = e.game_id
ORDER BY g.game_date DESC, e.game_id DESC, e.period, e.seconds_remaining DESC, e.action_number, m.team_id, m.person_id",
        score::EVENT_TEAM_MARGINS
    )
}

const PLAYER_ROWS: &str = "
, tally AS (
    SELECT person_id, count(*) AS events, count(DISTINCT game_id) AS games
    FROM matches WHERE person_id IS NOT NULL GROUP BY person_id
), totals AS (
    SELECT (SELECT count(*) FROM tally) AS matching, count(person_id) AS attributed, count(*) AS matched_events FROM matches
), page AS (
    SELECT rank() OVER (ORDER BY tally.events DESC) AS rank, tally.*, p.display_name
    FROM tally JOIN core.dim_person p USING (person_id)
    ORDER BY tally.events DESC, p.display_name, tally.person_id LIMIT $12 OFFSET $13
)
SELECT t.*, page.* FROM totals t LEFT JOIN page ON true
ORDER BY page.events DESC, page.display_name, page.person_id";

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let selection: Selection = serde_json::from_value(request)?;
    let mode = match selection.mode.as_str() {
        "" | "events" => "events",
        "players" => "players",
        _ => return Err("Choose event rows or player totals.".into()),
    };
    let candidates = event_type::candidates(db, &selection.kind)?;
    // Stathead's published clock breakdown includes 3:00 and 6:00 in the middle band.
    let clock_filter = match selection.clock_bucket.as_str() {
        "" => "true",
        "over_6" => "e.seconds_remaining > 360",
        "three_to_six" => "e.seconds_remaining BETWEEN 180 AND 360",
        "under_3" => "e.seconds_remaining < 180",
        _ => return Err("Choose a supported period clock range.".into()),
    };
    let score_filter = match selection.score_after.as_str() {
        "" => "true",
        "ahead" => "score_margin_after > 0",
        "behind" => "score_margin_after < 0",
        "tied" => "score_margin_after = 0",
        _ => return Err("Choose ahead, behind, tied, or any score.".into()),
    };
    let margin_filter = match selection.margin_after.as_str() {
        "" => "true",
        "within_5" => "abs(score_margin_after) <= 5",
        "six_to_ten" => "abs(score_margin_after) BETWEEN 6 AND 10",
        "over_10" => "abs(score_margin_after) > 10",
        _ => return Err("Choose a supported score margin range.".into()),
    };
    if !matches!(selection.period.as_str(), "" | "1" | "2" | "3" | "4" | "ot") {
        return Err("Choose a regulation period or overtime.".into());
    }
    for clock in [selection.clock_min, selection.clock_max]
        .into_iter()
        .flatten()
    {
        if !(0.0..=1200.0).contains(&clock) {
            return Err("Use clock bounds from 0 through 1,200 seconds.".into());
        }
    }
    if let (Some(min), Some(max)) = (selection.clock_min, selection.clock_max)
        && min > max
    {
        return Err("Minimum seconds remaining must be no greater than the maximum.".into());
    }

    let mut args = selection.scope(db)?;
    let coverage = query(
        db,
        &format!(
            "{SCOPE}
            SELECT count(*) AS fixtures,
                count(*) FILTER (WHERE c.published_events > 0) AS games_with_events,
                count(*) FILTER (WHERE c.held_events > 0) AS games_with_held_events
            FROM fixtures g LEFT JOIN audit.event_coverage c USING (game_id)"
        ),
        &args,
    )?;
    args.extend([
        entity(db, &selection.player, true)?.map_or(Bind::Null, Bind::BigInt),
        text(&selection.period),
        selection.clock_min.map_or(Bind::Null, Bind::Double),
        selection.clock_max.map_or(Bind::Null, Bind::Double),
        Bind::BigInt(PAGE_SIZE),
        Bind::BigInt(i64::from(selection.offset)),
    ]);
    let timed_only = selection.clock_min.is_some()
        || selection.clock_max.is_some()
        || !selection.clock_bucket.is_empty();
    let score_filtered = !selection.score_after.is_empty() || !selection.margin_after.is_empty();
    let mut sql = candidate_sql(&candidates, clock_filter, timed_only);
    if score_filtered {
        sql.push_str(&score::ctes("SELECT game_id FROM scoped_events"));
        sql.push_str(&format!(
            ", situated AS (
                SELECT m.*, {} FROM scoped_events m JOIN fixtures g USING (game_id)
                LEFT JOIN event_scores score USING (game_id, action_number)
            ), matches AS (
                SELECT * EXCLUDE (score_margin_after, score_margin_before) FROM situated
                WHERE ({score_filter}) AND ({margin_filter})
            )",
            score::EVENT_TEAM_MARGINS,
        ));
    } else {
        sql.push_str(", matches AS (SELECT * FROM scoped_events)");
    }
    if mode == "events" {
        sql.push_str(&event_rows(score_filtered));
    } else {
        sql.push_str(PLAYER_ROWS);
    }
    let mut rows = query(db, &sql, &args)?;
    let first = rows.first().cloned().unwrap_or_default();
    let row_key = if mode == "events" {
        "game_id"
    } else {
        "person_id"
    };
    rows.retain(|row| !row[row_key].is_null());
    for row in &mut rows {
        if let Some(record) = row.as_object_mut() {
            for field in ["matching", "matched_events", "attributed"] {
                record.remove(field);
            }
        }
    }
    let matching = first["matching"].as_u64().unwrap_or_default();
    let more = u64::from(selection.offset) + (rows.len() as u64) < matching;
    Ok(json!({
        "rows": rows,
        "offset": selection.offset,
        "limit": PAGE_SIZE,
        "more": more,
        "matching": matching,
        "matched_events": first["matched_events"],
        "attributed": first["attributed"],
        "coverage": coverage.first(),
    }))
}
