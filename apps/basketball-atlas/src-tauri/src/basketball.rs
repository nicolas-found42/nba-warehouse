use duckdb::{Connection, types::Value as Bind};
use serde_json::{Value, json};

use crate::db::{AtlasResult, Records, query, text};

pub(crate) mod schedule_density;

const GAME_NAMES: &str = "
SELECT g.*, r.home_score, r.away_score, r.winner_team_id,
       coalesce(hv.season_team_name, ha.team_name, h.display_name) AS home_name,
       coalesce(av.season_team_name, aa.team_name, a.display_name) AS away_name,
       coalesce(hv.season_abbreviation, ha.source_key, h.abbreviation) AS home_abbr,
       coalesce(av.season_abbreviation, aa.source_key, a.abbreviation) AS away_abbr,
       CASE WHEN hv.season_team_name IS NOT NULL THEN 'season version'
            WHEN ha.team_name IS NOT NULL THEN 'season alias' ELSE 'directory name' END AS home_label_source,
       CASE WHEN av.season_team_name IS NOT NULL THEN 'season version'
            WHEN aa.team_name IS NOT NULL THEN 'season alias' ELSE 'directory name' END AS away_label_source
FROM chosen g
LEFT JOIN core.game_result_all_leagues r USING (game_id)
LEFT JOIN core.dim_team h ON h.team_id = g.home_team_id
LEFT JOIN core.dim_team a ON a.team_id = g.away_team_id
LEFT JOIN core.game_team_labels hv ON hv.game_id = g.game_id AND hv.side = 'home'
LEFT JOIN core.game_team_labels av ON av.game_id = g.game_id AND av.side = 'away'
LEFT JOIN LATERAL (
    SELECT min(team_name) team_name, min(source_key) source_key FROM core.team_source_id
    WHERE team_id = g.home_team_id AND league = g.league
      AND source_system = 'basketball_reference' AND season_end_year = g.season_start + 1
    HAVING count(DISTINCT team_name) = 1 AND count(DISTINCT source_key) = 1
) ha ON true
LEFT JOIN LATERAL (
    SELECT min(team_name) team_name, min(source_key) source_key FROM core.team_source_id
    WHERE team_id = g.away_team_id AND league = g.league
      AND source_system = 'basketball_reference' AND season_end_year = g.season_start + 1
    HAVING count(DISTINCT team_name) = 1 AND count(DISTINCT source_key) = 1
) aa ON true
";

pub(crate) fn games(
    db: &Connection,
    selection: &str,
    suffix: &str,
    args: &[Bind],
) -> AtlasResult<Records> {
    query(
        db,
        &format!("WITH chosen AS ({selection}) {GAME_NAMES} {suffix}"),
        args,
    )
}

pub fn home(db: &Connection) -> AtlasResult<Value> {
    let summary = query(
        db,
        "
        SELECT league, count(*) games, min(game_date) first_game, max(game_date) latest_game
        FROM core.game_all_leagues GROUP BY league ORDER BY first_game
    ",
        &[],
    )?;
    let seasons = query(db, "
        SELECT league, season_year, season_start, count(*) games, min(game_date) first_game, max(game_date) latest_game
        FROM core.game_all_leagues GROUP BY ALL ORDER BY season_start DESC, league
    ", &[])?;
    let highlights = games(
        db,
        "SELECT * FROM core.game_all_leagues WHERE game_id IN ('0042500221','0024600001','0826700001')",
        "ORDER BY g.game_date DESC",
        &[],
    )?;
    let schedule = query(db, "
        SELECT f.game_id, f.game_date, cast(f.tipoff_at AS VARCHAR) tipoff_at,
            h.team_id home_team_id, a.team_id away_team_id,
            h.display_name home_name, a.display_name away_name, h.abbreviation home_abbr, a.abbreviation away_abbr
        FROM core.pregame_fixture f
        JOIN core.dim_team h ON h.team_id=f.home_team_id
        JOIN core.dim_team a ON a.team_id=f.away_team_id
        ANTI JOIN core.game_result_all_leagues r USING(game_id)
        WHERE f.game_date >= (SELECT max(game_date) FROM core.dim_game)
        ORDER BY f.game_date, f.tipoff_at, f.game_id LIMIT 8
    ", &[])?;
    Ok(
        json!({ "summary": summary, "seasons": seasons, "highlights": highlights, "schedule": schedule }),
    )
}

pub fn season(
    db: &Connection,
    league: &str,
    year: &str,
    month: &str,
    day: &str,
    stage: &str,
    offset: u32,
) -> AtlasResult<Value> {
    let valid_league = ["NBA", "BAA", "ABA", ""].contains(&league);
    if !valid_league || year.len() != 7 || !year.bytes().all(|c| c.is_ascii_digit() || c == b'-') {
        return Err("Select a league and season from the archive.".into());
    }
    let args = [
        text(year),
        text(league),
        text(month),
        text(stage),
        text(day),
        Bind::Int(i32::try_from(offset)?),
    ];
    let filters = "WHERE season_year=$1 AND ($2='' OR league=$2)
        AND ($3='' OR strftime(game_date, '%Y-%m')=$3)
        AND ($4='' OR season_type=$4) AND ($5='' OR game_date=try_cast($5 as DATE))";
    let selection = format!(
        "SELECT * FROM core.game_all_leagues {filters}
        ORDER BY game_date DESC, game_id DESC LIMIT 51 OFFSET $6"
    );
    let mut fixtures = games(
        db,
        &selection,
        "ORDER BY g.game_date DESC, g.game_id DESC",
        &args,
    )?;
    let next = fixtures.len() > 50;
    fixtures.truncate(50);
    let months = query(
        db,
        "
        SELECT strftime(game_date, '%Y-%m') AS month, count(*) games
        FROM core.game_all_leagues
        WHERE season_year=$1 AND ($2='' OR league=$2) GROUP BY 1 ORDER BY 1
    ",
        &args[..2],
    )?;
    let calendar = if month.is_empty() {
        Vec::new()
    } else {
        query(
            db,
            "
            SELECT game_date, count(*) games FROM core.game_all_leagues
            WHERE season_year=$1 AND ($2='' OR league=$2)
                AND strftime(game_date,'%Y-%m')=$3 AND ($4='' OR season_type=$4)
            GROUP BY game_date ORDER BY game_date
        ",
            &args[..4],
        )?
    };
    let stages = query(
        db,
        "
        SELECT season_type, count(*) games FROM core.game_all_leagues
        WHERE season_year=$1 AND ($2='' OR league=$2) GROUP BY 1 ORDER BY 1
    ",
        &args[..2],
    )?;
    let standings = query(
        db,
        "
        SELECT s.*, coalesce(alias.team_name, t.display_name) team_name, t.abbreviation,
               f.snapshot_kind, f.as_of_date
        FROM core.regular_standings_all_leagues s
        JOIN core.dim_team t USING(team_id)
        LEFT JOIN core.fact_regular_standings f ON s.league <> 'ABA'
            AND f.team_id=s.team_id AND f.season_year=s.season_year
        LEFT JOIN LATERAL (
            SELECT min(team_name) team_name FROM core.team_source_id
            WHERE league=s.league AND team_id=s.team_id AND source_system='basketball_reference'
              AND season_end_year=try_cast(left(s.season_year,4) AS INTEGER)+1
            HAVING count(DISTINCT team_name)=1
        ) alias ON true
        WHERE s.season_year=$1 AND ($2='' OR s.league=$2)
        ORDER BY s.league, s.wins / nullif(s.games,0) DESC NULLS LAST, s.team_id
    ",
        &args[..2],
    )?;
    Ok(
        json!({"fixtures":fixtures,"more":next,"months":months,"calendar":calendar,"stages":stages,"standings":standings}),
    )
}

pub fn search(db: &Connection, needle: &str) -> AtlasResult<Value> {
    let needle = needle.trim().chars().take(100).collect::<String>();
    if needle.is_empty() {
        return Ok(json!({"people":[],"teams":[],"games":[],"venues":[],"officials":[]}));
    }
    let param = [text(&needle)];
    let people = query(db, "
        SELECT DISTINCT d.* FROM core.dim_person d
        WHERE contains(lower(strip_accents(d.display_name)), lower(strip_accents($1)))
          OR try_cast($1 AS BIGINT)=d.person_id
          OR EXISTS (SELECT 1 FROM core.person_source_id s WHERE s.person_id=d.person_id AND s.source_key=$1)
        ORDER BY starts_with(lower(display_name),lower($1)) DESC, to_year DESC NULLS LAST, display_name, person_id LIMIT 14
    ", &param)?;
    let teams = query(db, "
        SELECT * FROM core.dim_team t
        WHERE contains(lower(t.display_name), lower($1)) OR lower(t.abbreviation)=lower($1)
          OR EXISTS (SELECT 1 FROM core.dim_team_version v WHERE v.team_id=t.team_id AND contains(lower(v.full_name),lower($1)))
          OR EXISTS (SELECT 1 FROM core.team_source_id a WHERE a.team_id=t.team_id AND contains(lower(a.team_name),lower($1)))
        ORDER BY starts_with(lower(t.display_name),lower($1)) DESC, t.display_name, t.team_id LIMIT 10
    ", &param)?;
    let date_or_id = query(
        db,
        "
        SELECT game_id FROM core.game_all_leagues
        WHERE game_id=$1 OR game_date=try_cast($1 AS DATE)
        ORDER BY game_date DESC, game_id DESC LIMIT 14
    ",
        &param,
    )?;
    let selection = if date_or_id.is_empty() {
        "SELECT g.* FROM core.game_all_leagues g
        WHERE lower($1) <> '' AND (
          EXISTS(SELECT 1 FROM core.dim_team t WHERE t.team_id IN (g.home_team_id,g.away_team_id)
            AND (contains(lower(t.display_name),lower($1)) OR lower(t.abbreviation)=lower($1)))
          OR EXISTS(SELECT 1 FROM core.team_source_id t WHERE t.team_id IN (g.home_team_id,g.away_team_id)
            AND t.league=g.league AND t.season_end_year=g.season_start+1 AND contains(lower(t.team_name),lower($1))))
        ORDER BY game_date DESC, game_id DESC LIMIT 12"
    } else {
        "SELECT * FROM core.game_all_leagues WHERE game_id=$1 OR game_date=try_cast($1 AS DATE)
        ORDER BY game_date DESC, game_id DESC LIMIT 14"
    };
    let fixtures = games(
        db,
        selection,
        "ORDER BY g.game_date DESC, g.game_id DESC",
        &param,
    )?;
    let upcoming = query(db, "
        SELECT f.game_id, f.game_date, cast(f.tipoff_at AS VARCHAR) tipoff_at,
               h.display_name home_name, a.display_name away_name
        FROM core.pregame_fixture f
        JOIN core.dim_team h ON h.team_id=f.home_team_id JOIN core.dim_team a ON a.team_id=f.away_team_id
        ANTI JOIN core.game_result_all_leagues r USING(game_id)
        WHERE f.game_id=$1 OR f.game_date=try_cast($1 AS DATE)
        ORDER BY f.game_date, f.tipoff_at, f.game_id LIMIT 14
    ", &param)?;
    let venues = query(
        db,
        "
        SELECT * FROM core.dim_arena WHERE contains(lower(arena_name),lower($1))
            OR contains(lower(city),lower($1)) ORDER BY arena_name, arena_id LIMIT 8
    ",
        &param,
    )?;
    let officials = query(db, "
        SELECT * FROM core.dim_official WHERE contains(lower(concat_ws(' ',first_name,last_name)),lower($1))
        ORDER BY last_name, first_name, official_id LIMIT 8
    ", &param)?;
    Ok(
        json!({"people":people,"teams":teams,"games":fixtures,"upcoming":upcoming,"venues":venues,"officials":officials}),
    )
}

pub fn game(db: &Connection, id: &str) -> AtlasResult<Value> {
    let key = [text(id)];
    let fixtures = games(
        db,
        "SELECT * FROM core.game_all_leagues WHERE game_id=$1",
        "",
        &key,
    )?;
    let Some(header) = fixtures.first() else {
        return Err(
            "This game has no published result. Open Before Tip to see its fixture evidence."
                .into(),
        );
    };
    let aba = header["league"] == "ABA";
    let box_source = if aba {
        "aba_player_game_stats"
    } else {
        "fact_player_game_stats"
    };
    let team_source = if aba {
        "aba_team_game_stats"
    } else {
        "fact_team_game_stats"
    };
    let points = if aba { "pts" } else { "points" };
    let box_aliases = if aba {
        ""
    } else {
        ", b.points AS pts, b.assists AS ast, b.steals AS stl, b.blocks AS blk, b.turnovers AS tov"
    };
    let players = query(
        db,
        &format!(
            "SELECT b.*, p.display_name{box_aliases} FROM core.{box_source} b
        LEFT JOIN core.dim_person p USING(person_id) WHERE b.game_id=$1
        ORDER BY b.team_id, b.{points} DESC NULLS LAST, b.person_id"
        ),
        &key,
    )?;
    let teams = query(
        db,
        &format!("SELECT * FROM core.{team_source} WHERE game_id=$1 ORDER BY team_id"),
        &key,
    )?;
    let periods = query(
        db,
        "SELECT * FROM core.fact_game_period_score WHERE game_id=$1 ORDER BY period_number,team_id",
        &key,
    )?;
    let format = query(
        db,
        "SELECT * FROM core.event_period_format WHERE game_id=$1",
        &key,
    )?;
    let overtime = query(
        db,
        "SELECT * FROM core.game_overtime WHERE game_id=$1",
        &key,
    )?;
    let edition = query(db, "
        SELECT b.*, e.competition, e.competition_format, e.evidence_url
        FROM core.bridge_event_fixture b JOIN core.dim_event_edition e USING(edition_key) WHERE b.game_id=$1
    ", &key)?;
    let events = query(db, "
        SELECT e.*, p.display_name FROM core.fact_play_event e LEFT JOIN core.dim_person p USING(person_id)
        LEFT JOIN core.event_period_format f ON f.game_id=e.game_id
        WHERE e.game_id=$1
        ORDER BY e.period, CASE WHEN f.regulation_mode='target_score'
          OR (f.overtime_mode='target_score' AND e.period>f.regulation_periods)
          THEN NULL ELSE e.seconds_remaining END DESC NULLS LAST, e.action_number
    ", &key)?;
    let attempts = query(db, "
        SELECT s.*, l.action_number AS linked_action, l.match_method, p.display_name
        FROM core.field_goal_attempt s
        LEFT JOIN core.shot_event_link l ON s.attempt_source='nba_shot_chart' AND l.game_id=s.game_id AND l.shot_key=s.attempt_key
        LEFT JOIN core.dim_person p ON p.person_id=s.person_id
        WHERE s.game_id=$1 ORDER BY s.period,s.seconds_remaining DESC NULLS LAST,s.attempt_key
    ", &key)?;
    // Native Stats bridges have partner evidence for the game and action pair.
    // Other event rows can use ESPN sequence numbers, including on NBA fixtures.
    let video_actions = if header["league"] == "NBA" {
        query(db, "
            SELECT DISTINCT l.action_number
            FROM core.shot_event_link l JOIN audit.event_coverage c USING (game_id)
            JOIN core.dim_game g USING (game_id)
            WHERE l.game_id=$1 AND g.season_start>=2012
              AND l.match_method IN ('nba_stats_game_event_id', 'clock_person_value_outcome_exact_coords')
              AND (l.match_method='nba_stats_game_event_id' OR NOT EXISTS (
                  SELECT 1 FROM audit.gap_attempt a WHERE a.game_id=l.game_id
                    AND a.domain='play_by_play' AND a.outcome='admitted' AND lower(a.source) LIKE '%espn%'
              ))
        ", &key)?
        .into_iter()
        .filter_map(|row| row["action_number"].as_i64())
        .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let lineups = query(db, "
        SELECT s.*, p.display_name FROM core.fact_starting_lineup s JOIN core.dim_person p USING(person_id)
        WHERE s.game_id=$1 ORDER BY team_id, starting_position NULLS LAST, person_id
    ", &key)?;
    let stints = query(db, "
        SELECT s.*, p.display_name FROM core.fact_rotation_stint s JOIN core.dim_person p USING(person_id)
        WHERE s.game_id=$1 ORDER BY team_id,display_name,in_time_real
    ", &key)?;
    let officials = query(
        db,
        "
        SELECT c.*, concat_ws(' ', o.first_name, o.last_name) display_name
        FROM core.fact_game_official c JOIN core.dim_official o USING(official_id)
        WHERE c.game_id=$1 ORDER BY o.last_name,o.first_name,official_id
    ",
        &key,
    )?;
    let inactive = query(db, "
        SELECT i.*, p.display_name FROM core.fact_inactive_player i LEFT JOIN core.dim_person p USING(person_id)
        WHERE i.game_id=$1 ORDER BY team_id,display_name,person_id
    ", &key)?;
    let coverage = query(
        db,
        "SELECT * FROM audit.game_coverage WHERE game_id=$1 ORDER BY domain",
        &key,
    )?;
    let native = if aba {
        query(db, "SELECT * FROM core.aba_game WHERE game_id=$1", &key)?
    } else {
        query(db, "SELECT * FROM core.fact_game WHERE game_id=$1", &key)?
    };
    Ok(
        json!({"header":header,"native":native,"teams":teams,"players":players,
        "periods":periods,"format":format.first(),"overtime":overtime.first(),"edition":edition.first(),
        "events":events,"attempts":attempts,"lineups":lineups,"stints":stints,"video_actions":video_actions,
        "officials":officials,"inactive":inactive,"coverage":coverage}),
    )
}

pub fn recap_report(db: &Connection, id: &str) -> AtlasResult<Value> {
    Ok(json!(query(
        db,
        "
        SELECT * FROM core.injury_report_final_pregame WHERE game_id=$1
        ORDER BY team_id, player_name NULLS FIRST, row_number NULLS LAST
    ",
        &[text(id)]
    )?))
}

pub fn replay(db: &Connection, id: &str, cutoff: &str) -> AtlasResult<Value> {
    let parsed = chrono::DateTime::parse_from_rfc3339(cutoff)
        .map_err(|_| "Choose a cutoff with an explicit timezone offset.")?;
    let args = [text(id), text(&parsed.to_rfc3339())];
    let fixtures = query(
        db,
        "
        SELECT f.game_id, f.game_date, cast(f.tipoff_at AS VARCHAR) published_tip,
               f.fixture_source, cast(f.fixture_observed_at AS VARCHAR) fixture_observed_at,
               h.display_name home_name, a.display_name away_name, f.home_team_id, f.away_team_id
        FROM core.pregame_fixture_at($1, cast($2 as TIMESTAMPTZ)) f
        JOIN core.dim_team h ON h.team_id=f.home_team_id
        JOIN core.dim_team a ON a.team_id=f.away_team_id
    ",
        &args,
    )?;
    let roster = query(db, "
        SELECT * FROM core.roster_at($1, cast($2 as TIMESTAMPTZ)) ORDER BY team_id,player_name,person_id
    ", &args)?;
    let injuries = query(
        db,
        "
        SELECT * EXCLUDE (tipoff_at) FROM core.injury_report_at($1, cast($2 as TIMESTAMPTZ))
        ORDER BY team_id,player_name NULLS FIRST,row_number NULLS LAST
    ",
        &args,
    )?;
    Ok(
        json!({"fixture": fixtures.first(), "roster": roster, "injuries": injuries, "cutoff": parsed.to_rfc3339()}),
    )
}

pub fn freshness(db: &Connection) -> AtlasResult<Value> {
    let values = query(db, "
        SELECT (SELECT max(game_date) FROM core.dim_game) completed_through,
            (SELECT max(fixture_observed_at)::VARCHAR FROM core.nba_schedule_fixture) schedule_observed_at,
            (SELECT max(report_time)::VARCHAR FROM core.injury_report_snapshot) injury_report_time,
            (SELECT max(g.game_date) FROM audit.game_coverage c JOIN core.dim_game g USING(game_id)) ledger_through,
            (SELECT count(*) FROM core.dim_game ANTI JOIN audit.game_coverage USING(game_id)) finals_without_ledger
    ", &[])?;
    Ok(json!(values.first()))
}
