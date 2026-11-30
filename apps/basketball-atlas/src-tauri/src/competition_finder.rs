use std::{io::ErrorKind, path::Path};

use chrono::NaiveDate;
use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, open_read_only, query, text};

mod sequence;

const PAGE_SIZE: u32 = 50;
const COUNTS: &[&str] = &[
    "pts",
    "reb",
    "ast",
    "stl",
    "blk",
    "tov",
    "pf",
    "fgm",
    "fga",
    "fg3m",
    "fg3a",
    "ftm",
    "fta",
    "oreb",
    "dreb",
    "minutes",
    "plus_minus",
    "opponent_pts",
    "margin",
];
const PERCENTAGES: &[(&str, &str, &str)] = &[
    ("fg_pct", "fgm", "fga"),
    ("three_pct", "fg3m", "fg3a"),
    ("ft_pct", "ftm", "fta"),
];

#[derive(Default, Deserialize)]
#[serde(default)]
struct Search {
    league: String,
    mode: String,
    name: String,
    compare: Vec<String>,
    head_to_head: bool,
    separate_seasons: bool,
    show_games: bool,
    team: String,
    opponent: String,
    entity_id: String,
    career_id: String,
    organization_id: String,
    group_by: String,
    season_from: Option<u16>,
    season_to: Option<u16>,
    date_from: String,
    date_to: String,
    stage: String,
    conference: String,
    opponent_conference: String,
    round: String,
    region: String,
    seed_min: Option<u8>,
    seed_max: Option<u8>,
    opponent_seed_min: Option<u8>,
    opponent_seed_max: Option<u8>,
    ap: String,
    ap_min: Option<u8>,
    ap_max: Option<u8>,
    opponent_ap: String,
    opponent_ap_min: Option<u8>,
    opponent_ap_max: Option<u8>,
    tournament_finish: String,
    opponent_tournament_finish: String,
    venue: String,
    overtime: String,
    side: String,
    result: String,
    basis: String,
    minimum_games: Option<u32>,
    length: Option<u16>,
    cross_season: bool,
    anchor: String,
    division_one_opponents: bool,
    thresholds: Vec<Threshold>,
    sort: String,
    ascending: bool,
    offset: u32,
    revision: String,
    game_id: String,
}

#[derive(Deserialize)]
struct Threshold {
    stat: String,
    min: Option<f64>,
    max: Option<f64>,
}

pub fn run(path: &Path, spill: &Path, input: Value) -> AtlasResult<Value> {
    let selection: Search = serde_json::from_value(input)?;
    if selection.mode != "coverage"
        && !matches!(selection.league.as_str(), "WNBA" | "NCAAM" | "NCAAW")
    {
        return Err("Select WNBA, men's Division I, or women's Division I.".into());
    }
    match path.metadata() {
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Ok(json!({"installed":false,"seasons":[]}));
        }
        Err(error) => return Err(error.into()),
    }
    let db = open_read_only(path, spill)?;
    let metadata = query(
        &db,
        "SELECT schema_version, built_at::VARCHAR AS revision FROM competition_metadata",
        &[],
    )?;
    let Some(metadata) = metadata.first().filter(|row| row["schema_version"] == 4) else {
        return Err(
            "This competition data file needs to be rebuilt with the current importer.".into(),
        );
    };
    let revision = metadata["revision"]
        .as_str()
        .ok_or("Competition data is missing its build time.")?;
    if !selection.revision.is_empty() && selection.revision != revision {
        return Err("Competition data changed. Run the search again before exporting.".into());
    }
    match selection.mode.as_str() {
        "coverage" => Ok(json!({
            "installed":true, "revision":revision,
            "seasons":query(&db, "SELECT league, season, min(game_date) AS first_game, max(game_date) AS last_game,
                count(*) AS games, count(*) FILTER (WHERE home_division_one AND away_division_one) AS both_division_one,
                count(*) FILTER (WHERE home_ap_rank IS NOT NULL OR away_ap_rank IS NOT NULL) AS ap_games
                FROM competition_game LEFT JOIN competition_game_ap USING (league, game_id)
                GROUP BY league, season ORDER BY league, season", &[])?,
        })),
        "box" => box_score(&db, &selection, revision),
        "player_games"
        | "team_games"
        | "player_seasons"
        | "team_seasons"
        | "player_counts"
        | "team_counts"
        | "team_player_counts"
        | "player_versus"
        | "team_versus"
        | "player_careers"
        | "team_careers"
        | "player_career_counts"
        | "team_career_counts"
        | "player_streaks"
        | "team_streaks"
        | "player_spans"
        | "team_spans" => search(&db, &selection, revision),
        _ => Err("Select a competition Game or Season Finder.".into()),
    }
}

fn box_score(db: &Connection, selection: &Search, revision: &str) -> AtlasResult<Value> {
    let parameters = [text(&selection.league), text(&selection.game_id)];
    let games = query(
        db,
        "SELECT * FROM competition_game LEFT JOIN competition_game_ap USING (league, game_id)
         WHERE league = ? AND game_id = ?",
        &parameters,
    )?;
    let game = games
        .first()
        .ok_or("The competition data file has no matching game.")?;
    let rows = query(db, &format!(
        "SELECT side, scope, display_name, entity_id, {} FROM competition_box
         WHERE league = ? AND game_id = ? ORDER BY side, scope DESC, pts DESC NULLS LAST, display_name, entity_id",
        COUNTS[..COUNTS.len() - 2].join(", ")), &parameters)?;
    Ok(json!({
        "installed":true, "revision":revision, "game":game, "rows":rows,
        "sources":query(db, "SELECT kind, url FROM competition_source
            WHERE league = ? AND season = ? ORDER BY kind", &[text(&selection.league), Bind::BigInt(game["season"].as_i64().ok_or("Invalid season.")?)])?,
    }))
}

fn filter_name(
    filters: &mut Vec<&'static str>,
    values: &mut Vec<Bind>,
    column: &'static str,
    name: &str,
) -> AtlasResult<()> {
    let name = name.trim();
    if name.chars().count() > 120 {
        return Err("Name filters must be 120 characters or fewer.".into());
    }
    if !name.is_empty() {
        filters.push(column);
        values.push(text(name));
    }
    Ok(())
}

fn search(db: &Connection, selection: &Search, revision: &str) -> AtlasResult<Value> {
    let versus = selection.mode.ends_with("_versus");
    let streak = selection.mode.ends_with("_streaks");
    let span = selection.mode.ends_with("_spans");
    let sequence_report = streak || span;
    if sequence_report && selection.league != "WNBA" {
        return Err("Streaks and spans require the WNBA's linked game sequences.".into());
    }
    let careers = selection.mode.ends_with("_careers");
    let career_counts = selection.mode.ends_with("_career_counts");
    let group_by = selection.group_by.as_str();
    if !matches!(
        (selection.mode.as_str(), group_by),
        (_, "")
            | ("player_seasons", "player" | "season" | "team_season")
            | ("player_careers", "team")
            | (
                "player_counts",
                "season" | "team_season" | "team_season_appearances"
            )
            | ("team_counts", "season")
    ) {
        return Err("Choose a grouping supported by this report.".into());
    }
    let career_linked =
        careers || career_counts || group_by == "player" || !selection.career_id.is_empty();
    let seasons =
        selection.mode.ends_with("_seasons") || versus && !selection.show_games || careers;
    let combined =
        versus && !selection.separate_seasons && !selection.show_games || careers || career_counts;
    let counts_report = selection.mode.ends_with("_counts");
    let team_player_counts = selection.mode == "team_player_counts";
    let player = selection.mode.starts_with("player_") || team_player_counts;
    let rates = seasons && selection.basis == "per_game";
    if !matches!(selection.basis.as_str(), "" | "total" | "per_game") {
        return Err("Choose season totals or per-game averages.".into());
    }
    if selection
        .season_from
        .zip(selection.season_to)
        .is_some_and(|(start, end)| start > end)
    {
        return Err("The first season must be on or before the last season.".into());
    }
    if !selection.date_from.is_empty()
        && !selection.date_to.is_empty()
        && selection.date_from > selection.date_to
    {
        return Err("The first date must be on or before the last date.".into());
    }
    if selection.thresholds.len() > 12 || selection.offset > 5_000_000 {
        return Err("Narrow your filters and try again.".into());
    }
    let mut game_filters = vec!["league = ?"];
    let mut game_args = vec![text(&selection.league)];
    for (year, expression) in [
        (selection.season_from, "season >= ?"),
        (selection.season_to, "season <= ?"),
    ] {
        if let Some(year) = year {
            game_filters.push(expression);
            game_args.push(Bind::Int(i32::from(year)));
        }
    }
    for (date, expression) in [
        (&selection.date_from, "game_date >= ?::DATE"),
        (&selection.date_to, "game_date <= ?::DATE"),
    ] {
        if !date.is_empty() {
            NaiveDate::parse_from_str(date, "%Y-%m-%d")?;
            game_filters.push(expression);
            game_args.push(text(date));
        }
    }
    if !selection.stage.is_empty() {
        game_filters.push("stage = ?");
        game_args.push(text(&selection.stage));
    }
    if !selection.round.is_empty() {
        game_filters.push("tournament_round = ?");
        game_args.push(text(match selection.round.as_str() {
            "1st Round" => "Round of 64",
            "2nd Round" => "Round of 32",
            label => label,
        }));
    }
    filter_name(
        &mut game_filters,
        &mut game_args,
        "contains(lower(tournament_region), lower(?))",
        &selection.region,
    )?;
    match selection.venue.as_str() {
        "" => (),
        "neutral" => game_filters.push("neutral_site"),
        "nonneutral" => game_filters.push("NOT neutral_site"),
        _ => return Err("Select neutral site, non-neutral site or any venue.".into()),
    }
    match selection.overtime.as_str() {
        "" => (),
        "regulation" => game_filters.push("overtime_periods = 0"),
        "overtime" => game_filters.push("overtime_periods > 0"),
        _ => return Err("Select regulation, overtime or any game length.".into()),
    }
    if selection.division_one_opponents {
        game_filters.push("home_division_one AND away_division_one");
    }
    let mut side_filters = vec!["in_scope"];
    let mut side_args = Vec::new();
    let mut ap_filters = Vec::new();
    for (prefix, state, low, high) in [
        (
            "ap_rank",
            selection.ap.as_str(),
            selection.ap_min,
            selection.ap_max,
        ),
        (
            "opponent_ap_rank",
            selection.opponent_ap.as_str(),
            selection.opponent_ap_min,
            selection.opponent_ap_max,
        ),
    ] {
        if [low, high]
            .into_iter()
            .flatten()
            .any(|rank| !(1..=25).contains(&rank))
            || low.zip(high).is_some_and(|(a, b)| a > b)
            || state == "unranked" && (low.is_some() || high.is_some())
        {
            return Err("Choose AP ranks from 1 to 25 or select Unranked.".into());
        }
        match state {
            "" => (),
            "ranked" => ap_filters.push(format!("{prefix} > 0")),
            "unranked" => ap_filters.push(format!("{prefix} = 0")),
            _ => return Err("Choose ranked, unranked, or any AP rank.".into()),
        }
        if low.is_some() || high.is_some() {
            ap_filters.push(format!(
                "{prefix} BETWEEN {} AND {}",
                low.unwrap_or(1),
                high.unwrap_or(25)
            ));
        }
    }
    for (prefix, filter) in [
        ("", selection.tournament_finish.as_str()),
        ("opponent_", selection.opponent_tournament_finish.as_str()),
    ] {
        match filter {
            "" => (),
            "made" => ap_filters.push(format!("{prefix}made_tournament")),
            "missed" => ap_filters.push(format!("NOT {prefix}made_tournament")),
            "champion" => ap_filters.push(format!("{prefix}tournament_champion")),
            "lost_title" => ap_filters.push(format!("{prefix}lost_title_game")),
            "round32" | "sweet16" | "elite8" | "finalfour" | "title" => {
                let round = match filter {
                    "round32" => 3,
                    "sweet16" => 4,
                    "elite8" => 5,
                    "finalfour" => 6,
                    _ => 7,
                };
                ap_filters.push(format!("{prefix}tournament_finish_round >= {round}"));
            }
            _ => return Err("Choose a supported NCAA tournament outcome.".into()),
        }
    }
    for (minimum, maximum) in [
        (selection.seed_min, selection.seed_max),
        (selection.opponent_seed_min, selection.opponent_seed_max),
    ] {
        if [minimum, maximum]
            .into_iter()
            .flatten()
            .any(|value| !(1..=16).contains(&value))
            || minimum.zip(maximum).is_some_and(|(low, high)| low > high)
        {
            return Err("Enter ordered NCAA tournament seeds from 1 to 16.".into());
        }
    }
    for (value, expression) in [
        (selection.seed_min, "seed >= ?"),
        (selection.seed_max, "seed <= ?"),
        (selection.opponent_seed_min, "opponent_seed >= ?"),
        (selection.opponent_seed_max, "opponent_seed <= ?"),
    ] {
        if let Some(value) = value {
            side_filters.push(expression);
            side_args.push(Bind::Int(i32::from(value)));
        }
    }
    if !selection.side.is_empty() {
        if !matches!(selection.side.as_str(), "home" | "away") {
            return Err("Select home, away, or any designated side.".into());
        }
        side_filters.push("side = ?");
        side_args.push(text(&selection.side));
    }
    let outcome = match selection.result.as_str() {
        "" => "true",
        "win" => "won",
        "loss" => "NOT won",
        _ => return Err("Select win, loss or all results.".into()),
    };
    if !sequence_report {
        side_filters.push(outcome);
    }
    filter_name(
        &mut side_filters,
        &mut side_args,
        "contains(lower(team_name), lower(?))",
        &selection.team,
    )?;
    filter_name(
        &mut side_filters,
        &mut side_args,
        "contains(lower(opponent_name), lower(?))",
        &selection.opponent,
    )?;
    filter_name(
        &mut side_filters,
        &mut side_args,
        "contains(lower(conference), lower(?))",
        &selection.conference,
    )?;
    filter_name(
        &mut side_filters,
        &mut side_args,
        "contains(lower(opponent_conference), lower(?))",
        &selection.opponent_conference,
    )?;
    if !selection.organization_id.is_empty() {
        side_filters.push("org_id = ?");
        side_args.push(text(&selection.organization_id));
    }
    let mut box_filters = vec![if player {
        "b.scope = 'player'"
    } else {
        "b.scope = 'team'"
    }];
    let mut box_args = Vec::new();
    let mut comparison_predicate = "true".to_owned();
    let stable_person = career_linked && player && selection.league != "WNBA";
    let career_sql = if stable_person {
        "identity.career_id"
    } else if player {
        "b.entity_id"
    } else {
        "s.org_id"
    };
    if versus {
        let comparison_scope = if player { "player" } else { "team" };
        let ids = comparison_ids(db, selection, comparison_scope)?;
        let placeholders = vec!["?"; ids.len()].join(", ");
        comparison_predicate = format!("b.entity_id IN ({placeholders})");
        box_args.extend(ids.iter().cloned());
        let opponents = format!(
            "EXISTS (
            SELECT 1 FROM competition_box o WHERE o.league = b.league
                AND o.season = b.season AND o.game_id = b.game_id
                AND o.side <> b.side AND o.scope = b.scope
                AND o.entity_id IN ({placeholders})
        )"
        );
        if selection.head_to_head {
            box_args.extend(ids);
            comparison_predicate.push_str(" AND ");
            comparison_predicate.push_str(&opponents);
        }
    } else if !selection.career_id.is_empty() {
        comparison_predicate = format!("{career_sql} = ?");
        box_args.push(text(&selection.career_id));
    } else if !selection.entity_id.is_empty() {
        box_filters.push("b.entity_id = ?");
        box_args.push(text(&selection.entity_id));
    } else {
        filter_name(
            &mut box_filters,
            &mut box_args,
            "contains(lower(b.display_name), lower(?))",
            &selection.name,
        )?;
    }
    let scope = format!(
        "WITH fixtures AS (
            SELECT * FROM competition_game LEFT JOIN competition_game_ap USING (league, game_id) WHERE {}
         ),
         sides AS (
            SELECT g.league, g.season, g.game_id, g.game_date, g.stage, t.side, g.score_source,
                g.neutral_site, g.overtime_periods, g.tournament, g.tournament_round, g.tournament_region, g.ap_poll_date,
                CASE t.side WHEN 'home' THEN g.home_name ELSE g.away_name END AS team_name,
                CASE t.side WHEN 'home' THEN g.away_name ELSE g.home_name END AS opponent_name,
                CASE t.side WHEN 'home' THEN g.home_conference ELSE g.away_conference END AS conference,
                CASE t.side WHEN 'home' THEN g.away_conference ELSE g.home_conference END AS opponent_conference,
                CASE t.side WHEN 'home' THEN g.home_seed ELSE g.away_seed END AS seed,
                CASE t.side WHEN 'home' THEN g.away_seed ELSE g.home_seed END AS opponent_seed,
                CASE t.side WHEN 'home' THEN g.home_ap_rank ELSE g.away_ap_rank END AS ap_rank,
                CASE t.side WHEN 'home' THEN g.away_ap_rank ELSE g.home_ap_rank END AS opponent_ap_rank,
                CASE t.side WHEN 'home' THEN hn.reached_round ELSE an.reached_round END AS tournament_finish_round,
                CASE t.side WHEN 'home' THEN an.reached_round ELSE hn.reached_round END AS opponent_tournament_finish_round,
                CASE t.side WHEN 'home' THEN hn.champion ELSE an.champion END AS tournament_champion,
                CASE t.side WHEN 'home' THEN an.champion ELSE hn.champion END AS opponent_tournament_champion,
                CASE t.side WHEN 'home' THEN hn.lost_title_game ELSE an.lost_title_game END AS lost_title_game,
                CASE t.side WHEN 'home' THEN an.lost_title_game ELSE hn.lost_title_game END AS opponent_lost_title_game,
                CASE
                    WHEN t.side = 'home' AND hn.team_id IS NOT NULL OR t.side = 'away' AND an.team_id IS NOT NULL THEN true
                    WHEN field.teams IS NOT NULL AND (t.side = 'home' AND g.home_division_one AND g.home_id IS NOT NULL
                         OR t.side = 'away' AND g.away_division_one AND g.away_id IS NOT NULL) THEN false
                END AS made_tournament,
                CASE
                    WHEN t.side = 'home' AND an.team_id IS NOT NULL OR t.side = 'away' AND hn.team_id IS NOT NULL THEN true
                    WHEN field.teams IS NOT NULL AND (t.side = 'home' AND g.away_division_one AND g.away_id IS NOT NULL
                         OR t.side = 'away' AND g.home_division_one AND g.home_id IS NOT NULL) THEN false
                END AS opponent_made_tournament,
                CASE t.side WHEN 'home' THEN g.home_org_id ELSE g.away_org_id END AS org_id,
                CASE t.side WHEN 'home' THEN g.home_id ELSE g.away_id END AS team_id,
                CASE t.side WHEN 'home' THEN g.home_points ELSE g.away_points END AS team_pts,
                CASE t.side WHEN 'home' THEN g.away_points ELSE g.home_points END AS opponent_pts,
                CASE t.side WHEN 'home' THEN g.home_division_one ELSE g.away_division_one END AS in_scope,
                team_pts > opponent_pts AS won
            FROM fixtures g
            LEFT JOIN competition_ncaa_finish hn ON (hn.league, hn.season, hn.team_id) = (g.league, g.season, g.home_id)
            LEFT JOIN competition_ncaa_finish an ON (an.league, an.season, an.team_id) = (g.league, g.season, g.away_id)
            LEFT JOIN competition_ncaa_field field ON (field.league, field.season) = (g.league, g.season)
            CROSS JOIN (VALUES ('home'), ('away')) t(side)
         ), selected AS (SELECT * FROM sides WHERE {} AND {})",
        game_filters.join(" AND "), side_filters.join(" AND "),
        ["true".to_owned()].into_iter().chain(ap_filters).collect::<Vec<_>>().join(" AND "));
    game_args.extend(side_args);
    let mut coverage = query(db, &format!(
        "{scope} SELECT count(DISTINCT s.game_id) AS games,
            count(DISTINCT s.game_id) FILTER (WHERE score_source = 'ESPN schedule') AS espn_games,
            count(DISTINCT b.game_id) AS games_with_boxes,
            count(DISTINCT b.game_id) FILTER (WHERE b.reb IS NOT NULL OR b.ast IS NOT NULL OR b.fga IS NOT NULL) AS games_with_detail,
            count(DISTINCT s.game_id) FILTER (WHERE s.ap_rank IS NOT NULL OR s.opponent_ap_rank IS NOT NULL) AS ap_games,
            count(*) FILTER (WHERE b.game_id IS NOT NULL AND b.entity_id IS NULL) AS unidentified_boxes
         FROM selected s LEFT JOIN competition_box b
         ON (s.league, s.season, s.game_id, s.side) = (b.league, b.season, b.game_id, b.side)
         AND b.scope = '{}'",
         if player { "player" } else { "team" }), &game_args)?.remove(0);
    let counts = COUNTS[..COUNTS.len() - 2].join(", ");
    let career_join = if stable_person {
        "LEFT JOIN competition_player_career identity
        ON (b.league, b.season, s.team_id, b.entity_id) = (identity.league, identity.season, identity.team_id, identity.entity_id)"
    } else {
        ""
    };
    let base = format!(
        "{scope}, boxes AS (
        SELECT s.*, b.entity_id, {career_sql} AS career_id, b.display_name, {counts}, s.team_pts - s.opponent_pts AS margin
        FROM selected s JOIN competition_box b USING (league, season, game_id, side)
        {career_join}
        WHERE {} AND ({comparison_predicate})
    )",
        box_filters.join(" AND ")
    );
    game_args.extend(box_args);
    if career_linked {
        let linkage = query(
            db,
            &format!("{base} SELECT count(*) AS candidate_boxes, count(career_id) AS linked_boxes FROM boxes"),
            &game_args,
        )?.remove(0);
        coverage["career_linkage"] = linkage;
    }
    let totals = if rates { "avg" } else { "sum" };
    let expressions = COUNTS
        .iter()
        .map(|field| {
            format!("CASE WHEN count({field}) = count(*) THEN {totals}({field}) END AS {field}")
        })
        .collect::<Vec<_>>()
        .join(", ");
    let ratios = PERCENTAGES
        .iter()
        .map(|(key, made, attempts)| format!("100.0 * {made} / nullif({attempts}, 0) AS {key}"))
        .collect::<Vec<_>>()
        .join(", ");
    let aggregate_id = if career_linked {
        "career_id"
    } else {
        "entity_id"
    };
    let grouped = if seasons {
        let season = if combined {
            "NULL AS season, min(season) AS first_season, max(season) AS last_season, count(DISTINCT season) AS seasons"
        } else {
            "season"
        };
        let split_by_team = matches!(group_by, "team" | "team_season");
        let team_projection = if split_by_team {
            ", org_id, arg_max(team_name, (game_date, game_id)) AS team_name"
        } else {
            ""
        };
        let school_filter = if split_by_team {
            " AND org_id IS NOT NULL"
        } else {
            ""
        };
        let group = if combined { "" } else { "season, " };
        let team_group = if split_by_team { ", org_id" } else { "" };
        format!(
            "SELECT {season}, {aggregate_id} AS entity_id,
            arg_max(display_name, (game_date, game_id)) AS display_name,
            count(DISTINCT team_name) AS teams, string_agg(DISTINCT team_name, ', ' ORDER BY team_name) AS schools, count(*) AS games,
            count(*) FILTER (WHERE won) AS wins, count(*) FILTER (WHERE NOT won) AS losses,
            {expressions}{team_projection} FROM boxes
            WHERE {aggregate_id} IS NOT NULL{school_filter}
            GROUP BY {group}{aggregate_id}{team_group}"
        )
    } else {
        "SELECT * FROM boxes".to_owned()
    };
    let valid_stat = |field: &str| {
        COUNTS.contains(&field)
            || PERCENTAGES.iter().any(|(key, _, _)| *key == field)
            || (seasons || sequence_report) && matches!(field, "games" | "wins" | "losses")
    };
    let sort = if !group_by.is_empty() {
        "qualifying"
    } else if counts_report || streak && selection.sort.is_empty() {
        "games"
    } else if selection.sort.is_empty() {
        "pts"
    } else {
        selection.sort.as_str()
    };
    if group_by.is_empty()
        && !counts_report
        && !valid_stat(sort)
        && !(sort == "game_date" && !seasons && !sequence_report)
    {
        return Err("Choose a supported sort field.".into());
    }
    let mut filters = vec!["true".to_owned()];
    if let Some(minimum) = selection.minimum_games.filter(|_| seasons) {
        filters.push("games >= ?".to_owned());
        game_args.push(Bind::BigInt(i64::from(minimum)));
    }
    for bound in &selection.thresholds {
        if !valid_stat(&bound.stat) || bound.min.zip(bound.max).is_some_and(|(min, max)| min > max)
        {
            return Err("Choose a stat and a valid minimum or maximum.".into());
        }
        for (operator, value) in [(">=", bound.min), ("<=", bound.max)] {
            if let Some(value) = value {
                filters.push(format!("{} {operator} ?", bound.stat));
                game_args.push(Bind::Double(value));
            }
        }
    }
    let order = if selection.ascending { "ASC" } else { "DESC" };
    let tiebreaker = if sequence_report {
        "last_date DESC, first_date DESC, entity_id, last_game, first_game"
    } else if team_player_counts {
        "game_date DESC, game_id, side"
    } else if group_by == "season" {
        "season DESC"
    } else if seasons || counts_report {
        "season DESC, entity_id"
    } else {
        "game_date DESC, game_id, side, entity_id, display_name, pts DESC, reb DESC, ast DESC, minutes DESC"
    };
    let predicate = filters.join(" AND ");
    let qualified = if sequence_report {
        sequence::sequence_sql(&base, selection, streak, &predicate, outcome)?
    } else if counts_report {
        let minimum = selection.minimum_games.unwrap_or(1).max(1);
        let (columns, group) = if career_counts {
            (
                "NULL AS season, min(season) AS first_season, max(season) AS last_season,
                count(DISTINCT season) AS seasons, career_id AS entity_id,
                arg_max(display_name, (game_date, game_id)) AS display_name",
                "career_id",
            )
        } else if team_player_counts {
            (
                "season, game_date, game_id, side, team_name AS display_name, opponent_name",
                "season, game_date, game_id, side, team_name, opponent_name",
            )
        } else {
            (
                "season, entity_id, arg_max(display_name, (game_date, game_id)) AS display_name",
                "season, entity_id",
            )
        };
        let matches = if team_player_counts {
            "count(DISTINCT entity_id)"
        } else {
            "count(DISTINCT game_id)"
        };
        let projection = match group_by {
            "season" => {
                let observation = if player {
                    "(game_id, side, entity_id)"
                } else {
                    "(game_id, side)"
                };
                format!(
                    "SELECT season, count(DISTINCT {observation}) AS qualifying
                    FROM eligible GROUP BY season"
                )
            }
            "team_season" | "team_season_appearances" => {
                let observation = if group_by == "team_season" {
                    "game_id"
                } else {
                    "(game_id, side, entity_id)"
                };
                format!("SELECT season, org_id AS entity_id, arg_max(team_name, (game_date, game_id)) AS display_name,
                        count(DISTINCT {observation}) AS qualifying
                    FROM eligible WHERE org_id IS NOT NULL GROUP BY season, org_id")
            }
            _ => format!("SELECT {columns}, {matches} AS games FROM eligible GROUP BY {group}"),
        };
        let measure = if group_by.is_empty() {
            "games"
        } else {
            "qualifying"
        };
        format!(
            "{base}, rates AS (SELECT *, {ratios} FROM boxes),
            eligible AS (SELECT * FROM rates WHERE {aggregate_id} IS NOT NULL AND ({predicate})),
            counted AS ({projection}),
            matched AS (SELECT * FROM counted WHERE {measure} >= {minimum})"
        )
    } else {
        let projection = match group_by {
            "player" => {
                "SELECT entity_id, arg_max(display_name, season) AS display_name,
                NULL AS season, min(season) AS first_season, max(season) AS last_season,
                count(DISTINCT season) AS qualifying FROM eligible GROUP BY entity_id"
            }
            "season" => {
                "SELECT season, count(DISTINCT entity_id) AS qualifying
                FROM eligible GROUP BY season"
            }
            "team_season" => {
                "SELECT season, org_id AS entity_id, min(team_name) AS display_name,
                count(DISTINCT entity_id) AS qualifying FROM eligible GROUP BY season, org_id"
            }
            "team" => {
                "SELECT org_id AS entity_id, arg_max(team_name, last_season) AS display_name,
                NULL AS season, min(first_season) AS first_season, max(last_season) AS last_season,
                count(DISTINCT entity_id) AS qualifying FROM eligible GROUP BY org_id"
            }
            _ => "SELECT * FROM eligible",
        };
        format!(
            "{base}, aggregated AS ({grouped}), rates AS (SELECT *, {ratios} FROM aggregated),
            eligible AS (SELECT * FROM rates WHERE {predicate}), matched AS ({projection})"
        )
    };
    let result = query(db, &format!(
        "{qualified}, paged AS (
            SELECT * FROM matched ORDER BY {sort} {order} NULLS LAST, {tiebreaker} LIMIT {PAGE_SIZE} OFFSET {}
         ) SELECT (SELECT count(*) FROM matched) AS matching,
            to_json(list(paged ORDER BY {sort} {order} NULLS LAST, {tiebreaker})) AS stats FROM paged",
        selection.offset), &game_args)?.remove(0);
    let matching = result["matching"].as_u64().unwrap_or(0);
    let rows = result["stats"].as_array().cloned().unwrap_or_default();
    Ok(json!({
        "installed":true, "revision":revision, "rows":rows, "coverage":coverage, "matching":matching,
        "offset":selection.offset, "limit":PAGE_SIZE, "more":u64::from(selection.offset + PAGE_SIZE) < matching,
    }))
}

fn comparison_ids(db: &Connection, selection: &Search, scope: &str) -> AtlasResult<Vec<Bind>> {
    if selection.league != "WNBA"
        || !(2..=6).contains(&selection.compare.len())
        || selection.head_to_head && selection.compare.len() != 2
    {
        return Err("Compare two to six WNBA subjects, or exactly two for head-to-head.".into());
    }
    let mut ids = Vec::new();
    for name in &selection.compare {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 120 {
            return Err("Enter a full recorded name for each comparison subject.".into());
        }
        let matched = query(db, "SELECT DISTINCT entity_id FROM competition_box
            WHERE league = 'WNBA' AND scope = ? AND lower(display_name) = lower(?) AND entity_id IS NOT NULL LIMIT 2",
            &[text(scope), text(name)])?;
        let [one] = matched.as_slice() else {
            return Err(format!("Could not uniquely identify the WNBA {scope} {name}.").into());
        };
        let id = text(
            one["entity_id"]
                .as_str()
                .ok_or("Invalid comparison identity.")?,
        );
        if ids.contains(&id) {
            return Err("Compare different WNBA subjects.".into());
        }
        ids.push(id);
    }
    Ok(ids)
}
