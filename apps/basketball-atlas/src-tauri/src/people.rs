use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    basketball::games,
    db::{AtlasResult, query, text},
};

const TRANSACTIONS: &str = "
SELECT t.*, bp.position, bp.role, bp.label AS party_label,
       (SELECT count(*) FROM core.bridge_transaction_party p WHERE p.transaction_id=t.transaction_id) party_count
FROM core.fact_transaction t
JOIN core.bridge_transaction_party bp USING(transaction_id)
WHERE IDENTITY_FILTER
ORDER BY t.transaction_date DESC, t.transaction_id, bp.position LIMIT 121
";

const PLAYER_APPEARANCES: &str = "
    SELECT p.game_id, p.team_id, g.season_year, g.game_date, g.league_era league,
           p.points, p.assists, p.reb, g.season_type
    FROM core.fact_player_game_stats p JOIN core.dim_game g USING(game_id)
    WHERE p.person_id=try_cast($1 AS BIGINT) AND p.participation_status='played'
    UNION ALL
    SELECT p.game_id, p.team_id, g.season_year, g.game_date, 'ABA', p.pts, p.ast, p.reb, g.season_type
    FROM core.aba_player_game_stats p JOIN core.aba_game g USING(game_id)
    WHERE p.person_id=try_cast($1 AS BIGINT) AND p.participation_status='played'
";

pub fn directory(db: &Connection) -> AtlasResult<Value> {
    let people = query(
        db,
        "
        SELECT person_id, display_name, from_year, to_year FROM core.dim_person
        WHERE person_id IN (76681,1628983,1629029,2544,201939,893,1449,977,76375)
        ORDER BY from_year, display_name
    ",
        &[],
    )?;
    let teams = query(
        db,
        "
        SELECT v.team_id, v.full_name AS team_name, v.abbreviation, v.conference, v.division
        FROM core.dim_team_version v WHERE v.is_current AND v.team_kind='nba_franchise'
        ORDER BY v.conference,v.division,v.full_name
    ",
        &[],
    )?;
    let aba = query(
        db,
        "
        SELECT team_id, min(team_name) team_name, min(season_end_year) - 1 first_year,
               max(season_end_year) last_year
        FROM core.team_source_id WHERE league='ABA' GROUP BY team_id ORDER BY team_name
    ",
        &[],
    )?;
    Ok(json!({"people":people,"teams":teams,"aba":aba}))
}

pub fn person(db: &Connection, id: &str) -> AtlasResult<Value> {
    let key = [text(id)];
    let person = query(
        db,
        "SELECT * FROM core.dim_person WHERE person_id=try_cast($1 AS BIGINT)",
        &key,
    )?;
    let Some(identity) = person.first() else {
        return Err("Player ID was not found.".into());
    };
    let observed = query(db, &format!("
        WITH appearances AS ({PLAYER_APPEARANCES}), seasons AS (
          SELECT league,season_year,team_id,season_type,count(*) games,
              min(game_date) first_game,max(game_date) last_game,
              avg(points) ppg,avg(assists) apg,avg(reb) rpg,count(points) points_covered
          FROM appearances GROUP BY ALL
        )
        SELECT s.*,coalesce(alias.team_name,t.display_name) team_name FROM seasons s
        JOIN core.dim_team t USING(team_id)
        LEFT JOIN LATERAL (
          SELECT min(team_name) team_name FROM core.team_source_id
          WHERE team_id=s.team_id AND league=s.league AND season_end_year=try_cast(left(s.season_year,4) AS INTEGER)+1
          GROUP BY team_id HAVING count(DISTINCT team_name)=1
        ) alias ON true
        ORDER BY season_year DESC, last_game DESC, league, team_id, season_type
    "), &key)?;
    let spells = query(db, "
        SELECT s.*,t.display_name team_name FROM core.fact_roster_spell s JOIN core.dim_team t USING(team_id)
        WHERE person_id=try_cast($1 AS BIGINT) ORDER BY start_date,spell_no
    ", &key)?;
    let salaries = query(
        db,
        "
        SELECT s.*,coalesce(alias.team_name,t.display_name) team_name
        FROM core.fact_player_salary s JOIN core.dim_team t USING(team_id)
        LEFT JOIN LATERAL (
          SELECT min(team_name) team_name FROM core.team_source_id
          WHERE team_id=s.team_id AND league='NBA' AND season_end_year=s.season_end_year
          HAVING count(DISTINCT team_name)=1
        ) alias ON true
        WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season_end_year DESC,team_id
    ",
        &key,
    )?;
    let transactions = query(
        db,
        &TRANSACTIONS.replace("IDENTITY_FILTER", "bp.person_id=try_cast($1 AS BIGINT)"),
        &key,
    )?;
    let draft = query(db, "
        SELECT p.*,t.display_name team_name FROM core.fact_draft_pick p LEFT JOIN core.dim_team t USING(team_id)
        WHERE person_id=try_cast($1 AS BIGINT) ORDER BY draft_year,overall_pick
    ", &key)?;
    let awards = query(
        db,
        "SELECT * FROM core.fact_player_award WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season DESC,description",
        &key,
    )?;
    let votes = query(
        db,
        "SELECT * FROM core.fact_award_vote WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season_end_year DESC,award",
        &key,
    )?;
    let honors = query(
        db,
        "SELECT * FROM core.fact_player_honor WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season_end_year DESC,honor",
        &key,
    )?;
    let all_star = query(
        db,
        "SELECT * FROM core.fact_all_star_selection WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season_end_year DESC,all_star_team",
        &key,
    )?;
    let combine = query(
        db,
        "SELECT * FROM core.fact_draft_combine WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season,source_table",
        &key,
    )?;
    let ids = query(
        db,
        "SELECT * FROM core.person_source_id WHERE person_id=try_cast($1 AS BIGINT) ORDER BY source_system,source_key",
        &key,
    )?;
    let synthetic = query(
        db,
        "SELECT * FROM core.synthetic_person WHERE person_id=try_cast($1 AS BIGINT)",
        &key,
    )?;
    let roster = query(db, "
        SELECT b.*, t.display_name team_name FROM core.bridge_player_team_season b JOIN core.dim_team t USING(team_id)
        WHERE person_id=try_cast($1 AS BIGINT) ORDER BY season_year DESC,team_id
    ", &key)?;
    Ok(
        json!({"identity":identity,"observed":observed,"spells":spells,"salary":salaries,"transactions":transactions,
              "draft":draft,"awards":awards,"votes":votes,"honors":honors,"all_star":all_star,"combine":combine,
              "ids":ids,"synthetic":synthetic,"roster":roster}),
    )
}

#[derive(Deserialize)]
#[serde(default)]
pub struct PlayerRestSelection {
    league: String,
    year: String,
    stage: String,
    bucket: String,
    offset: u32,
}

impl Default for PlayerRestSelection {
    fn default() -> Self {
        Self {
            league: String::new(),
            year: String::new(),
            stage: "Regular".into(),
            bucket: String::new(),
            offset: 0,
        }
    }
}

pub fn player_rest(
    db: &Connection,
    id: &str,
    selection: &PlayerRestSelection,
) -> AtlasResult<Value> {
    let PlayerRestSelection {
        league,
        year,
        stage,
        bucket,
        offset,
    } = selection;
    if !["", "NBA", "BAA", "ABA"].contains(&league.as_str())
        || !["", "Regular", "Playoffs", "PlayIn", "Cup", "Tiebreaker"].contains(&stage.as_str())
        || !["", "0", "1", "2", "3", "4+", "unknown"].contains(&bucket.as_str())
    {
        return Err("Choose a supported league, competitive stage and rest range.".into());
    }
    let args = [text(id), text(league), text(year), text(stage)];
    let scope = format!("
        WITH appearances AS ({PLAYER_APPEARANCES}), competitive AS (
          SELECT * FROM appearances
          WHERE season_type IN ('Regular', 'Playoffs', 'PlayIn', 'Cup', 'Tiebreaker')
            AND ($2='' OR league=$2) AND ($3='' OR season_year=$3)
        ), appearance_dates AS (
          SELECT DISTINCT league, season_year, game_date FROM competitive
        ), dated AS (
          SELECT *, lag(game_date) OVER (PARTITION BY league, season_year ORDER BY game_date) prior_date
          FROM appearance_dates
        ), rest AS (
          SELECT a.*, d.prior_date, date_diff('day',d.prior_date,a.game_date)-1 days_rest
          FROM competitive a JOIN dated d USING (league,season_year,game_date)
          WHERE $4='' OR a.season_type=$4
        ), selected AS (
          SELECT *, CASE WHEN days_rest IS NULL THEN 'unknown' WHEN days_rest>=4 THEN '4+'
                         ELSE days_rest::VARCHAR END bucket
          FROM rest
        )
    ");
    let splits = query(db, &format!("
        {scope}
        SELECT bucket, count(*) games, avg(points) ppg, avg(reb) rpg, avg(assists) apg,
            count(points) points_covered, count(reb) rebounds_covered, count(assists) assists_covered
        FROM selected GROUP BY bucket
        ORDER BY CASE WHEN bucket='unknown' THEN 5 WHEN bucket='4+' THEN 4 ELSE bucket::INTEGER END
    "), &args)?;
    let mut games = Vec::new();
    if !bucket.is_empty() {
        let mut detail_args = Vec::from(args);
        detail_args.extend([text(bucket), Bind::BigInt(i64::from(*offset))]);
        games = query(
            db,
            &format!(
                "
            {scope}
            SELECT game_id, game_date, prior_date, days_rest, league, season_year, season_type,
                team_id, t.display_name team_name, points, reb, assists
            FROM selected LEFT JOIN core.dim_team t USING (team_id)
            WHERE bucket=$5
            ORDER BY game_date DESC, league, game_id DESC LIMIT 31 OFFSET $6
        "
            ),
            &detail_args,
        )?;
    }
    let more = games.len() > 30;
    games.truncate(30);
    Ok(json!({"splits":splits,"games":games,"more":more}))
}

#[cfg(test)]
mod rest_tests {
    use super::*;

    #[test]
    fn player_rest_uses_played_dates_before_filtering_stage() -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        db.execute_batch("
            CREATE SCHEMA core;
            CREATE TABLE core.dim_team(team_id BIGINT, display_name VARCHAR);
            INSERT INTO core.dim_team VALUES (10,'Old team'), (11,'New team');
            CREATE TABLE core.dim_game(game_id VARCHAR, season_year VARCHAR, game_date DATE,
                league_era VARCHAR, season_type VARCHAR);
            INSERT INTO core.dim_game VALUES
                ('pre','2023-24','2023-10-01','NBA','Preseason'),
                ('a','2023-24','2023-10-02','NBA','Regular'),
                ('dnp','2023-24','2023-10-03','NBA','Regular'),
                ('b','2023-24','2023-10-04','NBA','Regular'),
                ('c','2023-24','2023-10-04','NBA','Regular'),
                ('p','2023-24','2023-10-05','NBA','Playoffs'),
                ('fresh','2024-25','2023-10-06','NBA','Regular'),
                ('old','2023-24','2023-10-06','BAA','Regular');
            CREATE TABLE core.fact_player_game_stats(game_id VARCHAR, team_id BIGINT, person_id BIGINT,
                participation_status VARCHAR, points INTEGER, assists INTEGER, reb INTEGER);
            INSERT INTO core.fact_player_game_stats VALUES
                ('pre',10,1,'played',5,4,3),
                ('a',10,1,'played',30,1,2),
                ('dnp',10,1,'did_not_play',NULL,NULL,NULL),
                ('b',11,1,'played',20,NULL,7),
                ('c',11,1,'played',NULL,2,9),
                ('p',11,1,'played',10,5,NULL),
                ('fresh',11,1,'played',20,1,2),
                ('old',11,1,'played',25,4,7);
            CREATE TABLE core.aba_game(game_id VARCHAR, season_year VARCHAR, game_date DATE, season_type VARCHAR);
            INSERT INTO core.aba_game VALUES ('aba','2023-24','2023-10-05','Regular');
            CREATE TABLE core.aba_player_game_stats(game_id VARCHAR, team_id BIGINT, person_id BIGINT,
                participation_status VARCHAR, pts INTEGER, ast INTEGER, reb INTEGER);
            INSERT INTO core.aba_player_game_stats VALUES ('aba',11,1,'played',10,2,3);
        ")?;

        let mut selection = PlayerRestSelection {
            league: "NBA".into(),
            year: "2023-24".into(),
            bucket: "1".into(),
            ..PlayerRestSelection::default()
        };
        let result = player_rest(&db, "1", &selection)?;
        assert_eq!(result["splits"].as_array().unwrap().len(), 2);
        assert_eq!(
            result["splits"][0],
            json!({
                "bucket":"1", "games":2, "ppg":20.0, "rpg":8.0, "apg":2.0,
                "points_covered":1, "rebounds_covered":2, "assists_covered":1,
            })
        );
        assert_eq!(result["splits"][1]["bucket"], "unknown");
        assert_eq!(result["splits"][1]["games"], 1);
        for row in result["games"].as_array().unwrap() {
            assert_eq!(row["prior_date"], "2023-10-02");
            assert_eq!(row["days_rest"], 1);
        }
        assert_eq!(result["games"][0]["game_id"], "c");
        assert_eq!(result["games"][1]["game_id"], "b");

        selection.stage = "Playoffs".into();
        selection.bucket = "0".into();
        let result = player_rest(&db, "1", &selection)?;
        assert_eq!(result["splits"][0]["games"], 1);
        assert_eq!(result["splits"][0]["rpg"], Value::Null);
        assert_eq!(result["games"][0]["prior_date"], "2023-10-04");

        selection.league.clear();
        selection.year.clear();
        selection.stage.clear();
        selection.bucket = "unknown".into();
        let result = player_rest(&db, "1", &selection)?;
        let unknown = &result["splits"][2];
        assert_eq!(unknown["bucket"], "unknown");
        assert_eq!(unknown["games"], 4);
        for row in result["games"].as_array().unwrap() {
            assert_eq!(row["prior_date"], Value::Null);
            assert_eq!(row["days_rest"], Value::Null);
        }
        Ok(())
    }
}

pub fn team(db: &Connection, id: &str) -> AtlasResult<Value> {
    let key = [text(id)];
    let base = query(
        db,
        "SELECT * FROM core.dim_team WHERE team_id=try_cast($1 AS BIGINT)",
        &key,
    )?;
    let Some(identity) = base.first() else {
        return Err("Team ID was not found.".into());
    };
    let versions = query(
        db,
        "SELECT * FROM core.dim_team_version WHERE team_id=try_cast($1 AS BIGINT) ORDER BY valid_from DESC",
        &key,
    )?;
    let franchise = query(
        db,
        "SELECT * FROM core.fact_franchise_history WHERE team_id=try_cast($1 AS BIGINT) ORDER BY start_year",
        &key,
    )?;
    let aliases = query(db, "
        SELECT source_system, source_key, league, team_name, min(season_end_year) first_season, max(season_end_year) last_season, count(*) observations
        FROM core.team_source_id WHERE team_id=try_cast($1 AS BIGINT) GROUP BY ALL ORDER BY first_season,league,team_name
    ", &key)?;
    let synthetic = query(
        db,
        "SELECT * FROM core.synthetic_team WHERE team_id=try_cast($1 AS BIGINT)",
        &key,
    )?;
    let coaches = query(
        db,
        "SELECT * FROM core.fact_coach_season WHERE team_id=try_cast($1 AS BIGINT) ORDER BY season_end_year DESC,coach_name",
        &key,
    )?;
    let standings = query(
        db,
        "SELECT * FROM core.regular_standings_all_leagues WHERE team_id=try_cast($1 AS BIGINT) ORDER BY season_year DESC,league",
        &key,
    )?;
    let transactions = query(
        db,
        &TRANSACTIONS.replace("IDENTITY_FILTER", "bp.team_id=try_cast($1 AS BIGINT)"),
        &key,
    )?;
    let seasons = query(
        db,
        "
        SELECT league,season_year,count(*) games FROM core.game_all_leagues
        WHERE try_cast($1 AS BIGINT) IN (home_team_id,away_team_id)
        GROUP BY ALL ORDER BY season_year DESC,league
    ",
        &key,
    )?;
    Ok(
        json!({"identity":identity,"aliases":aliases,"synthetic":synthetic,"coaches":coaches,
        "standings":standings,"transactions":transactions,"seasons":seasons,"versions":versions,"franchise":franchise}),
    )
}

pub fn entity_games(
    db: &Connection,
    entity: &str,
    id: &str,
    year: &str,
    league: &str,
    offset: u32,
) -> AtlasResult<Value> {
    let base = "SELECT g.* FROM core.game_all_leagues g WHERE ($2='' OR season_year=$2) AND ($3='' OR league=$3)";
    let filter = match entity {
        "person" => "AND (EXISTS (SELECT 1 FROM core.fact_player_game_stats p WHERE p.game_id=g.game_id AND p.person_id=try_cast($1 AS BIGINT))
            OR EXISTS (SELECT 1 FROM core.aba_player_game_stats p WHERE p.game_id=g.game_id AND p.person_id=try_cast($1 AS BIGINT)))",
        "team" => "AND try_cast($1 AS BIGINT) IN (g.home_team_id,g.away_team_id)",
        "official" => "AND EXISTS (SELECT 1 FROM core.fact_game_official o WHERE o.game_id=g.game_id AND o.official_id=try_cast($1 AS BIGINT))",
        "venue" => "AND EXISTS (SELECT 1 FROM core.dim_arena a WHERE a.arena_id=try_cast($1 AS BIGINT) AND g.arena_name=a.arena_name)",
        _ => return Err("Unknown directory entity.".into()),
    };
    let selection =
        format!("{base} {filter} ORDER BY g.game_date DESC,g.game_id DESC LIMIT 31 OFFSET $4");
    let mut rows = games(
        db,
        &selection,
        "ORDER BY g.game_date DESC,g.game_id DESC",
        &[
            text(id),
            text(year),
            text(league),
            Bind::BigInt(i64::from(offset)),
        ],
    )?;
    let more = rows.len() > 30;
    rows.truncate(30);
    if entity == "person" && !rows.is_empty() {
        let fixture_ids = rows
            .iter()
            .filter_map(|row| row["game_id"].as_str())
            .collect::<Vec<_>>()
            .join(",");
        let lines = query(db, "
            WITH ids AS (SELECT unnest(str_split($2, ',')) game_id)
            SELECT p.game_id,points AS pts,assists AS ast,reb,cast(num_minutes AS VARCHAR) AS minutes,participation_status
            FROM core.fact_player_game_stats p SEMI JOIN ids USING(game_id)
            WHERE person_id=try_cast($1 AS BIGINT)
            UNION ALL
            SELECT p.game_id,pts,ast,reb,minutes_text,participation_status
            FROM core.aba_player_game_stats p SEMI JOIN ids USING(game_id)
            WHERE person_id=try_cast($1 AS BIGINT)
        ", &[text(id),text(&fixture_ids)])?;
        for row in &mut rows {
            if let Some(line) = lines.iter().find(|line| line["game_id"] == row["game_id"]) {
                row["player_line"] = line.clone();
            }
        }
    }
    Ok(json!({"games":rows,"more":more}))
}

pub fn detail(db: &Connection, entity: &str, id: &str) -> AtlasResult<Value> {
    let sql = match entity {
        "official" => {
            "SELECT *,concat_ws(' ',first_name,last_name) display_name FROM core.dim_official WHERE official_id=try_cast($1 AS BIGINT)"
        }
        "venue" => {
            "SELECT *,arena_name display_name FROM core.dim_arena WHERE arena_id=try_cast($1 AS BIGINT)"
        }
        _ => return Err("Unknown directory entity.".into()),
    };
    let base = query(db, sql, &[text(id)])?;
    let Some(identity) = base.first() else {
        return Err("Directory record was not found.".into());
    };
    Ok(json!(identity))
}

pub fn transaction(db: &Connection, id: &str) -> AtlasResult<Value> {
    let header = query(
        db,
        "SELECT * FROM core.fact_transaction WHERE transaction_id=$1",
        &[text(id)],
    )?;
    let parties = query(db, "
        SELECT p.*,coalesce(d.display_name,p.label) person_name,coalesce(t.display_name,p.label) team_name
        FROM core.bridge_transaction_party p LEFT JOIN core.dim_person d USING(person_id)
        LEFT JOIN core.dim_team t USING(team_id)
        WHERE p.transaction_id=$1 ORDER BY p.position
    ", &[text(id)])?;
    Ok(json!({"header":header.first(),"parties":parties}))
}
