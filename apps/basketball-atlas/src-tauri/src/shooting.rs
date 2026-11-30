use chrono::NaiveDate;
use duckdb::{Connection, types::Value as Bind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::{AtlasResult, Records, query, text};

mod import;

const PAGE_SIZE: u32 = 40;
const SOURCE: &str = "nba_shot_chart";
const MODEL_MINIMUM: u64 = 100;
const LOCATION: &str = "s.geometry_status='reported' AND abs(s.x_tenths_of_foot)<=250 AND s.y_tenths_of_foot BETWEEN -51 AND 889";

#[derive(Default, Deserialize)]
#[serde(default)]
struct Scope {
    source: String,
    season: String,
    season_end: String,
    league: String,
    stage: String,
    team_id: Option<i64>,
    person_id: Option<i64>,
    opponent_id: Option<i64>,
    game_id: String,
    start: Option<String>,
    end: Option<String>,
    period: Option<u8>,
    late_periods: bool,
    clock_max: Option<u16>,
    distance_min: Option<u8>,
    distance_max: Option<u8>,
    shot_value: Option<u8>,
    action_text: String,
    made: Option<bool>,
    score_context: bool,
    score_mode: String,
    margin_min: Option<i16>,
    margin_max: Option<i16>,
    baseline: String,
    cell_x: Option<i8>,
    cell_y: Option<i8>,
    zone: String,
    distance_band: Option<i8>,
    page: u32,
    minimum_attempts: Option<u32>,
    ranking_order: String,
}

impl Scope {
    fn validate(&self) -> AtlasResult<()> {
        if !matches!(
            self.source.as_str(),
            SOURCE | "espn_pbp" | "nba_play_by_play"
        ) {
            return Err("Choose a supported shot source.".into());
        }
        if self.season.is_empty() && self.game_id.is_empty() {
            return Err("Choose a season or one game.".into());
        }
        if !self.season_end.is_empty() && (self.season.is_empty() || self.season_end < self.season)
        {
            return Err("The through season must be the starting season or later.".into());
        }
        let parse_date = |date: Option<&str>| {
            date.map(|value| NaiveDate::parse_from_str(value, "%Y-%m-%d"))
                .transpose()
        };
        if let (Some(start), Some(end)) = (
            parse_date(self.start.as_deref())?,
            parse_date(self.end.as_deref())?,
        ) && start > end
        {
            return Err("The start date must precede or equal the end date.".into());
        }
        if let (Some(minimum), Some(maximum)) = (self.distance_min, self.distance_max)
            && minimum > maximum
        {
            return Err("The minimum distance must not exceed the maximum distance.".into());
        }
        if self.shot_value.is_some_and(|value| !matches!(value, 2 | 3)) {
            return Err("Choose two-point or three-point attempts.".into());
        }
        if self
            .period
            .is_some_and(|value| self.late_periods || !(1..=20).contains(&value))
        {
            return Err("Choose one period or the fourth quarter and overtime.".into());
        }
        if !matches!(self.score_mode.as_str(), "" | "made" | "attempt") {
            return Err("Choose a supported score situation.".into());
        }
        if matches!((self.margin_min,self.margin_max), (Some(min),Some(max)) if min > max) {
            return Err("The minimum pre-shot margin must not exceed the maximum margin.".into());
        }
        if self.action_text.chars().count() > 80 {
            return Err("Use at most 80 characters to filter source shot descriptions.".into());
        }
        if self.cell_x.is_some() != self.cell_y.is_some() || self.page > 20000 {
            return Err("The selected shot evidence page is outside the supported range.".into());
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
enum Cohort {
    Selected,
    League,
    Team,
    Opponent,
}

struct Conditions {
    clauses: Vec<String>,
    values: Vec<Bind>,
}

impl Conditions {
    fn new() -> Self {
        Self {
            clauses: Vec::new(),
            values: Vec::new(),
        }
    }

    fn bind(&mut self, expression: &str, value: Bind) {
        self.values.push(value);
        self.clauses
            .push(expression.replace('?', &format!("${}", self.values.len())));
    }

    fn string(&mut self, expression: &str, value: &str) {
        if !value.is_empty() {
            self.bind(expression, text(value));
        }
    }

    fn number(&mut self, expression: &str, value: Option<impl Into<i64>>) {
        if let Some(value) = value {
            self.bind(expression, Bind::BigInt(value.into()));
        }
    }
}

fn shot_rows(scope: &Scope, cohort: Cohort, training: Option<i64>) -> (String, Vec<Bind>) {
    let mut where_ = Conditions::new();
    where_.string("s.attempt_source=?", &scope.source);
    where_.string("g.league=?", &scope.league);
    where_.string("g.season_type=?", &scope.stage);
    let mut score_scope = String::new();
    if let Some(year) = training {
        where_.number("g.season_start>=?", Some(year - 3));
        where_.number("g.season_start<?", Some(year));
    } else {
        if scope.season_end.is_empty() {
            where_.string("g.season_year=?", &scope.season);
        } else {
            where_.string("g.season_year>=?", &scope.season);
            where_.string("g.season_year<=?", &scope.season_end);
        }
        where_.string("g.game_id=?", &scope.game_id);
        where_.string(
            "g.game_date>=CAST(? AS DATE)",
            scope.start.as_deref().unwrap_or(""),
        );
        where_.string(
            "g.game_date<=CAST(? AS DATE)",
            scope.end.as_deref().unwrap_or(""),
        );
        score_scope = where_.clauses[1..].join(" AND ");
        where_.number("s.period=?", scope.period);
        if scope.late_periods {
            where_.clauses.push("s.period>=4 AND NOT EXISTS (SELECT 1 FROM core.event_period_format f WHERE f.game_id=s.game_id)".into());
        }
        where_.number("s.seconds_remaining<=?", scope.clock_max);
        where_.number("s.distance_feet>=?", scope.distance_min);
        where_.number("s.distance_feet<=?", scope.distance_max);
        where_.number("s.shot_value=?", scope.shot_value);
        where_.string(
            "contains(lower(s.source_action),lower(?))",
            scope.action_text.trim(),
        );
        if let Some(made) = scope.made {
            where_.bind("s.made=?", Bind::Boolean(made));
        }
        match cohort {
            Cohort::Selected => {
                where_.number("s.team_id=?", scope.team_id);
                where_.number("s.person_id=?", scope.person_id);
                where_.number("(CASE WHEN s.team_id=g.home_team_id THEN g.away_team_id WHEN s.team_id=g.away_team_id THEN g.home_team_id END)=?", scope.opponent_id);
            }
            Cohort::Team => where_.number("s.team_id=?", scope.team_id),
            Cohort::Opponent => where_.number("(CASE WHEN s.team_id=g.home_team_id THEN g.away_team_id WHEN s.team_id=g.away_team_id THEN g.home_team_id END)=?", scope.team_id),
            Cohort::League => {}
        }
    }

    let score_mode = if scope.score_mode.is_empty() && scope.score_context {
        "made"
    } else {
        &scope.score_mode
    };
    let with_score = training.is_none()
        && (!score_mode.is_empty() || scope.margin_min.is_some() || scope.margin_max.is_some());
    let links = if with_score {
        "LEFT JOIN core.shot_event_link l ON s.attempt_source='nba_shot_chart' AND l.game_id=s.game_id AND l.shot_key=s.attempt_key
         JOIN scores e ON (e.game_id,e.action_number)=(s.game_id,coalesce(l.action_number,s.action_number))
         CROSS JOIN LATERAL (SELECT CASE WHEN s.team_id=g.home_team_id THEN e.prior_home-e.prior_away
           WHEN s.team_id=g.away_team_id THEN e.prior_away-e.prior_home END AS prior_margin) score"
    } else {
        ""
    };
    if with_score {
        where_.clauses.push("e.team_id=s.team_id AND e.period=s.period AND e.person_id=s.person_id
          AND ((e.is_field_goal AND e.shot_made=s.made AND e.field_goal_value=s.shot_value)
            OR (s.attempt_source='nba_play_by_play' AND NOT s.made AND e.action_kind='unclassified_shot_action'
                AND ((e.source_action='2pt' AND s.shot_value=2) OR (e.source_action='3pt' AND s.shot_value=3))))
          AND score.prior_margin IS NOT NULL
          AND e.reported_home_score=e.prior_home + CASE WHEN s.made AND s.team_id=g.home_team_id THEN s.shot_value ELSE 0 END
          AND e.reported_away_score=e.prior_away + CASE WHEN s.made AND s.team_id=g.away_team_id THEN s.shot_value ELSE 0 END".into());
        if !score_mode.is_empty() {
            where_
                .clauses
                .push("score.prior_margin BETWEEN -s.shot_value AND 0".into());
        }
        if score_mode == "made" {
            where_.clauses.push("s.made".into());
        }
        where_.number("score.prior_margin>=?", scope.margin_min);
        where_.number("score.prior_margin<=?", scope.margin_max);
    }
    let scores = if with_score {
        format!("scores AS (
            SELECT e.*, lag(reported_home_score) OVER game_order AS prior_home, lag(reported_away_score) OVER game_order AS prior_away
            FROM core.fact_play_event e JOIN core.game_all_leagues g USING(game_id)
            {}
            WINDOW game_order AS (PARTITION BY e.game_id ORDER BY e.period,e.seconds_remaining DESC,e.action_number)
        ),", if score_scope.is_empty() { String::new() } else { format!("WHERE {score_scope}") })
    } else {
        String::new()
    };
    let score_fields = if with_score {
        "e.prior_home,e.prior_away,e.reported_home_score AS after_home,e.reported_away_score AS after_away,score.prior_margin"
    } else {
        "NULL::INTEGER AS prior_home,NULL::INTEGER AS prior_away,NULL::INTEGER AS after_home,NULL::INTEGER AS after_away,NULL::INTEGER AS prior_margin"
    };
    let filter = where_.clauses.join(" AND ");
    let sql = format!("WITH {scores}
      observations AS (
        SELECT s.*, g.game_date, g.home_team_id, g.away_team_id,
               ({LOCATION}) AS located,{score_fields}
        FROM core.game_all_leagues g JOIN core.field_goal_attempt s USING(game_id)
        {links} WHERE {filter}
      ), shots AS (
        SELECT *,
          CASE WHEN NOT coalesce(located,false) THEN 'unlocated'
               WHEN y_tenths_of_foot>419 THEN 'backcourt'
               WHEN shot_value=3 AND abs(x_tenths_of_foot)>=220 AND y_tenths_of_foot<=89 THEN
                 CASE WHEN x_tenths_of_foot<0 THEN 'left_corner_three' ELSE 'right_corner_three' END
               WHEN shot_value=3 THEN 'above_break_three'
               WHEN x_tenths_of_foot::DOUBLE*x_tenths_of_foot+y_tenths_of_foot::DOUBLE*y_tenths_of_foot<=1600 THEN 'rim'
               WHEN abs(x_tenths_of_foot)<=80 AND y_tenths_of_foot<=139 THEN 'paint'
               ELSE 'midrange' END AS zone,
          CASE WHEN located AND y_tenths_of_foot<=419 THEN least(19, floor((x_tenths_of_foot+250)/25.0)::INTEGER) END AS cell_x,
          CASE WHEN located AND y_tenths_of_foot<=419 THEN floor((y_tenths_of_foot+51)/25.0)::INTEGER END AS cell_y,
          CASE WHEN distance_feet BETWEEN 0 AND 110 THEN least(9, floor(distance_feet/5.0)::INTEGER)
               WHEN located THEN least(9, floor(sqrt(x_tenths_of_foot::DOUBLE*x_tenths_of_foot+y_tenths_of_foot::DOUBLE*y_tenths_of_foot)/50.0)::INTEGER)
               ELSE -1 END AS distance_band
        FROM observations
      )");
    (sql, where_.values)
}

#[derive(Default, Serialize)]
struct GroupedShots {
    overview: Value,
    zones: Records,
    distances: Records,
    cells: Records,
}

fn aggregate(db: &Connection, scope: &Scope, cohort: Cohort) -> AtlasResult<GroupedShots> {
    let (sql, args) = shot_rows(scope, cohort, None);
    let result = query(db, &format!("{sql}
        SELECT CASE WHEN grouping(zone)=0 THEN 'zone' WHEN grouping(distance_band)=0 THEN 'distance'
                    WHEN grouping(cell_x)=0 THEN 'cell' ELSE 'all' END AS granularity,
            zone, distance_band, cell_x, cell_y, count(*) AS attempts, count(DISTINCT game_id) AS games,
            count(*) FILTER(WHERE made) AS makes, count(*) FILTER(WHERE made AND shot_value=3) AS threes,
            count(*) FILTER(WHERE located) AS located, count(*) FILTER(WHERE cell_x IS NOT NULL) AS plotted,
            sum(CASE WHEN made THEN shot_value ELSE 0 END)::BIGINT AS points
        FROM shots GROUP BY GROUPING SETS ((), (zone), (distance_band), (cell_x,cell_y))
        ORDER BY granularity,zone,distance_band,cell_y,cell_x"), &args)?;
    let mut grouped = GroupedShots::default();
    for row in result {
        match row["granularity"].as_str() {
            Some("all") => grouped.overview = row,
            Some("zone") => grouped.zones.push(row),
            Some("distance") => grouped.distances.push(row),
            Some("cell") if !row["cell_x"].is_null() => grouped.cells.push(row),
            _ => {}
        }
    }
    Ok(grouped)
}

fn summary(db: &Connection, scope: &Scope) -> AtlasResult<Value> {
    let current = aggregate(db, scope, Cohort::Selected)?;
    let baseline = match (scope.baseline.as_str(), scope.team_id) {
        ("team", Some(_)) => Some(Cohort::Team),
        ("opponent", Some(_)) => Some(Cohort::Opponent),
        ("league", _) => Some(Cohort::League),
        _ => None,
    };
    let comparison = baseline
        .map(|cohort| aggregate(db, scope, cohort))
        .transpose()?;
    let mut result = serde_json::to_value(current)?;
    result["baseline"] = serde_json::to_value(comparison)?;
    Ok(result)
}

fn evidence(db: &Connection, scope: &Scope) -> AtlasResult<Value> {
    let (sql, mut args) = shot_rows(scope, Cohort::Selected, None);
    let mut filters = Vec::new();
    for (column, value) in [
        ("cell_x", scope.cell_x),
        ("cell_y", scope.cell_y),
        ("distance_band", scope.distance_band),
    ] {
        if let Some(value) = value {
            args.push(Bind::BigInt(value.into()));
            filters.push(format!("s.{column}=${}", args.len()));
        }
    }
    if !scope.zone.is_empty() {
        args.push(text(&scope.zone));
        filters.push(format!("s.zone=${}", args.len()));
    }
    let filter = if filters.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", filters.join(" AND "))
    };
    let offset = scope.page * PAGE_SIZE;
    let mut rows = query(db, &format!("{sql}
        SELECT s.attempt_key,s.game_id,s.game_date,s.person_id,p.display_name,s.team_id,t.display_name AS team_name,
               s.period,s.seconds_remaining,s.made,s.shot_value,s.distance_feet,s.distance_band,s.zone,s.source_action,
               s.prior_home,s.prior_away,s.after_home,s.after_away,s.prior_margin,s.geometry_status,s.x_tenths_of_foot,s.y_tenths_of_foot,fs.source_zone_basic AS provider_zone
        FROM shots s LEFT JOIN core.dim_person p USING(person_id) LEFT JOIN core.dim_team t ON t.team_id=s.team_id
        LEFT JOIN core.fact_shot fs ON s.attempt_source='nba_shot_chart' AND fs.shot_key=s.attempt_key
        {filter} ORDER BY s.game_date DESC,s.game_id,s.period,s.seconds_remaining DESC NULLS LAST,s.attempt_key
        LIMIT {} OFFSET {offset}", PAGE_SIZE + 1), &args)?;
    let has_next = rows.len() > PAGE_SIZE as usize;
    rows.truncate(PAGE_SIZE as usize);
    Ok(json!({"rows":rows,"has_next":has_next,"page":scope.page}))
}

fn rankings(db: &Connection, scope: &Scope) -> AtlasResult<Value> {
    let order = match scope.ranking_order.as_str() {
        "" | "makes" => "makes",
        "attempts" => "attempts",
        "fg" => "fg",
        "efg" => "efg",
        _ => return Err("Choose a supported shooting ranking metric.".into()),
    };
    let minimum = scope.minimum_attempts.unwrap_or(1);
    if minimum == 0 || minimum > 1_000_000 {
        return Err("Choose a minimum of 1 to 1,000,000 attempts.".into());
    }
    let (sql, mut args) = shot_rows(scope, Cohort::Selected, None);
    args.push(Bind::BigInt(i64::from(minimum)));
    let bound = args.len();
    let offset = scope.page * PAGE_SIZE;
    let mut rows = query(db, &format!("{sql}, grouped AS (
        SELECT s.person_id,p.display_name,count(DISTINCT s.game_id) AS games,count(*) AS attempts,
          count(*) FILTER (WHERE s.made) AS makes,count(*) FILTER (WHERE s.made AND s.shot_value=3) AS threes,
          makes::DOUBLE/attempts AS fg,(makes + 0.5*threes)::DOUBLE/attempts AS efg
        FROM shots s JOIN core.dim_person p USING(person_id) WHERE s.made IS NOT NULL AND s.shot_value IN (2,3)
        GROUP BY s.person_id,p.display_name HAVING count(*)>=${bound}
      ) SELECT rank() OVER (ORDER BY {order} DESC) AS rank,* FROM grouped
      ORDER BY rank,attempts DESC,display_name,person_id LIMIT {} OFFSET {offset}", PAGE_SIZE + 1), &args)?;
    let has_next = rows.len() > PAGE_SIZE as usize;
    rows.truncate(PAGE_SIZE as usize);
    Ok(json!({"rows":rows,"has_next":has_next,"page":scope.page}))
}

fn expected(db: &Connection, scope: &Scope) -> AtlasResult<Value> {
    let season = query(
        db,
        "SELECT min(season_start)::INTEGER AS year FROM core.game_all_leagues WHERE ($1='' OR season_year=$1) AND ($2='' OR game_id=$2)",
        &[text(&scope.season), text(&scope.game_id)],
    )?;
    let Some(year) = season.first().and_then(|row| row["year"].as_i64()) else {
        return Err("Choose a season to calculate the historical shooting baseline.".into());
    };
    let (training_sql, training_args) = shot_rows(scope, Cohort::League, Some(year));
    let training = query(db, &format!("{training_sql}
        SELECT zone, shot_value, count(*) AS attempts, count(*) FILTER(WHERE made) AS makes
        FROM shots WHERE made IS NOT NULL AND shot_value IN (2,3) GROUP BY GROUPING SETS ((zone,shot_value),(shot_value))"), &training_args)?;
    let (target_sql, target_args) = shot_rows(scope, Cohort::Selected, None);
    let target = query(db, &format!("{target_sql}
        SELECT zone, shot_value, count(*) AS attempts, count(*) FILTER(WHERE made) AS makes
        FROM shots WHERE made IS NOT NULL AND shot_value IN (2,3) GROUP BY zone,shot_value ORDER BY zone,shot_value"), &target_args)?;
    Ok(
        json!({"version":"Atlas location baseline v1","first_year":year-3,"last_year":year-1,
        "minimum":MODEL_MINIMUM,"rows":model_locations(&training, &target)}),
    )
}

fn model_locations(training: &[Value], target: &[Value]) -> Records {
    target.iter().map(|row| {
        let supported = |sample: &&Value| sample["shot_value"] == row["shot_value"]
            && sample["attempts"].as_u64().unwrap_or(0) >= MODEL_MINIMUM;
        let zonal = training.iter().filter(supported).find(|sample| row["zone"] != "unlocated" && sample["zone"] == row["zone"]);
        let pooled = training.iter().filter(supported).find(|sample| sample["zone"].is_null());
        let sample = zonal.or(pooled);
        let attempts = row["attempts"].as_u64().unwrap_or(0);
        let makes = row["makes"].as_u64().unwrap_or(0);
        let value = row["shot_value"].as_u64().unwrap_or(0);
        let rate = sample.and_then(|sample| Some(sample["makes"].as_f64()? / sample["attempts"].as_f64()?));
        json!({"zone":row["zone"],"shot_value":value,"attempts":attempts,"makes":makes,"actual_points":makes*value,
            "expected_makes":rate.map(|p|p*attempts as f64),"expected_points":rate.map(|p|p*(attempts*value) as f64),
            "training_attempts":sample.map(|sample| &sample["attempts"]),"model":if zonal.is_some() {"Zone"} else if pooled.is_some() {"Shot value"} else {"Insufficient sample"}})
    }).collect()
}

fn tracking_splits(db: &Connection, request: &Value) -> AtlasResult<Value> {
    let season = request["season"].as_str().ok_or("Choose a season.")?;
    let stage = request["stage"].as_str().unwrap_or("Regular");
    let entity = request["entity"].as_str().unwrap_or("player");
    let selected = request["entity_id"].as_i64();
    let measure = request["measure"].as_str().unwrap_or("CatchShoot");
    let prefix = match measure {
        "CatchShoot" => "CATCH_SHOOT",
        "PullUpShot" => "PULL_UP",
        "Defense" => "DEF_RIM",
        _ => return Err("Choose a supported shooting measure.".into()),
    };
    let mut result = query(db, &format!("SELECT t.person_id,t.team_id,coalesce(p.display_name,d.display_name) AS name,d.display_name AS team_name,
        try_cast(t.stats->>'GP' AS BIGINT) AS games,try_cast(t.stats->>'{prefix}_FGA' AS BIGINT) AS attempts,
        try_cast(t.stats->>'{prefix}_FGM' AS BIGINT) AS makes,
        try_cast(t.stats->>'{prefix}_FG3M' AS BIGINT) AS threes,
        try_cast(t.stats->>'{prefix}_EFG_PCT' AS DOUBLE) AS effective_fg
        FROM core.fact_tracking_season t LEFT JOIN core.dim_person p USING(person_id) LEFT JOIN core.dim_team d USING(team_id)
        WHERE season_year=$1 AND season_type=$2 AND entity=$3 AND measure=$4
          AND ($5 IS NULL OR CASE WHEN $3='player' THEN person_id ELSE team_id END=$5)
        ORDER BY attempts DESC NULLS LAST,name,t.person_id,t.team_id"),
        &[text(season),text(stage),text(entity),text(measure),selected.map_or(Bind::Null,Bind::BigInt)])?;
    result.retain(|row| !row["attempts"].is_null());
    Ok(json!(result))
}

fn options(db: &Connection) -> AtlasResult<Value> {
    let seasons = query(
        db,
        "SELECT DISTINCT league,season_year,season_type FROM core.game_all_leagues ORDER BY season_year DESC,league,season_type",
        &[],
    )?;
    let teams = query(
        db,
        "SELECT team_id,display_name,abbreviation FROM core.dim_team WHERE display_name IS NOT NULL ORDER BY display_name,team_id",
        &[],
    )?;
    let sources = query(
        db,
        "SELECT attempt_source,count(*) AS attempts,count(DISTINCT game_id) AS games FROM core.field_goal_attempt GROUP BY 1 ORDER BY attempts DESC",
        &[],
    )?;
    Ok(json!({"seasons":seasons,"teams":teams,"sources":sources}))
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    match request["operation"].as_str() {
        Some("options") => options(db),
        Some("tracking_splits") => tracking_splits(db, &request),
        Some("tracking" | "validate_tracking" | "validate_shot_context") => {
            import::run(db, request)
        }
        Some("summary" | "evidence" | "expected" | "rankings") => {
            let operation = request["operation"].as_str().unwrap().to_owned();
            let scope: Scope = serde_json::from_value(request)?;
            scope.validate()?;
            match operation.as_str() {
                "summary" => summary(db, &scope),
                "evidence" => evidence(db, &scope),
                "rankings" => rankings(db, &scope),
                _ => expected(db, &scope),
            }
        }
        _ => Err("Choose a shooting or tracking operation.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn location_model_falls_back_without_using_target_results() {
        let training = vec![
            json!({"zone":"rim","shot_value":2,"attempts":200,"makes":150}),
            json!({"zone":"paint","shot_value":2,"attempts":50,"makes":20}),
            json!({"zone":null,"shot_value":2,"attempts":300,"makes":180}),
        ];
        let target = vec![
            json!({"zone":"rim","shot_value":2,"attempts":4,"makes":0}),
            json!({"zone":"paint","shot_value":2,"attempts":10,"makes":10}),
            json!({"zone":"above_break_three","shot_value":3,"attempts":12,"makes":12}),
        ];
        let modeled = model_locations(&training, &target);
        assert_eq!(modeled[0]["expected_points"], 6.0);
        assert_eq!(modeled[1]["expected_points"], 12.0);
        assert_eq!(modeled[1]["model"], "Shot value");
        assert!(modeled[2]["expected_points"].is_null());
    }
}
