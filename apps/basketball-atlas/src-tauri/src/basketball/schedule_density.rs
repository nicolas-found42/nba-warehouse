use chrono::NaiveDate;
use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, Records, query, text};

#[derive(Deserialize)]
struct Selection {
    league: String,
    year: String,
    #[serde(default)]
    include_scheduled: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Request {
    Options {
        #[serde(flatten)]
        selection: Selection,
    },
    Team {
        #[serde(flatten)]
        selection: Selection,
        team: String,
        #[serde(default)]
        stage: String,
        from: Option<String>,
        to: Option<String>,
    },
}

impl Selection {
    fn args(&self) -> AtlasResult<[Bind; 3]> {
        let start = self
            .year
            .get(..4)
            .and_then(|year| year.parse::<u16>().ok())
            .filter(|year| (1900..=9998).contains(year));
        if !["NBA", "BAA", "ABA"].contains(&self.league.as_str())
            || start.is_none_or(|year| self.year != format!("{year:04}-{:02}", (year + 1) % 100))
        {
            return Err("Choose a league and season from the archive.".into());
        }
        Ok([
            text(&self.year),
            text(&self.league),
            Bind::Boolean(self.include_scheduled),
        ])
    }
}

// Archive finals take precedence over the schedule, including when the date changed.
// Published fixtures count only while the latest capture still has them as scheduled.
const FIXTURES: &str = "
WITH played AS (
    SELECT g.game_id, g.game_date, g.season_type AS stage, g.home_team_id, g.away_team_id,
           r.winner_team_id, r.home_score, r.away_score,
           'Played' AS status, NULL::TIMESTAMPTZ AS schedule_observed_at
    FROM core.game_all_leagues g
    JOIN core.game_result_all_leagues r USING (game_id)
    WHERE g.season_year=$1 AND g.league=$2 AND g.game_date IS NOT NULL
      AND g.home_team_id <> g.away_team_id
      AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL
    QUALIFY count(*) OVER (PARTITION BY g.game_id)=1
), scheduled AS (
    SELECT f.game_id, f.game_date,
           CASE left(f.game_id,3)
               WHEN '001' THEN 'Preseason' WHEN '002' THEN 'Regular'
               WHEN '004' THEN 'Playoffs' WHEN '005' THEN 'PlayIn' WHEN '006' THEN 'Cup'
           END AS stage,
           f.home_team_id, f.away_team_id, NULL::BIGINT AS winner_team_id,
           NULL::INTEGER AS home_score, NULL::INTEGER AS away_score,
           'Scheduled' AS status, f.fixture_observed_at AS schedule_observed_at
    FROM core.nba_schedule_fixture f
    JOIN raw.nba_pregame_schedule s
      ON s.game_id=f.game_id AND s.captured_at=f.fixture_observed_at
    WHERE $3::BOOLEAN AND $2='NBA' AND f.fixture_source='nba_schedule_mirror'
      AND s.status='scheduled' AND f.tipoff_at > current_timestamp
      AND f.fixture_observed_at=(SELECT max(captured_at) FROM raw.nba_pregame_schedule)
      AND left(f.game_id,3) IN ('001','002','004','005','006')
      AND substr(f.game_id,4,2)=substr($1,3,2)
      AND f.game_date >= make_date(cast(left($1,4) AS INTEGER),7,1)
      AND f.game_date < make_date(cast(left($1,4) AS INTEGER)+1,7,1)
      AND NOT EXISTS (SELECT 1 FROM core.game_result_all_leagues r WHERE r.game_id=f.game_id)
    QUALIFY count(*) OVER (PARTITION BY f.game_id)=1
), fixtures AS (
    SELECT * FROM played UNION ALL SELECT * FROM scheduled
), sides AS (
    SELECT g.*, s.team_id, s.opponent_id, s.side, s.opponent_side
    FROM fixtures g
    CROSS JOIN LATERAL (VALUES
        (g.home_team_id,g.away_team_id,'home','away'),
        (g.away_team_id,g.home_team_id,'away','home')
    ) s(team_id,opponent_id,side,opponent_side)
), aliases AS (
    SELECT team_id,min(team_name) AS team_name FROM core.team_source_id
    WHERE source_system='basketball_reference' AND league=$2
      AND season_end_year=cast(left($1,4) AS INTEGER)+1
    GROUP BY team_id
    HAVING count(DISTINCT team_name)=1 AND count(DISTINCT source_key)=1
)";

const TEAMS: &str = "
SELECT s.team_id,
       coalesce(arg_max(labels.season_team_name,s.game_date),max(alias.team_name),t.display_name) AS team_name
FROM sides s
JOIN core.dim_team t ON t.team_id=s.team_id
LEFT JOIN core.game_team_labels labels ON labels.game_id=s.game_id AND labels.side=s.side
LEFT JOIN aliases alias ON alias.team_id=s.team_id
GROUP BY s.team_id,t.display_name
ORDER BY team_name,s.team_id";

const MATCHUPS: &str = "
, windows AS (
    SELECT s.*,
           date_diff('day', max(game_date) OVER prior_dates, game_date)-1 AS rest_days,
           count(*) OVER last_four AS games_4d,
           count(*) OVER last_seven AS games_7d
    FROM sides s
    WINDOW
        prior_dates AS (PARTITION BY team_id ORDER BY game_date
            RANGE BETWEEN UNBOUNDED PRECEDING AND INTERVAL 1 DAY PRECEDING),
        last_four AS (PARTITION BY team_id ORDER BY game_date
            RANGE BETWEEN INTERVAL 3 DAY PRECEDING AND CURRENT ROW),
        last_seven AS (PARTITION BY team_id ORDER BY game_date
            RANGE BETWEEN INTERVAL 6 DAY PRECEDING AND CURRENT ROW)
)
SELECT t.game_id, t.game_date, t.stage, t.status, cast(t.schedule_observed_at AS VARCHAR) AS schedule_observed_at,
       t.team_id, t.opponent_id,
       coalesce(labels.season_team_name,alias.team_name,opponent.display_name) AS opponent_name,
       CASE WHEN t.status='Scheduled' THEN NULL WHEN t.team_id=t.winner_team_id THEN 'Win'
            WHEN t.opponent_id=t.winner_team_id THEN 'Loss'
            WHEN t.home_score=t.away_score THEN 'Tie' END AS result,
       t.rest_days AS team_rest_days, o.rest_days AS opponent_rest_days,
       t.games_4d AS team_games_4d, o.games_4d AS opponent_games_4d,
       t.games_7d AS team_games_7d, o.games_7d AS opponent_games_7d,
       t.rest_days=0 AS team_back_to_back, o.rest_days=0 AS opponent_back_to_back,
       t.games_4d>=3 AS team_three_in_four, o.games_4d>=3 AS opponent_three_in_four,
       t.rest_days-o.rest_days AS rest_advantage_days
FROM windows t
JOIN windows o ON o.game_id=t.game_id AND o.team_id=t.opponent_id
LEFT JOIN core.dim_team opponent ON opponent.team_id=t.opponent_id
LEFT JOIN core.game_team_labels labels ON labels.game_id=t.game_id AND labels.side=t.opponent_side
LEFT JOIN aliases alias ON alias.team_id=t.opponent_id
WHERE t.team_id=$4 AND ($5='' OR t.stage=$5)
  AND ($6::DATE IS NULL OR t.game_date >= $6::DATE)
  AND ($7::DATE IS NULL OR t.game_date <= $7::DATE)
ORDER BY t.game_date,t.game_id";

fn parse_date(value: Option<String>) -> AtlasResult<Option<NaiveDate>> {
    let Some(value) = value.filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let date = NaiveDate::parse_from_str(&value, "%Y-%m-%d")?;
    if date.to_string() != value {
        return Err("Choose dates in YYYY-MM-DD form.".into());
    }
    Ok(Some(date))
}

#[derive(Default)]
struct Record {
    played: usize,
    wins: usize,
    losses: usize,
    ties: usize,
}

impl Record {
    fn add(&mut self, row: &Value) {
        self.played += 1;
        match row["result"].as_str() {
            Some("Win") => self.wins += 1,
            Some("Loss") => self.losses += 1,
            Some("Tie") => self.ties += 1,
            _ => {}
        }
    }

    fn row(&self, pattern: &str) -> Value {
        json!({"pattern":pattern,"played":self.played,"wins":self.wins,"losses":self.losses,"ties":self.ties})
    }
}

fn summary(rows: &[Value]) -> Records {
    let mut all = Record::default();
    let mut back_to_back = Record::default();
    let mut one_day = Record::default();
    let mut multiple_days = Record::default();
    let mut unknown_rest = Record::default();
    let mut three_in_four = Record::default();
    for row in rows.iter().filter(|row| row["status"] == "Played") {
        all.add(row);
        match row["team_rest_days"].as_i64() {
            Some(0) => back_to_back.add(row),
            Some(1) => one_day.add(row),
            Some(_) => multiple_days.add(row),
            None => unknown_rest.add(row),
        }
        if row["team_three_in_four"] == true {
            three_in_four.add(row);
        }
    }
    [
        ("All played games", all),
        ("Back-to-back", back_to_back),
        ("1 day of rest", one_day),
        ("2+ days of rest", multiple_days),
        ("Prior game unavailable", unknown_rest),
        ("3+ games in 4 days", three_in_four),
    ]
    .into_iter()
    .map(|(pattern, record)| record.row(pattern))
    .collect()
}

pub(crate) fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    match serde_json::from_value::<Request>(request)? {
        Request::Options { selection } => {
            let args = selection.args()?;
            let teams = query(db, &format!("{FIXTURES} {TEAMS}"), &args)?;
            let stages = query(
                db,
                &format!("{FIXTURES} SELECT DISTINCT stage FROM fixtures ORDER BY stage"),
                &args,
            )?;
            Ok(json!({"teams":teams,"stages":stages}))
        }
        Request::Team {
            selection,
            team,
            stage,
            from,
            to,
        } => {
            let from = parse_date(from)?;
            let to = parse_date(to)?;
            if from.zip(to).is_some_and(|(from, to)| from > to) {
                return Err("Choose a starting date on or before the ending date.".into());
            }
            let [year, league, scheduled] = selection.args()?;
            let team = team
                .parse::<i64>()
                .map_err(|_| "Choose a team from the season.")?;
            let args = [
                year,
                league,
                scheduled,
                Bind::BigInt(team),
                text(&stage),
                from.map_or(Bind::Null, |date| text(&date.to_string())),
                to.map_or(Bind::Null, |date| text(&date.to_string())),
            ];
            let rows = query(db, &format!("{FIXTURES} {MATCHUPS}"), &args)?;
            Ok(json!({"summary":summary(&rows),"rows":rows}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "
            CREATE SCHEMA core;
            CREATE SCHEMA raw;
            CREATE TABLE core.dim_team(team_id BIGINT,display_name VARCHAR);
            INSERT INTO core.dim_team VALUES (1,'Team One'),(2,'Team Two'),(3,'Team Three'),(4,'Team Four');
            CREATE TABLE core.game_team_labels(game_id VARCHAR,side VARCHAR,season_team_name VARCHAR);
            CREATE TABLE core.team_source_id(team_id BIGINT,team_name VARCHAR,source_system VARCHAR,
                source_key VARCHAR,league VARCHAR,season_end_year INTEGER);
            INSERT INTO core.team_source_id VALUES (2,'Historical Two','basketball_reference','HTW','NBA',2198);
            CREATE TABLE core.game_all_leagues(game_id VARCHAR,game_date DATE,season_type VARCHAR,
                home_team_id BIGINT,away_team_id BIGINT,season_year VARCHAR,league VARCHAR);
            INSERT INTO core.game_all_leagues VALUES
                ('0029700001','2197-10-01','Preseason',3,1,'2197-98','NBA'),
                ('0029700002','2197-10-02','Regular',4,2,'2197-98','NBA'),
                ('0029700003','2197-10-03','Regular',1,2,'2197-98','NBA'),
                ('0029700004','2197-10-03','Regular',3,1,'2197-98','NBA'),
                ('0029700005','2197-09-30','Regular',4,1,'2197-98','NBA');
            CREATE TABLE core.game_result_all_leagues(game_id VARCHAR,winner_team_id BIGINT,
                home_score INTEGER,away_score INTEGER);
            INSERT INTO core.game_result_all_leagues VALUES
                ('0029700001',3,101,100),('0029700002',4,101,100),
                ('0029700003',1,101,100),('0029700004',3,101,100);
            CREATE TABLE raw.nba_pregame_schedule(game_id VARCHAR, game_date DATE, tipoff_at TIMESTAMPTZ,
                home_team_id BIGINT, away_team_id BIGINT, status VARCHAR, captured_at TIMESTAMPTZ);
            INSERT INTO raw.nba_pregame_schedule VALUES
                ('0029700003','2197-10-09','2197-10-09 23:00:00Z',1,2,'scheduled','2197-10-03 13:00:00Z'),
                ('0029700005','2197-10-04','2197-10-04 23:00:00Z',4,1,'scheduled','2197-10-03 13:00:00Z'),
                ('0029700006','2197-10-04','2197-10-04 23:00:00Z',2,1,'scheduled','2197-10-02 13:00:00Z'),
                ('0029700006','2197-10-04','2197-10-04 23:00:00Z',2,1,'postponed','2197-10-03 13:00:00Z'),
                ('0029700007','2197-10-04','2197-10-04 23:00:00Z',3,1,'canceled','2197-10-03 13:00:00Z'),
                ('0029700008','2197-10-04','2197-10-04 23:00:00Z',4,1,'scheduled','2197-10-03 13:00:00Z'),
                ('0029700008','2197-10-04','2197-10-04 23:00:00Z',4,1,'scheduled','2197-10-03 13:00:00Z');
            CREATE VIEW core.nba_schedule_fixture AS
                SELECT DISTINCT game_id,game_date,tipoff_at,home_team_id,away_team_id,
                    'nba_schedule_mirror' AS fixture_source,captured_at AS fixture_observed_at
                FROM raw.nba_pregame_schedule;
            ",
        )
        .unwrap();
        db
    }

    #[test]
    fn filters_output_after_calculating_both_teams_calendar_windows() {
        let db = fixture_db();
        let options = run(
            &db,
            json!({"kind":"options","league":"NBA","year":"2197-98"}),
        )
        .unwrap();
        assert_eq!(options["teams"][0]["team_name"], "Historical Two");
        let result = run(
            &db,
            json!({"kind":"team","league":"NBA","year":"2197-98","team":"1",
                "stage":"Regular","from":"2197-10-03","to":"2197-10-03"}),
        )
        .unwrap();
        let rows = result["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["opponent_name"], "Historical Two");
        assert_eq!(rows[0]["team_rest_days"], 1);
        assert_eq!(rows[0]["opponent_rest_days"], 0);
        assert_eq!(rows[0]["team_games_4d"], 3);
        assert_eq!(rows[0]["opponent_games_4d"], 2);
        assert_eq!(rows[0]["opponent_back_to_back"], true);
        assert_eq!(rows[1]["team_rest_days"], 1);
        assert_eq!(rows[1]["team_games_4d"], 3);
        assert_eq!(result["summary"][5]["wins"], 1);
        assert_eq!(result["summary"][5]["losses"], 1);
    }

    #[test]
    fn only_current_unique_scheduled_fixtures_extend_played_dates() {
        let db = fixture_db();
        let result = run(
            &db,
            json!({"kind":"team","league":"NBA","year":"2197-98","team":"1","include_scheduled":true}),
        )
        .unwrap();
        let rows = result["rows"].as_array().unwrap();
        let ids: Vec<_> = rows
            .iter()
            .map(|row| row["game_id"].as_str().unwrap())
            .collect();
        assert_eq!(
            ids,
            ["0029700001", "0029700003", "0029700004", "0029700005"]
        );
        assert_eq!(rows[1]["game_date"], "2197-10-03");
        assert_eq!(rows[3]["status"], "Scheduled");
        assert_eq!(rows[3]["game_date"], "2197-10-04");
        assert!(rows[3]["result"].is_null());
        assert_eq!(rows[3]["team_games_4d"], 4);
        assert_eq!(result["summary"][0]["played"], 3);
    }
}
