use std::collections::{BTreeMap, BTreeSet};

use duckdb::{Connection, types::Value as Bind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    basketball::games,
    db::{AtlasResult, Records, query, text},
};

type Seasons = BTreeMap<(String, String), Season>;

// The 1948 BAA and 1950 NBA postseason summaries identify these four
// fixtures as seeding tiebreakers. The Anaheim–Oakland fixture is absent
// from the 1968 ABA playoff results. It stays visible outside the bracket.
// https://www.basketball-reference.com/playoffs/BAA_1948.html
// https://www.basketball-reference.com/playoffs/NBA_1950.html
// https://www.basketball-reference.com/playoffs/ABA_1968.html
const HISTORICAL_STAGE_OVERRIDES: [(&str, &str); 5] = [
    ("0024700193", "Tiebreaker"),
    ("0024700194", "Tiebreaker"),
    ("0024900563", "Tiebreaker"),
    ("0024900564", "Tiebreaker"),
    ("0846700002", "Stage conflict"),
];

#[derive(Default, Serialize)]
struct Season {
    series: Vec<Series>,
    special: Records,
}

#[derive(Clone, Serialize)]
struct Series {
    key: String,
    round: String,
    order: u8,
    round_evidence: &'static str,
    team_a_id: String,
    team_b_id: String,
    team_a_name: String,
    team_b_name: String,
    wins_a: usize,
    wins_b: usize,
    winner_team_id: Option<String>,
    started: String,
    ended: String,
    missing_results: usize,
    sequence_gaps: bool,
    advances_to: Option<String>,
    games: Records,
}

fn field<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

fn year_start(value: &str) -> Option<u16> {
    let (first, last) = value.split_once('-')?;
    let start: u16 = first.parse().ok()?;
    let end: u16 = last.parse().ok()?;
    (first.len() == 4 && last.len() == 2 && (start + 1) % 100 == end).then_some(start)
}

fn valid_scope(league: &str, year: &str) -> bool {
    ["", "NBA", "BAA", "ABA"].contains(&league) && (year.is_empty() || year_start(year).is_some())
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let league = field(&request, "league");
    let year = field(&request, "year");
    if !valid_scope(league, year) {
        return Err("Choose a league and season in the archive.".into());
    }
    match field(&request, "mode") {
        "catalog" => catalog(db),
        "bracket" if !year.is_empty() => Ok(json!(
            postseason(db, league, year, &[])?
                .into_iter()
                .map(|((league, season_year), season)| {
                    json!({"league":league,"season_year":season_year,"series":season.series,"special":season.special})
                })
                .collect::<Vec<_>>()
        )),
        "champions" => champions(db, league),
        "player" => player_history(db, field(&request, "person"), league, year),
        "franchise" => franchise_history(db, field(&request, "team"), league, year),
        "lookup" => lookup(db, field(&request, "kind"), field(&request, "needle")),
        "versus" => versus(db, request),
        _ => Err("Select a postseason or comparison view.".into()),
    }
}

fn catalog(db: &Connection) -> AtlasResult<Value> {
    Ok(json!(query(
        db,
        "
        SELECT league, season_year, count(*) FILTER (WHERE season_type='Playoffs') playoff_games
        FROM core.game_all_leagues WHERE season_type IN ('Regular','Playoffs')
        GROUP BY ALL ORDER BY season_year DESC, league
    ",
        &[]
    )?))
}

fn postseason(db: &Connection, league: &str, year: &str, scopes: &[Value]) -> AtlasResult<Seasons> {
    let scopes = serde_json::to_string(scopes)?;
    let rows = games(
        db,
        "
        SELECT g.*, d.game_label, d.series_game_number
        FROM core.game_all_leagues g
        LEFT JOIN core.dim_game d USING (game_id)
        WHERE ($1='' OR g.league=$1) AND ($2='' OR g.season_year=$2)
          AND (json_array_length($3)=0 OR EXISTS (
              SELECT 1 FROM json_each($3) s
              WHERE (s.value->>'league')=g.league AND (s.value->>'season_year')=g.season_year
          ))
          AND g.season_type IN ('Playoffs','PlayIn','Tiebreaker')
        ",
        "ORDER BY g.league, g.season_year, g.game_date, g.game_id",
        &[text(league), text(year), text(&scopes)],
    )?;
    Ok(assemble(rows))
}

fn published_round(label: &str, year: &str) -> (u8, String) {
    let label = label.trim().replace(" - ", " ");
    let normalized = label.to_lowercase();
    let subdivision = if year_start(year).is_some_and(|year| year < 1970) {
        "Division"
    } else {
        "Conference"
    };
    let side = if normalized.starts_with("east") {
        "East · "
    } else if normalized.starts_with("west") {
        "West · "
    } else {
        ""
    };
    if normalized.contains("first round") || normalized.contains("opening round") {
        (1, format!("{side}First round"))
    } else if normalized.contains("semifinal") {
        (2, format!("{side}{subdivision} semifinals"))
    } else if !side.is_empty() && normalized.contains("final") {
        (3, format!("{side}{subdivision} finals"))
    } else if normalized == "nba finals" || normalized == "finals" {
        (4, "Finals".into())
    } else if year == "1953-54" && matches!(normalized.as_str(), "east -" | "west -") {
        (0, format!("{side}Round robin"))
    } else if label.is_empty() {
        (5, "Round unconfirmed".into())
    } else {
        (5, label)
    }
}

fn assemble(rows: Records) -> Seasons {
    let mut seasons = BTreeMap::new();
    let mut pairs: BTreeMap<(String, String, String, String), Records> = BTreeMap::new();
    for mut row in rows {
        if let Some((_, stage)) = HISTORICAL_STAGE_OVERRIDES
            .iter()
            .find(|(id, _)| *id == field(&row, "game_id"))
        {
            row["season_type"] = json!(stage);
        }
        let league = field(&row, "league").to_owned();
        let year = field(&row, "season_year").to_owned();
        let season: &mut Season = seasons.entry((league.clone(), year.clone())).or_default();
        let home = field(&row, "home_team_id").to_owned();
        let away = field(&row, "away_team_id").to_owned();
        if field(&row, "season_type") != "Playoffs"
            || home.is_empty()
            || away.is_empty()
            || home == away
        {
            season.special.push(row);
            continue;
        }
        let (a, b) = if home < away {
            (home, away)
        } else {
            (away, home)
        };
        pairs.entry((league, year, a, b)).or_default().push(row);
    }
    for ((league, year, a, b), games) in pairs {
        let labels: BTreeSet<_> = games
            .iter()
            .map(|game| field(game, "game_label"))
            .filter(|label| !label.is_empty())
            .map(|label| published_round(label, &year))
            .collect();
        let mut rounds: BTreeMap<(u8, String), Records> = BTreeMap::new();
        for game in games {
            let label = field(&game, "game_label");
            let round = if label.is_empty() && labels.len() == 1 {
                labels.first().expect("one published round").clone()
            } else {
                published_round(label, &year)
            };
            rounds.entry(round).or_default().push(game);
        }
        let season = seasons
            .get_mut(&(league, year.clone()))
            .expect("a season exists for every series");
        for ((order, round), games) in rounds {
            let documented_round = year == "1949-50" && order == 5;
            let (order, round) = if documented_round {
                inaugural_divisions(&a, &b)
                    .map(|(order, name)| (order, name.to_owned()))
                    .unwrap_or((order, round))
            } else {
                (order, round)
            };
            let cumulative_numbering = year == "1953-54" && order == 3;
            let mut series = summarize_series(&a, &b, order, round, games, cumulative_numbering);
            if documented_round && order != 5 {
                series.round_evidence = "Documented historical format";
            }
            season.series.push(series);
        }
    }
    for ((league, year), season) in &mut seasons {
        infer_rounds(league, year, &mut season.series);
        season
            .series
            .sort_by(|a, b| (a.order, &a.started, &a.key).cmp(&(b.order, &b.started, &b.key)));
    }
    seasons
}

fn inaugural_divisions(a: &str, b: &str) -> Option<(u8, &'static str)> {
    // 1950 had three divisions. Syracuse advanced directly from the Eastern
    // Division Finals while the Central and Western winners played a semifinal.
    // https://www.basketball-reference.com/playoffs/NBA_1950.html
    match (a, b) {
        ("1610610025", "1610612747") | ("1610612758", "1610612765") => {
            Some((1, "Central · Division semifinals"))
        }
        ("1610610036", "1610612752") | ("1610612744", "1610612755") => {
            Some((1, "East · Division semifinals"))
        }
        ("1610610023", "1610612737") | ("1610610030", "1610610033") => {
            Some((1, "West · Division semifinals"))
        }
        ("1610612747", "1610612765") => Some((2, "Central · Division finals")),
        ("1610612752", "1610612755") => Some((2, "East · Division finals")),
        ("1610610023", "1610610030") => Some((2, "West · Division finals")),
        ("1610610023", "1610612747") => Some((3, "Semifinals")),
        _ => None,
    }
}

fn summarize_series(
    a: &str,
    b: &str,
    order: u8,
    round: String,
    games: Records,
    cumulative_numbering: bool,
) -> Series {
    let first = &games[0];
    let (team_a_name, team_b_name) = if field(first, "home_team_id") == a {
        (field(first, "home_name"), field(first, "away_name"))
    } else {
        (field(first, "away_name"), field(first, "home_name"))
    };
    let wins_a = games
        .iter()
        .filter(|game| field(game, "winner_team_id") == a)
        .count();
    let wins_b = games
        .iter()
        .filter(|game| field(game, "winner_team_id") == b)
        .count();
    let missing_results = games.len() - wins_a - wins_b;
    // Archival providers sometimes reverse or scramble the series-game labels.
    // Canonical dates order the games. Only impossible numbers and proven gaps
    // in the set of recorded numbers indicate missing results in a series.
    let numbers = games
        .iter()
        .filter_map(|game| game["series_game_number"].as_u64())
        .filter(|number| *number > 0)
        .collect::<Vec<_>>();
    let distinct: BTreeSet<_> = numbers.iter().copied().collect();
    let sequence_gaps = order != 0
        && !cumulative_numbering
        && (distinct.len() != numbers.len()
            || distinct
                .last()
                .is_some_and(|last| *last > games.len() as u64));
    let winner_team_id = if order != 0 && missing_results == 0 && !sequence_gaps && wins_a != wins_b
    {
        Some(if wins_a > wins_b { a } else { b }.to_owned())
    } else {
        None
    };
    Series {
        key: format!("{a}-{b}-{}", field(first, "game_id")),
        round,
        order,
        round_evidence: if order == 0 {
            "Historical format and fixture labels"
        } else if games
            .iter()
            .any(|game| !field(game, "game_label").is_empty())
        {
            "Published fixture labels"
        } else {
            "Unconfirmed round"
        },
        team_a_id: a.to_owned(),
        team_b_id: b.to_owned(),
        team_a_name: team_a_name.to_owned(),
        team_b_name: team_b_name.to_owned(),
        wins_a,
        wins_b,
        winner_team_id,
        started: field(first, "game_date").to_owned(),
        ended: games
            .last()
            .map(|game| field(game, "game_date"))
            .unwrap_or_default()
            .to_owned(),
        missing_results,
        sequence_gaps,
        advances_to: None,
        games,
    }
}

fn advancing_distances(series: &[Series], final_idx: usize) -> Option<Vec<Option<u8>>> {
    let mut distances = vec![None; series.len()];
    distances[final_idx] = Some(0u8);
    let mut order: Vec<_> = (0..series.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(&series[i].ended));
    for i in order {
        let previous = &series[i];
        if previous.order == 0 || i == final_idx {
            continue;
        }
        let winner = previous.winner_team_id.as_deref()?;
        let loser = if winner == previous.team_a_id {
            &previous.team_b_id
        } else {
            &previous.team_a_id
        };
        let next_rounds: Vec<_> = series
            .iter()
            .enumerate()
            .filter(|(_, next)| {
                next.order != 0
                    && next.started > previous.ended
                    && [next.team_a_id.as_str(), next.team_b_id.as_str()].contains(&winner)
            })
            .collect();
        if series.iter().any(|next| {
            next.order != 0
                && next.started > previous.ended
                && [&next.team_a_id, &next.team_b_id].contains(&loser)
        }) {
            return None;
        }
        let (next, _) = next_rounds
            .into_iter()
            .min_by_key(|(_, next)| &next.started)?;
        distances[i] = distances[next].and_then(|distance| distance.checked_add(1));
        distances[i]?;
    }
    Some(distances)
}

fn title_score_complete(series: &Series, league: &str, year: &str) -> bool {
    // The inaugural NBA-era championship series were best of seven. A source-
    // labeled final alone says nothing about whether its decisive result arrived.
    valid_scope(league, year)
        && series.winner_team_id.is_some()
        && series.wins_a.max(series.wins_b) == 4
        && series.wins_a.min(series.wins_b) < 4
}

fn infer_rounds(league: &str, year: &str, series: &mut [Series]) {
    let official: Vec<_> = series
        .iter()
        .enumerate()
        .filter(|(_, s)| s.order == 4)
        .map(|(i, _)| i)
        .collect();
    let final_idx = match official.as_slice() {
        [i] => *i,
        [] => {
            let Some((i, candidate)) = series.iter().enumerate().max_by_key(|(_, s)| &s.ended)
            else {
                return;
            };
            if !title_score_complete(candidate, league, year)
                || candidate.order != 5
                || series
                    .iter()
                    .enumerate()
                    .any(|(j, other)| j != i && other.ended >= candidate.ended)
            {
                return;
            }
            i
        }
        _ => return,
    };
    let Some(distances) = advancing_distances(series, final_idx) else {
        return;
    };
    let successors: Vec<_> = series
        .iter()
        .enumerate()
        .map(|(i, previous)| {
            let winner = previous.winner_team_id.as_deref()?;
            let depth = distances[i]?;
            if depth == 0 {
                return None;
            }
            series
                .iter()
                .enumerate()
                .filter(|(j, next)| {
                    distances[*j] == Some(depth - 1)
                        && next.started > previous.ended
                        && [next.team_a_id.as_str(), next.team_b_id.as_str()].contains(&winner)
                })
                .min_by_key(|(_, next)| &next.started)
                .map(|(_, next)| next.key.clone())
        })
        .collect();
    let inferred_modern = league == "NBA"
        && year_start(year).is_some_and(|y| y >= 1983)
        && distances.iter().flatten().copied().max() == Some(3);
    for (i, distance) in distances.into_iter().enumerate() {
        let Some(distance) = distance else { continue };
        let current = &mut series[i];
        current.advances_to = successors[i].clone();
        if current.order != 5 || current.round_evidence != "Unconfirmed round" {
            continue;
        }
        (current.order, current.round) = match distance {
            0 => (4, "Finals".into()),
            1 if inferred_modern => (3, "Conference finals".into()),
            2 if inferred_modern => (2, "Conference semifinals".into()),
            3 if inferred_modern => (1, "First round".into()),
            1 if league == "ABA" && year == "1967-68" => (3, "Division finals".into()),
            2 if league == "ABA" && year == "1967-68" => (2, "Division semifinals".into()),
            2 if league == "ABA" && year == "1975-76" => (2, "First round".into()),
            1 => (3, "Semifinals".into()),
            2 => (2, "Quarterfinals".into()),
            _ => (1, "Earlier elimination round".into()),
        };
        current.round_evidence = "Inferred from verified advancement";
    }
}

fn champions(db: &Connection, league: &str) -> AtlasResult<Value> {
    let seasons = postseason(db, league, "", &[])?;
    Ok(json!(seasons.into_iter().rev().map(|((league, season_year), season)| {
        let finals: Vec<_> = season.series.into_iter().filter(|series| series.order == 4).collect();
        let final_series = match finals.as_slice() { [series] => Some(series), _ => None };
        json!({"league":league,"season_year":season_year,
            "championship_verified": final_series.is_some_and(|s| title_score_complete(s, &league, &season_year)),
            "final_series":final_series})
    }).collect::<Vec<_>>()))
}

pub(crate) fn verified_finalists(
    db: &Connection,
    league: &str,
    champions_only: bool,
) -> AtlasResult<Vec<Value>> {
    let mut teams = Vec::new();
    for ((league, season_year), season) in postseason(db, league, "", &[])? {
        let mut finals = season.series.iter().filter(|series| series.order == 4);
        let Some(final_series) = finals.next() else {
            continue;
        };
        if finals.next().is_some() || !title_score_complete(final_series, &league, &season_year) {
            continue;
        }
        for team_id in [&final_series.team_a_id, &final_series.team_b_id] {
            if !champions_only || final_series.winner_team_id.as_ref() == Some(team_id) {
                teams.push(json!({"league":league,"season_year":season_year,"team_id":team_id}));
            }
        }
    }
    Ok(teams)
}

pub(crate) fn verified_nba_playoff_fields(db: &Connection) -> AtlasResult<Vec<Value>> {
    let mut fields = Vec::new();
    for ((league, season_year), season) in postseason(db, "NBA", "", &[])? {
        if season_year.as_str() < "2002-03" {
            continue;
        }
        let mut finals = season.series.iter().filter(|series| series.order == 4);
        let Some(final_series) = finals.next() else {
            continue;
        };
        if finals.next().is_some() || !title_score_complete(final_series, &league, &season_year) {
            continue;
        }
        let first_round: Vec<_> = season
            .series
            .iter()
            .filter(|series| series.order == 1)
            .collect();
        let verified = first_round.len() == 8
            && first_round.iter().all(|series| {
                series.missing_results == 0
                    && series.winner_team_id.is_some()
                    && series.wins_a.max(series.wins_b) == 4
            });
        if verified {
            let teams: BTreeSet<_> = first_round
                .iter()
                .flat_map(|series| [&series.team_a_id, &series.team_b_id])
                .collect();
            if teams.len() == 16 {
                fields.push(json!({"season_year":season_year,"teams":teams}));
            }
        }
    }
    Ok(fields)
}

fn entity(db: &Connection, kind: &str, id: &str) -> AtlasResult<Value> {
    let (table, column) = match kind {
        "player" => ("dim_person", "person_id"),
        "team" => ("dim_team", "team_id"),
        _ => return Err("Choose a player or franchise.".into()),
    };
    let id = id
        .parse::<i64>()
        .map_err(|_| "Choose an entity from the directory.")?;
    query(
        db,
        &format!("SELECT {column} AS entity_id, display_name FROM core.{table} WHERE {column}=$1"),
        &[Bind::BigInt(id)],
    )?
    .into_iter()
    .next()
    .ok_or_else(|| "The selected entity is unavailable.".into())
}

fn player_history(db: &Connection, id: &str, league: &str, year: &str) -> AtlasResult<Value> {
    let identity = entity(db, "player", id)?;
    let participation = query(db, "
        SELECT g.league,g.season_year,g.game_date,p.game_id,p.team_id,p.participation_status,p.points pts,p.reb,p.assists ast
        FROM core.fact_player_game_stats p JOIN core.game_all_leagues g USING(game_id)
        WHERE p.person_id=$1::BIGINT AND g.season_type IN ('Playoffs','PlayIn','Tiebreaker')
          AND ($2='' OR g.league=$2) AND ($3='' OR g.season_year=$3)
        UNION ALL
        SELECT g.league,g.season_year,g.game_date,p.game_id,p.team_id,p.participation_status,p.pts,p.reb,p.ast
        FROM core.aba_player_game_stats p JOIN core.aba_game g USING(game_id)
        WHERE p.person_id=$1::BIGINT AND g.season_type IN ('Playoffs','PlayIn','Tiebreaker')
          AND ($2='' OR g.league=$2) AND ($3='' OR g.season_year=$3)
    ", &[text(id),text(league),text(year)])?;
    if participation.is_empty() {
        return Ok(json!({"identity":identity,"years":[]}));
    }
    let mut scopes = BTreeMap::new();
    let mut lines = BTreeMap::new();
    let mut appearances = BTreeMap::<(&str, &str, &str), Vec<&Value>>::new();
    for row in &participation {
        let league = field(row, "league");
        let year = field(row, "season_year");
        let team = field(row, "team_id");
        scopes.insert((league, year), json!({"league":league,"season_year":year}));
        lines.insert((field(row, "game_id"), team), row);
        appearances
            .entry((league, year, team))
            .or_default()
            .push(row);
    }
    let seasons = postseason(db, league, year, &scopes.into_values().collect::<Vec<_>>())?;
    let years = seasons
        .into_iter()
        .rev()
        .map(|((league, year), season)| {
            let mut entries = Vec::new();
            for series in season.series {
                for team in [&series.team_a_id, &series.team_b_id] {
                    if !appearances.contains_key(&(league.as_str(), year.as_str(), team.as_str())) {
                        continue;
                    }
                    // A box anywhere in this series verifies the affiliation. For a
                    // wholly missing series require a recorded game on both sides
                    // of it, which avoids projecting a player's clubs across a trade.
                    let team_rows = &appearances[&(league.as_str(), year.as_str(), team.as_str())];
                    let in_series = series
                        .games
                        .iter()
                        .any(|g| lines.contains_key(&(field(g, "game_id"), team.as_str())));
                    let bracketed = season_game_affiliation(team_rows, &series);
                    if in_series || bracketed {
                        let annotated = series
                            .games
                            .iter()
                            .map(|game| {
                                player_game(
                                    game,
                                    lines.get(&(field(game, "game_id"), team.as_str())).copied(),
                                    team,
                                )
                            })
                            .collect::<Vec<_>>();
                        entries.push(json!({"team_id":team,"series":series,"games":annotated}));
                    }
                }
            }
            let special = season
                .special
                .into_iter()
                .filter_map(|game| {
                    let game_id = field(&game, "game_id");
                    let line = [field(&game, "home_team_id"), field(&game, "away_team_id")]
                        .into_iter()
                        .find_map(|team| lines.get(&(game_id, team)))?;
                    Some(player_game(&game, Some(line), field(line, "team_id")))
                })
                .collect::<Vec<_>>();
            json!({"league":league,"season_year":year,"entries":entries,"special":special})
        })
        .collect::<Vec<_>>();
    Ok(json!({"identity":identity,"years":years}))
}

fn season_game_affiliation(team_rows: &[&Value], series: &Series) -> bool {
    team_rows
        .iter()
        .any(|row| field(row, "game_date") < series.started.as_str())
        && team_rows
            .iter()
            .any(|row| field(row, "game_date") > series.ended.as_str())
}

fn player_game(game: &Value, line: Option<&Value>, team: &str) -> Value {
    let mut row = game.clone();
    row["team_id"] = json!(team);
    row["participation_status"] = line
        .map(|r| r["participation_status"].clone())
        .unwrap_or(Value::Null);
    row["pts"] = line.map(|r| r["pts"].clone()).unwrap_or(Value::Null);
    row["reb"] = line.map(|r| r["reb"].clone()).unwrap_or(Value::Null);
    row["ast"] = line.map(|r| r["ast"].clone()).unwrap_or(Value::Null);
    row
}

fn franchise_history(db: &Connection, id: &str, league: &str, year: &str) -> AtlasResult<Value> {
    let identity = entity(db, "team", id)?;
    let seasons = query(db, "
        WITH played AS (
            SELECT g.league,g.season_year,g.season_start,count(*) published_games,
                count(*) FILTER (WHERE g.season_type='Playoffs') playoff_games
            FROM core.game_all_leagues g
            WHERE $1::BIGINT IN (g.home_team_id,g.away_team_id)
              AND ($2='' OR g.league=$2) AND ($3='' OR g.season_year=$3)
            GROUP BY ALL
        )
        SELECT p.*,s.wins,s.losses,
            coalesce(a.historical_name,v.historical_name,t.display_name) historical_name,
            (SELECT string_agg(DISTINCT coach_name, ', ' ORDER BY coach_name)
             FROM core.fact_coach_season c WHERE c.team_id=$1::BIGINT AND c.season_year=p.season_year
                AND NOT EXISTS (
                    SELECT 1 FROM core.regular_standings_all_leagues other
                    WHERE other.team_id=c.team_id AND other.season_year=c.season_year AND other.league<>p.league
                )) coaches
        FROM played p
        JOIN core.dim_team t ON t.team_id=$1::BIGINT
        LEFT JOIN core.regular_standings_all_leagues s ON s.team_id=t.team_id
            AND s.league=p.league AND s.season_year=p.season_year
        LEFT JOIN LATERAL (
            SELECT min(team_name) historical_name FROM core.team_source_id
            WHERE team_id=t.team_id AND league=p.league AND season_end_year=p.season_start+1
                AND source_system='basketball_reference'
            HAVING count(DISTINCT team_name)=1
        ) a ON true
        LEFT JOIN LATERAL (
            SELECT full_name historical_name FROM core.dim_team_version v
            WHERE v.team_id=t.team_id AND v.valid_from<=p.season_start
              AND (v.valid_to IS NULL OR v.valid_to>=p.season_start)
            ORDER BY v.valid_from DESC LIMIT 1
        ) v ON true
        ORDER BY p.season_year DESC,p.league
    ", &[text(id),text(league),text(year)])?;
    if seasons.is_empty() {
        return Ok(json!({"identity":identity,"years":[]}));
    }
    let mut brackets = postseason(db, league, year, &seasons)?;
    let years = seasons
        .into_iter()
        .map(|mut season| {
            let key = (
                field(&season, "league").to_owned(),
                field(&season, "season_year").to_owned(),
            );
            let bracket = brackets.remove(&key);
            let season_concluded = bracket.as_ref().is_some_and(|b| {
                b.series.iter().filter(|s| s.order == 4).count() == 1
                    && b.series
                        .iter()
                        .any(|s| s.order == 4 && title_score_complete(s, &key.0, &key.1))
            });
            let mut series = bracket
                .map(|b| {
                    b.series
                        .into_iter()
                        .filter(|s| s.team_a_id == id || s.team_b_id == id)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            series.sort_by(|a, b| (&a.ended, &a.key).cmp(&(&b.ended, &b.key)));
            season["finish"] = json!(franchise_finish(series.last(), id, season_concluded));
            season["series"] = json!(
                series
                    .into_iter()
                    .map(|mut s| {
                        s.games.clear();
                        s
                    })
                    .collect::<Vec<_>>()
            );
            season
        })
        .collect::<Vec<_>>();
    Ok(json!({"identity":identity,"years":years}))
}

fn franchise_finish(series: Option<&Series>, id: &str, season_concluded: bool) -> String {
    let Some(series) = series else {
        return if season_concluded {
            "No playoff appearance"
        } else {
            "Postseason unavailable"
        }
        .to_owned();
    };
    let Some(winner) = series.winner_team_id.as_deref() else {
        return "Result unconfirmed".into();
    };
    if series.order == 4 && season_concluded {
        return if winner == id {
            "Won Finals"
        } else {
            "Lost Finals"
        }
        .to_owned();
    }
    if series.order == 0 || series.order == 5 {
        return if winner == id {
            "Won recorded matchup"
        } else {
            "Lost recorded matchup"
        }
        .to_owned();
    }
    if !season_concluded {
        return format!("Reached {}", series.round);
    }
    format!(
        "{} {}",
        if winner == id { "Won" } else { "Lost" },
        series.round
    )
}

fn lookup(db: &Connection, kind: &str, needle: &str) -> AtlasResult<Value> {
    let name = needle.trim().chars().take(100).collect::<String>();
    let text = [text(&name)];
    if name.is_empty() {
        return Ok(json!([]));
    }
    let rows = match kind {
        "player" => query(db, "
            SELECT p.person_id AS entity_id, p.display_name,
                concat_ws('–',p.from_year,p.to_year) subtitle
            FROM core.dim_person p
            WHERE p.person_id=try_cast($1 AS BIGINT)
                OR contains(lower(strip_accents(p.display_name)),lower(strip_accents($1)))
            ORDER BY starts_with(lower(p.display_name),lower($1)) DESC,p.to_year DESC NULLS LAST,p.display_name,p.person_id
            LIMIT 12
        ",&text)?,
        "team" => query(db, "
            SELECT t.team_id AS entity_id,t.display_name,t.abbreviation subtitle
            FROM core.dim_team t
            WHERE t.team_id=try_cast($1 AS BIGINT) OR lower(t.abbreviation)=lower($1)
                OR contains(lower(strip_accents(t.display_name)),lower(strip_accents($1)))
                OR EXISTS (
                    SELECT 1 FROM core.team_source_id a WHERE a.team_id=t.team_id
                    AND contains(lower(strip_accents(a.team_name)),lower(strip_accents($1)))
                )
            ORDER BY starts_with(lower(t.display_name),lower($1)) DESC,t.display_name,t.team_id
            LIMIT 12
        ",&text)?,
        _ => return Err("Choose players or franchises for the comparison.".into()),
    };
    Ok(json!(rows))
}

#[derive(Deserialize, Serialize)]
struct Participant {
    kind: String,
    id: String,
    #[serde(default)]
    from: String,
    #[serde(default)]
    through: String,
}

fn versus(db: &Connection, request: Value) -> AtlasResult<Value> {
    let league = field(&request, "league");
    let stage = field(&request, "stage");
    let meetings = request["meetings"].as_bool().unwrap_or(false);
    if !["", "Regular", "Playoffs"].contains(&stage) {
        return Err("Choose a regular-season or playoff comparison.".into());
    }
    let participants: Vec<Participant> = serde_json::from_value(request["participants"].clone())?;
    if !(2..=6).contains(&participants.len()) || (meetings && participants.len() != 2) {
        return Err(
            "Select two to six participants, or exactly two for head-to-head games.".into(),
        );
    }
    for participant in &participants {
        if !["player", "team"].contains(&participant.kind.as_str())
            || participant.id.parse::<i64>().is_err()
            || !valid_scope(league, &participant.from)
            || !valid_scope(league, &participant.through)
            || (!participant.from.is_empty()
                && !participant.through.is_empty()
                && participant.from > participant.through)
        {
            return Err("Check the comparison entities and their season ranges.".into());
        }
    }
    let entities = participants
        .iter()
        .map(|p| entity(db, &p.kind, &p.id))
        .collect::<AtlasResult<Vec<_>>>()?;
    let params = serde_json::to_string(&participants)?;
    let offset = request["offset"].as_u64().unwrap_or(0).min(20_000) as i64;
    let excluded = serde_json::to_string(&HISTORICAL_STAGE_OVERRIDES.map(|(id, _)| id))?;
    let result = query(
        db,
        include_str!("postseason-versus.sql"),
        &[
            text(&params),
            text(league),
            text(stage),
            Bind::Boolean(meetings),
            Bind::BigInt(offset),
            text(&excluded),
        ],
    )?;
    let mut data = result
        .into_iter()
        .next()
        .ok_or("The comparison could not be read.")?["stats"]
        .clone();
    data["entities"] = json!(entities);
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finals_game(index: u8, recorded_number: u8, winner: Option<&str>) -> Value {
        json!({
            "game_id":format!("final-{index}"),
            "game_date":format!("2024-06-{index:02}"),
            "league":"NBA",
            "season_year":"2023-24",
            "season_type":"Playoffs",
            "game_label":"NBA Finals",
            "series_game_number":recorded_number,
            "home_team_id":"1",
            "away_team_id":"2",
            "home_name":"Home",
            "away_name":"Away",
            "winner_team_id":winner,
        })
    }

    #[test]
    fn unplayed_and_missing_finals_games_do_not_produce_a_champion() {
        let mut games = vec![
            finals_game(1, 1, Some("1")),
            finals_game(2, 2, Some("1")),
            finals_game(3, 3, Some("2")),
            finals_game(4, 4, Some("1")),
            finals_game(5, 5, None),
        ];
        let result = assemble(games.clone());
        let series = &result[&("NBA".into(), "2023-24".into())].series[0];
        assert_eq!(series.missing_results, 1);
        assert!(!title_score_complete(series, "NBA", "2023-24"));

        games[4] = finals_game(5, 6, Some("1"));
        let result = assemble(games);
        let series = &result[&("NBA".into(), "2023-24".into())].series[0];
        assert!(series.sequence_gaps);
        assert!(!title_score_complete(series, "NBA", "2023-24"));
    }

    #[test]
    fn valid_results_are_not_dropped_when_provider_game_numbers_are_out_of_order() {
        let result = assemble(vec![
            finals_game(1, 4, Some("1")),
            finals_game(2, 1, Some("1")),
            finals_game(3, 3, Some("2")),
            finals_game(4, 2, Some("1")),
            finals_game(5, 5, Some("1")),
        ]);
        let series = &result[&("NBA".into(), "2023-24".into())].series[0];
        assert!(!series.sequence_gaps);
        assert!(title_score_complete(series, "NBA", "2023-24"));
        assert_eq!(series.winner_team_id.as_deref(), Some("1"));
        assert_eq!(field(&series.games[0], "game_id"), "final-1");
    }

    #[test]
    fn the_same_pair_can_play_in_a_round_robin_and_a_division_final() {
        let mut opening = finals_game(1, 1, Some("2"));
        opening["season_year"] = json!("1953-54");
        opening["game_label"] = json!("West -");
        let mut division = opening.clone();
        division["game_id"] = json!("division-final");
        division["game_date"] = json!("1954-03-24");
        division["game_label"] = json!("West - Conf. Finals");
        division["series_game_number"] = json!(2);
        let result = assemble(vec![opening, division]);
        let series = &result[&("NBA".into(), "1953-54".into())].series;
        assert_eq!(series[0].round, "West · Round robin");
        assert!(series[0].winner_team_id.is_none());
        assert_eq!(series[1].round, "West · Division finals");
        assert!(!series[1].sequence_gaps);
    }
}
