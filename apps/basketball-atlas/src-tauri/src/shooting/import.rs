use std::collections::{HashMap, HashSet};

use duckdb::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Tracking {
    version: u8,
    source: String,
    game_id: String,
    #[serde(default)]
    frames: Vec<Frame>,
    #[serde(default)]
    events: Vec<ProviderEvent>,
    #[serde(default)]
    metrics: Vec<Metric>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Frame {
    t_ms: u32,
    period: u8,
    seconds_remaining: f64,
    event_id: Option<String>,
    #[serde(default)]
    positions: Vec<Position>,
    ball: Option<Point>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Position {
    person_id: String,
    x: f64,
    y: f64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Point {
    x: f64,
    y: f64,
    z: Option<f64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ProviderEvent {
    id: String,
    t_ms: u32,
    period: u8,
    seconds_remaining: f64,
    action_number: Option<i64>,
    label: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Metric {
    group: String,
    team_id: Option<String>,
    person_id: Option<String>,
    opponent_id: Option<String>,
    name: String,
    value: f64,
    unit: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ShotContext {
    version: u8,
    source: String,
    rows: Vec<Bucket>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Bucket {
    season: String,
    stage: String,
    team_id: Option<String>,
    person_id: Option<String>,
    dimension: String,
    bucket: Option<String>,
    attempts: u32,
    makes: u32,
    threes: Option<u32>,
}

fn short(value: &str) -> bool {
    !value.trim().is_empty() && value.chars().count() <= 160 && !value.chars().any(char::is_control)
}

fn clock(period: u8, seconds: f64) -> bool {
    period > 0 && period <= 20 && (0.0..=1200.0).contains(&seconds)
}

fn point(x: f64, y: f64) -> bool {
    (0.0..=50.0).contains(&x) && (0.0..=94.0).contains(&y)
}

struct Game {
    header: Value,
    players: Vec<Value>,
}

fn game(db: &Connection, id: &str) -> AtlasResult<Game> {
    let mut header = query(
        db,
        "SELECT g.game_id,g.game_date,g.season_year,g.league,g.home_team_id,g.away_team_id,
        h.display_name AS home_name,a.display_name AS away_name
      FROM core.game_all_leagues g LEFT JOIN core.dim_team h ON h.team_id=g.home_team_id
      LEFT JOIN core.dim_team a ON a.team_id=g.away_team_id WHERE g.game_id=$1",
        &[text(id)],
    )?;
    let Some(header) = header.pop() else {
        return Err("Choose a game in the local warehouse.".into());
    };
    let relation = if header["league"] == "ABA" {
        "aba_player_game_stats"
    } else {
        "fact_player_game_stats"
    };
    let players = query(db, &format!("SELECT DISTINCT b.person_id,b.team_id,p.display_name FROM core.{relation} b
        LEFT JOIN core.dim_person p USING(person_id) WHERE b.game_id=$1 ORDER BY b.team_id,p.display_name,b.person_id"), &[text(id)])?;
    Ok(Game { header, players })
}

fn tracking(db: &Connection, id: &str, input: Value, game: &Game) -> AtlasResult<Value> {
    let parsed: Tracking = serde_json::from_value(input)
        .map_err(|error| format!("Tracking import format: {error}"))?;
    if parsed.version != 1 || parsed.game_id != id || !short(&parsed.source) {
        return Err(
            "The tracking file needs version 1, a source, and the selected game ID.".into(),
        );
    }
    let valid_players: HashMap<_, _> = game
        .players
        .iter()
        .filter_map(|row| Some((row["person_id"].as_str()?, row["team_id"].as_str()?)))
        .collect();
    let valid_teams: HashSet<_> = [
        game.header["home_team_id"].as_str(),
        game.header["away_team_id"].as_str(),
    ]
    .into_iter()
    .flatten()
    .collect();
    let linked = if parsed
        .events
        .iter()
        .any(|event| event.action_number.is_some())
    {
        query(
            db,
            "SELECT action_number,period,seconds_remaining FROM core.fact_play_event WHERE game_id=$1",
            &[text(id)],
        )?
    } else {
        Vec::new()
    };
    let actions: HashMap<_, _> = linked
        .iter()
        .filter_map(|row| Some((row["action_number"].as_i64()?, row)))
        .collect();
    let coverage = validate_tracking(&parsed, &valid_players, &valid_teams, &actions)?;
    Ok(json!({"coverage":coverage,"record":parsed}))
}

fn validate_tracking(
    data: &Tracking,
    players: &HashMap<&str, &str>,
    teams: &HashSet<&str>,
    actions: &HashMap<i64, &Value>,
) -> AtlasResult<Value> {
    if data.frames.len() > 100_000 || data.events.len() > 10_000 || data.metrics.len() > 30_000 {
        return Err(
            "The tracking file exceeds the supported frame, event, or metric limits.".into(),
        );
    }
    let mut events = HashMap::new();
    for event in &data.events {
        if !short(&event.id)
            || !short(&event.label)
            || !clock(event.period, event.seconds_remaining)
            || events.insert(event.id.as_str(), event).is_some()
        {
            return Err(
                "Event IDs must be unique and each event needs a valid label and period clock."
                    .into(),
            );
        }
        if let Some(action) = event.action_number {
            let matched = actions.get(&action).is_some_and(|row| {
                row["period"].as_u64() == Some(event.period.into())
                    && row["seconds_remaining"]
                        .as_f64()
                        .is_some_and(|seconds| (seconds - event.seconds_remaining).abs() <= 1.0)
            });
            if !matched {
                return Err(
                    "An event's Atlas action does not match its game, period, or clock.".into(),
                );
            }
        }
    }
    let mut positions = false;
    let mut ball = false;
    let mut ball_height = false;
    for (index, frame) in data.frames.iter().enumerate() {
        if !clock(frame.period, frame.seconds_remaining)
            || index > 0
                && (frame.t_ms <= data.frames[index - 1].t_ms
                    || frame.period < data.frames[index - 1].period)
        {
            return Err("Tracking frames must be chronological with increasing timestamps and a valid period clock.".into());
        }
        if let Some(event) = &frame.event_id
            && !events
                .get(event.as_str())
                .is_some_and(|event| event.period == frame.period)
        {
            return Err(
                "A frame references an unknown event or an event from a different period.".into(),
            );
        }
        let mut participants = HashSet::new();
        for position in &frame.positions {
            if !players.contains_key(position.person_id.as_str())
                || !participants.insert(&position.person_id)
                || !point(position.x, position.y)
            {
                return Err("A frame contains an unknown or repeated player, or coordinates outside the court.".into());
            }
            positions = true;
        }
        if let Some(coordinate) = &frame.ball {
            if !point(coordinate.x, coordinate.y)
                || coordinate
                    .z
                    .is_some_and(|value| !(0.0..=60.0).contains(&value))
            {
                return Err("A frame contains invalid ball coordinates or height.".into());
            }
            ball = true;
            ball_height |= coordinate.z.is_some();
        }
    }
    if let (Some(first), Some(last)) = (data.frames.first(), data.frames.last())
        && data
            .events
            .iter()
            .any(|event| event.t_ms < first.t_ms || event.t_ms > last.t_ms)
    {
        return Err("A tracking event falls outside the supplied frame timeline.".into());
    }
    let mut metrics = HashSet::new();
    for metric in &data.metrics {
        let person = metric.person_id.as_deref();
        let opponent = metric.opponent_id.as_deref();
        let team = metric.team_id.as_deref();
        let valid = match (team, person, opponent) {
            (Some(team), None, None) => teams.contains(team),
            (None, Some(person), None) => players.contains_key(person),
            (Some(team), Some(person), None) => players.get(person) == Some(&team),
            (team, Some(person), Some(opponent)) => players
                .get(person)
                .zip(players.get(opponent))
                .is_some_and(|(primary, against)| {
                    primary != against && team.is_none_or(|team| primary == &team)
                }),
            _ => false,
        };
        // A valid redundant team on a person record does not make a second identity.
        let key = (
            &metric.group,
            team.filter(|_| person.is_none()),
            person,
            opponent,
            &metric.name,
        );
        if !valid
            || !short(&metric.group)
            || !short(&metric.name)
            || metric.unit.as_deref().is_some_and(|value| !short(value))
            || !metric.value.is_finite()
            || !metrics.insert(key)
        {
            return Err("Game metrics need a unique group, subject and name, and valid game participants and numeric values.".into());
        }
    }
    if !positions && !ball && data.metrics.is_empty() {
        return Err(
            "The file contains no usable positions, ball trajectories, or game metrics.".into(),
        );
    }
    Ok(
        json!({"positions":positions,"ball":ball,"ball_height":ball_height,"metrics":!data.metrics.is_empty()}),
    )
}

fn shot_context(db: &Connection, input: Value) -> AtlasResult<Value> {
    let parsed: ShotContext = serde_json::from_value(input)
        .map_err(|error| format!("Shot context import format: {error}"))?;
    if parsed.version != 1
        || !short(&parsed.source)
        || parsed.rows.is_empty()
        || parsed.rows.len() > 50_000
    {
        return Err(
            "The file needs version 1, a source, and between one and 50,000 context rows.".into(),
        );
    }
    let seasons = query(
        db,
        "SELECT DISTINCT season_year,season_type FROM core.game_all_leagues WHERE league='NBA'",
        &[],
    )?;
    let scopes: HashSet<_> = seasons
        .iter()
        .filter_map(|row| Some((row["season_year"].as_str()?, row["season_type"].as_str()?)))
        .collect();
    let people = query(
        db,
        "SELECT CAST(person_id AS VARCHAR) AS person_id FROM core.dim_person",
        &[],
    )?;
    let people: HashSet<_> = people
        .iter()
        .filter_map(|row| row["person_id"].as_str())
        .collect();
    let teams = query(
        db,
        "SELECT CAST(team_id AS VARCHAR) AS team_id FROM core.dim_team",
        &[],
    )?;
    let teams: HashSet<_> = teams
        .iter()
        .filter_map(|row| row["team_id"].as_str())
        .collect();
    let mut seen = HashSet::new();
    for row in &parsed.rows {
        if !matches!(
            row.dimension.as_str(),
            "defender" | "dribbles" | "touch_time" | "shot_clock"
        ) || row.bucket.as_deref().is_some_and(|bucket| !short(bucket))
            || !scopes.contains(&(row.season.as_str(), row.stage.as_str()))
            || row.makes > row.attempts
            || row.threes.is_some_and(|threes| threes > row.makes)
            || row
                .person_id
                .as_deref()
                .is_some_and(|person| !people.contains(person))
            || row
                .team_id
                .as_deref()
                .is_some_and(|team| !teams.contains(team))
            || !seen.insert((
                &row.season,
                &row.stage,
                &row.person_id,
                &row.team_id,
                &row.dimension,
                &row.bucket,
            ))
        {
            return Err("Shot-context rows must have a unique scope and bucket, valid counts and known identities.".into());
        }
    }
    Ok(json!(parsed))
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    match request["operation"].as_str() {
        Some("validate_shot_context") => shot_context(db, request["data"].clone()),
        Some("tracking" | "validate_tracking") => {
            let id = request["game_id"]
                .as_str()
                .ok_or("Choose the game tied to the local tracking file.")?;
            let game = game(db, id)?;
            if request["operation"] == "validate_tracking" {
                tracking(db, id, request["data"].clone(), &game)
            } else {
                Ok(json!({"game":game.header,"players":game.players}))
            }
        }
        _ => Err("Choose a tracking operation.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_import_checks_directional_metrics_and_action_links() {
        let mut raw = json!({"version":1,"source":"Fixture","game_id":"0001","frames":[
            {"t_ms":0,"period":1,"seconds_remaining":610.0,"event_id":"a1","positions":[{"person_id":"11","x":25.0,"y":20.0}]},
            {"t_ms":1200,"period":1,"seconds_remaining":608.8,"ball":{"x":25.0,"y":15.0,"z":7.0}}],
            "events":[{"id":"a1","t_ms":0,"period":1,"seconds_remaining":610.0,"action_number":12,"label":"Shot"}],
            "metrics":[{"group":"hustle","person_id":"11","name":"Deflections","value":3.0},
                {"group":"matchups","person_id":"11","opponent_id":"22","name":"FGA","value":2.0},
                {"group":"matchups","person_id":"22","opponent_id":"11","name":"FGA","value":1.0}]});
        let players = HashMap::from([("11", "100"), ("22", "200")]);
        let teams = HashSet::from(["100", "200"]);
        let action = json!({"period":1,"seconds_remaining":610.0});
        let actions = HashMap::from([(12, &action)]);
        let good: Tracking = serde_json::from_value(raw.clone()).unwrap();
        let coverage = validate_tracking(&good, &players, &teams, &actions).unwrap();
        assert_eq!(
            coverage,
            json!({"positions":true,"ball":true,"ball_height":true,"metrics":true})
        );
        raw["events"][0]["seconds_remaining"] = json!(605);
        let wrong: Tracking = serde_json::from_value(raw).unwrap();
        assert!(validate_tracking(&wrong, &players, &teams, &actions).is_err());
    }
}
