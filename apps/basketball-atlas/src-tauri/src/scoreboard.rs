use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Days, NaiveDate, Utc};
use duckdb::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    basketball,
    db::{AtlasResult, Records, query, text},
};

#[derive(Default, Deserialize)]
#[serde(default)]
struct Follows {
    leagues: BTreeSet<String>,
    teams: BTreeSet<String>,
    players: BTreeSet<String>,
    games: BTreeSet<String>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Request {
    Board {
        date: String,
        end: Option<String>,
        league: Option<String>,
        team: Option<String>,
    },
    Following {
        date: String,
        end: String,
        follows: Follows,
    },
    Alerts {
        date: String,
        end: String,
        follows: Follows,
    },
    Odds {
        id: String,
        cutoff: String,
    },
    OddsHistory {
        id: String,
        cutoff: String,
    },
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    match serde_json::from_value::<Request>(request)? {
        Request::Board {
            date,
            end,
            league,
            team,
        } => {
            let dates = DateRange::new(&date, end.as_deref().unwrap_or(&date))?;
            let league = league.as_deref().unwrap_or("");
            let team = team.as_deref().unwrap_or("").trim();
            if !["", "NBA", "ABA", "BAA"].contains(&league) || team.chars().count() > 80 {
                return Err("Choose a league and a team name or abbreviation.".into());
            }
            let games = board(db, &dates, league, team)?;
            Ok(json!({"games":games, "freshness":freshness(db)?}))
        }
        Request::Following { date, end, follows } => {
            Ok(json!({"games":followed(db, &DateRange::new(&date, &end)?, &follows)?}))
        }
        Request::Alerts { date, end, follows } => {
            let dates = DateRange::new(&date, &end)?;
            let games = followed(db, &dates, &follows)?;
            let availability = availability(db, &games, &follows)?;
            Ok(json!({"games":games, "availability":availability, "freshness":freshness(db)?}))
        }
        Request::Odds { id, cutoff } => odds(db, &id, &cutoff),
        Request::OddsHistory { id, cutoff } => odds_history(db, &id, &cutoff),
    }
}

pub fn live_games(db: &Connection, request: &Value) -> AtlasResult<(String, Records)> {
    let date = request["date"]
        .as_str()
        .ok_or("Select a date for the live feed.")?;
    let dates = DateRange::new(date, date)?;
    Ok((dates.start.clone(), board(db, &dates, "NBA", "")?))
}

fn freshness(db: &Connection) -> AtlasResult<Value> {
    let rows = query(db, "
        SELECT (SELECT max(game_date) FROM core.dim_game WHERE result_status='final') completed_through,
               (SELECT max(captured_at) FROM raw.nba_pregame_schedule) schedule_observed_at
    ", &[])?;
    Ok(json!(rows.first()))
}

struct DateRange {
    start: String,
    end: String,
}

impl DateRange {
    fn new(start: &str, end: &str) -> AtlasResult<Self> {
        let start = NaiveDate::parse_from_str(start, "%Y-%m-%d")?;
        let end = NaiveDate::parse_from_str(end, "%Y-%m-%d")?;
        if start > end
            || start
                .checked_add_days(Days::new(62))
                .is_none_or(|limit| end > limit)
        {
            return Err("Choose an ordered range of at most 63 dates.".into());
        }
        Ok(Self {
            start: start.to_string(),
            end: end.to_string(),
        })
    }
}

fn board(db: &Connection, dates: &DateRange, league: &str, team: &str) -> AtlasResult<Records> {
    let args = [text(&dates.start), text(&dates.end), text(league)];
    let mut games = basketball::games(db,
        "SELECT * FROM core.game_all_leagues WHERE game_date BETWEEN cast($1 AS DATE) AND cast($2 AS DATE)
            AND ($3='' OR league=$3)", "ORDER BY g.game_date, g.game_id", &args)?;
    let scheduled = if ["", "NBA"].contains(&league) {
        query(db, "
            SELECT f.game_id, f.game_date, 'NBA' league, f.tipoff_at, f.fixture_source,
                f.fixture_observed_at, f.home_team_id, f.away_team_id,
                h.display_name home_name, a.display_name away_name,
                h.abbreviation home_abbr, a.abbreviation away_abbr, s.status capture_status
            FROM core.pregame_fixture f
            JOIN core.dim_team h ON h.team_id=f.home_team_id
            JOIN core.dim_team a ON a.team_id=f.away_team_id
            JOIN raw.nba_pregame_schedule s ON s.game_id=f.game_id AND s.captured_at=f.fixture_observed_at
            WHERE f.game_date BETWEEN cast($1 AS DATE) AND cast($2 AS DATE)
            QUALIFY count(*) OVER (PARTITION BY f.game_id)=1
            ORDER BY f.game_date, f.tipoff_at NULLS LAST, f.game_id
        ", &args[..2])?
    } else {
        Vec::new()
    };
    for game in &mut games {
        game["warehouse_status"] = json!(if game["home_score"].is_number()
            && game["away_score"].is_number()
        {
            "final"
        } else {
            "unavailable"
        });
    }
    let archive_ids: BTreeSet<String> = games
        .iter()
        .filter_map(|row| row["game_id"].as_str().map(str::to_owned))
        .collect();
    let now = Utc::now();
    for mut game in scheduled {
        if game["game_id"]
            .as_str()
            .is_some_and(|id| archive_ids.contains(id))
        {
            continue;
        }
        let tip = timestamp(&game["tipoff_at"]);
        let proposed = match game["capture_status"].as_str() {
            Some("scheduled") if tip.is_none_or(|tip| tip > now) => "scheduled",
            Some("in_progress" | "final" | "scheduled") => "pending",
            _ => "unavailable",
        };
        game["warehouse_status"] = json!(proposed);
        games.push(game);
    }
    let team = team.to_lowercase();
    games.retain(|game| {
        team.is_empty()
            || [
                "home_name",
                "away_name",
                "home_abbr",
                "away_abbr",
                "home_team_id",
                "away_team_id",
            ]
            .iter()
            .any(|field| {
                game[field]
                    .as_str()
                    .is_some_and(|value| value.to_lowercase().contains(&team))
            })
    });
    games.sort_by(|left, right| {
        let key = |game: &Value| {
            (
                game["game_date"].as_str().unwrap_or_default().to_owned(),
                timestamp(&game["tipoff_at"]),
                game["game_id"].as_str().unwrap_or_default().to_owned(),
            )
        };
        key(left).cmp(&key(right))
    });
    Ok(games)
}

fn timestamp(value: &Value) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value.as_str()?)
        .ok()
        .map(|time| time.with_timezone(&Utc))
}

fn followed(db: &Connection, dates: &DateRange, follows: &Follows) -> AtlasResult<Records> {
    if [
        &follows.leagues,
        &follows.teams,
        &follows.players,
        &follows.games,
    ]
    .iter()
    .any(|ids| ids.len() > 500)
    {
        return Err("Follow up to 500 items of each type.".into());
    }
    if follows.leagues.is_empty()
        && follows.teams.is_empty()
        && follows.players.is_empty()
        && follows.games.is_empty()
    {
        return Ok(Vec::new());
    }
    let mut games = board(db, dates, "", "")?;
    let (appearances, roster_matches) = player_matches(db, &games, &follows.players)?;
    games.retain_mut(|game| {
        let id = game["game_id"].as_str().unwrap_or_default();
        let mut entities = Vec::new();
        let mut reasons = BTreeSet::new();
        for (kind, value, set) in [
            ("game", Some(id), &follows.games),
            ("league", game["league"].as_str(), &follows.leagues),
            ("team", game["home_team_id"].as_str(), &follows.teams),
            ("team", game["away_team_id"].as_str(), &follows.teams),
        ] {
            if let Some(value) = value.filter(|value| set.contains(*value)) {
                entities.push(format!("{kind}:{value}"));
                reasons.insert(kind);
            }
        }
        for (reason, hits) in [
            ("player appearance", appearances.get(id)),
            ("published roster", roster_matches.get(id)),
        ] {
            if let Some(players) = hits {
                reasons.insert(reason);
                entities.extend(players.iter().map(|person| format!("player:{person}")));
            }
        }
        game["follow_matches"] = json!(reasons);
        game["follow_entities"] = json!(entities);
        !reasons.is_empty()
    });
    Ok(games)
}

type PlayerMatches = BTreeMap<String, Vec<String>>;

fn player_matches(
    db: &Connection,
    games: &[Value],
    players: &BTreeSet<String>,
) -> AtlasResult<(PlayerMatches, PlayerMatches)> {
    if players.is_empty() || games.is_empty() {
        return Ok((BTreeMap::new(), BTreeMap::new()));
    }
    let games_json = serde_json::to_string(
        &games
            .iter()
            .filter_map(|row| row["game_id"].as_str())
            .collect::<Vec<_>>(),
    )?;
    let players_json = serde_json::to_string(players)?;
    let ids = query(
        db,
        "
        WITH games AS (SELECT unnest(from_json($1, '[\"VARCHAR\"]')) game_id),
            players AS (SELECT try_cast(unnest(from_json($2, '[\"VARCHAR\"]')) AS BIGINT) person_id)
        SELECT DISTINCT a.game_id, a.person_id
        FROM core.fact_player_game_stats a JOIN games USING(game_id) JOIN players USING(person_id)
        WHERE a.participation_status='played'
        UNION
        SELECT DISTINCT a.game_id, a.person_id
        FROM core.aba_player_game_stats a JOIN games USING(game_id) JOIN players USING(person_id)
        WHERE a.participation_status='played'
    ",
        &[text(&games_json), text(&players_json)],
    )?;
    let mut appearances: PlayerMatches = BTreeMap::new();
    for row in &ids {
        if let (Some(game), Some(person)) = (row["game_id"].as_str(), row["person_id"].as_str()) {
            appearances
                .entry(game.to_owned())
                .or_default()
                .push(person.to_owned());
        }
    }

    let mut roster_matches = BTreeMap::new();
    for game in games
        .iter()
        .filter(|row| row["warehouse_status"] == "scheduled")
    {
        let id = game["game_id"].as_str().unwrap_or_default();
        let hits = query(
            db,
            "
            SELECT DISTINCT person_id FROM core.roster_at($1, now()) r
            WHERE r.in_person_dimension AND cast(r.person_id AS VARCHAR) IN (
                SELECT unnest(from_json($2, '[\"VARCHAR\"]'))
            )
        ",
            &[text(id), text(&players_json)],
        )?;
        if !hits.is_empty() {
            roster_matches.insert(
                id.to_owned(),
                hits.iter()
                    .filter_map(|row| row["person_id"].as_str().map(str::to_owned))
                    .collect(),
            );
        }
    }
    Ok((appearances, roster_matches))
}

fn availability(db: &Connection, games: &[Value], follows: &Follows) -> AtlasResult<Records> {
    let ids = serde_json::to_string(
        &games
            .iter()
            .filter_map(|row| row["game_id"].as_str())
            .collect::<Vec<_>>(),
    )?;
    let players = serde_json::to_string(&follows.players)?;
    let teams = serde_json::to_string(&follows.teams)?;
    let directly_followed = serde_json::to_string(&follows.games)?;
    query(db, "
        WITH reports AS (
            SELECT game_id, team_id, person_id, player_name, report_time, status
            FROM core.injury_report_snapshot
            WHERE game_id IN (SELECT unnest(from_json($1, '[\"VARCHAR\"]')))
              AND report_time IS NOT NULL AND report_time <= now() AND person_id IS NOT NULL AND status IS NOT NULL
              AND (cast(person_id AS VARCHAR) IN (SELECT unnest(from_json($2, '[\"VARCHAR\"]')))
                OR cast(team_id AS VARCHAR) IN (SELECT unnest(from_json($3, '[\"VARCHAR\"]')))
                OR game_id IN (SELECT unnest(from_json($4, '[\"VARCHAR\"]'))))
            QUALIFY count(*) OVER (PARTITION BY game_id, team_id, person_id, report_time) = 1
        ), changes AS (
            SELECT *, lag(status) OVER (PARTITION BY game_id, team_id, person_id ORDER BY report_time) prior_status
            FROM reports
        )
        SELECT * FROM changes WHERE prior_status IS DISTINCT FROM status
        QUALIFY row_number() OVER (PARTITION BY game_id, team_id, person_id ORDER BY report_time DESC) = 1
        ORDER BY report_time DESC, game_id, person_id LIMIT 300
    ", &[text(&ids),text(&players),text(&teams),text(&directly_followed)])
}

fn odds(db: &Connection, id: &str, cutoff: &str) -> AtlasResult<Value> {
    let cutoff = DateTime::parse_from_rfc3339(cutoff)
        .map_err(|_| "Choose a cutoff with an explicit timezone offset.")?;
    let available = query(
        db,
        "SELECT count(*) count FROM duckdb_functions() WHERE schema_name='betting' AND function_name='odds_at'",
        &[],
    )?;
    if available
        .first()
        .is_none_or(|row| row["count"].as_u64().unwrap_or(0) == 0)
    {
        return Ok(json!({"rows":[], "unavailable":true}));
    }
    let rows = query(
        db,
        "
        SELECT source, book, market, handicap, observed_at, tipoff_at, phase,
            decimal_home_or_over, decimal_away_or_under, implied_home_or_over, implied_away_or_under
        FROM betting.odds_at($1, cast($2 AS TIMESTAMPTZ))
        ORDER BY source, book, market, handicap, observed_at
    ",
        &[text(id), text(&cutoff.to_rfc3339())],
    )?;
    Ok(json!({"rows":rows, "unavailable":false}))
}

fn odds_history(db: &Connection, id: &str, cutoff: &str) -> AtlasResult<Value> {
    let cutoff = DateTime::parse_from_rfc3339(cutoff)
        .map_err(|_| "Choose a cutoff with an explicit timezone offset.")?;
    let available = query(
        db,
        "SELECT count(*) count FROM duckdb_views()
         WHERE schema_name='betting' AND view_name='eligible_pregame_prices'",
        &[],
    )?;
    if available
        .first()
        .is_none_or(|row| row["count"].as_u64().unwrap_or(0) == 0)
    {
        return Ok(json!({"rows":[], "unavailable":true}));
    }

    // Use the same eligibility and publication cutoff as betting.odds_at,
    // retaining every timestamp instead of the latest one at each handicap.
    let rows = query(
        db,
        "WITH schedule AS (
            SELECT min(tipoff_at) AS tipoff_at
            FROM core.pregame_fixture_at($1, cast($2 AS TIMESTAMPTZ))
            WHERE fixture_observed_at IS NOT NULL
         )
         SELECT p.source, p.book, p.market, p.handicap, p.observed_at, s.tipoff_at,
            p.phase, p.original_quote_time, p.decimal_home_or_over, p.decimal_away_or_under,
            p.implied_home_or_over, p.implied_away_or_under
         FROM betting.eligible_pregame_prices p CROSS JOIN schedule s
         WHERE p.game_id = $1 AND p.observed_at <= cast($2 AS TIMESTAMPTZ)
           AND p.quotes_at_timestamp = 1 AND (s.tipoff_at IS NULL OR p.observed_at < s.tipoff_at)
         ORDER BY p.observed_at, p.source, p.book, p.market, p.handicap",
        &[text(id), text(&cutoff.to_rfc3339())],
    )?;
    Ok(json!({"rows":rows, "unavailable":false}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn odds_history_preserves_line_changes_and_excludes_conflicting_or_late_quotes()
    -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        assert_eq!(
            odds_history(&db, "game", "2026-01-01T17:00:00Z")?["unavailable"],
            true
        );
        db.execute_batch("
            CREATE SCHEMA core;
            CREATE SCHEMA betting;
            CREATE MACRO core.pregame_fixture_at(fixture, known_at) AS TABLE
                SELECT TIMESTAMPTZ '2026-01-01 17:00:00Z' AS tipoff_at,
                       TIMESTAMPTZ '2026-01-01 15:00:00Z' AS fixture_observed_at
                WHERE fixture = 'game' AND known_at >= fixture_observed_at;

            CREATE TABLE prices(game_id VARCHAR, observed_at TIMESTAMPTZ, handicap DOUBLE, price DOUBLE);
            INSERT INTO prices VALUES
                ('game', '2026-01-01 13:00:00Z', -2.5, 1.91),
                ('game', '2026-01-01 14:00:00Z', -3.5, 1.93),
                ('game', '2026-01-01 14:00:00Z', -4.5, 1.96),
                ('game', '2026-01-01 16:00:00Z', -5.5, 1.92),
                ('game', '2026-01-01 16:00:00Z', -5.5, 1.94),
                ('game', '2026-01-01 17:00:00Z', -6.5, 1.91),
                ('game', '2026-01-01 18:00:00Z', -7.5, 1.91),
                ('other', '2026-01-01 13:00:00Z', -8.5, 1.91);
            CREATE VIEW betting.eligible_pregame_prices AS
                SELECT *, 'source' AS source, 'book' AS book, 'spread' AS market,
                       'intraday' AS phase, observed_at::VARCHAR AS original_quote_time,
                       price AS decimal_home_or_over, 1.9 AS decimal_away_or_under,
                       1 / price AS implied_home_or_over, 1 / 1.9 AS implied_away_or_under,
                       count(*) OVER (PARTITION BY game_id, handicap, observed_at) AS quotes_at_timestamp
                FROM prices;
        ")?;
        let result = odds_history(&db, "game", "2026-01-01T13:30:00-05:00")?;
        let rows = result["rows"].as_array().expect("odds rows");
        assert_eq!(
            rows.iter()
                .map(|row| row["handicap"].as_f64())
                .collect::<Vec<_>>(),
            [Some(-2.5), Some(-4.5), Some(-3.5)]
        );
        assert_eq!(rows[1]["observed_at"], rows[2]["observed_at"]);
        let early = odds_history(&db, "game", "2026-01-01T09:00:00-05:00")?;
        assert_eq!(early["rows"].as_array().expect("early odds rows").len(), 3);
        assert!(early["rows"][0]["tipoff_at"].is_null());
        assert_eq!(
            odds_history(&db, "game", "2026-01-01T08:59:59-05:00")?["rows"]
                .as_array()
                .expect("pre-cutoff odds rows")
                .len(),
            1
        );
        assert!(odds_history(&db, "game", "2026-01-01T13:30:00").is_err());
        Ok(())
    }
}
