use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, ident, query, text};

#[derive(Deserialize)]
pub struct Cohort {
    pub mode: String,
    pub year: String,
    pub stage: String,
    pub entity: String,
    pub measure: String,
    pub x: String,
    pub y: String,
    pub min_sample: u32,
    pub min_x: Option<f64>,
    pub person: String,
}

pub fn index(db: &Connection) -> AtlasResult<Value> {
    let tracking = query(
        db,
        "SELECT DISTINCT season_year, season_type, entity, measure, kind
        FROM core.fact_tracking_season ORDER BY season_year DESC, season_type,entity,measure",
        &[],
    )?;
    let estimated = query(
        db,
        "SELECT DISTINCT season_year FROM core.fact_player_season_estimated ORDER BY season_year DESC",
        &[],
    )?;
    let matchup = query(
        db,
        "SELECT DISTINCT season_id,matchup_type FROM core.fact_season_matchup ORDER BY season_id DESC,matchup_type",
        &[],
    )?;
    Ok(json!({"tracking":tracking,"estimated":estimated,"matchup":matchup}))
}

fn projection(mode: &str) -> AtlasResult<(&'static str, &'static str)> {
    match mode {
        "tracking" => Ok(("fact_tracking_season", "GP")),
        "estimated" => Ok(("fact_player_season_estimated", "gp")),
        "matchup" => Ok(("fact_season_matchup", "matchup_fga")),
        _ => Err("Choose a supported analysis mode.".into()),
    }
}

fn track_args(cohort: &Cohort) -> [Bind; 4] {
    [
        text(&cohort.year),
        text(&cohort.stage),
        text(&cohort.entity),
        text(&cohort.measure),
    ]
}

pub fn fields(db: &Connection, cohort: &Cohort) -> AtlasResult<Value> {
    let (relation, _) = projection(&cohort.mode)?;
    let values = if cohort.mode == "tracking" {
        query(
            db,
            "
          WITH scoped AS (
            SELECT stats FROM core.fact_tracking_season
            WHERE season_year=$1 AND season_type=$2 AND entity=$3 AND measure=$4
          ), entries AS (
            SELECT j.key AS name, j.type AS type FROM scoped, LATERAL json_each(stats) j
          )
          SELECT name,count(*) observed FROM entries
          WHERE type IN ('INTEGER','UINTEGER','BIGINT','UBIGINT','DOUBLE')
                AND NOT ends_with(name,'_ID') AND NOT ends_with(name,'_YEAR')
          GROUP BY name ORDER BY name
        ",
            &track_args(cohort),
        )?
    } else {
        query(db, "
          SELECT column_name AS name, data_type AS type FROM information_schema.columns
          WHERE table_schema='core' AND table_name=$1 AND data_type IN ('BIGINT','INTEGER','DOUBLE','FLOAT','SMALLINT')
            AND NOT ends_with(column_name,'_id') ORDER BY name
        ", &[text(relation)])?
    };
    Ok(json!(values))
}

pub fn compare(db: &Connection, cohort: &Cohort) -> AtlasResult<Value> {
    let allowed = fields(db, cohort)?;
    let legal = |field: &str| {
        allowed
            .as_array()
            .is_some_and(|items| items.iter().any(|row| row["name"] == field))
    };
    if !legal(&cohort.x) || !legal(&cohort.y) {
        return Err("Choose numeric fields from this observation group.".into());
    }
    let (relation, sample) = projection(&cohort.mode)?;
    let (prefix, mut args) = match cohort.mode.as_str() {
        "tracking" => {
            let mut params = track_args(cohort).to_vec();
            params.extend([text(&cohort.x),text(&cohort.y),text(sample)]);
            (format!("SELECT t.*, coalesce(p.display_name,d.display_name) label, d.display_name team_name,
                try_cast(json_extract_string(t.stats,concat('$.',to_json($5))) AS DOUBLE) x,
                try_cast(json_extract_string(t.stats,concat('$.',to_json($6))) AS DOUBLE) y,
                try_cast(json_extract_string(t.stats,concat('$.',to_json($7))) AS DOUBLE) sample
                FROM core.{relation} t LEFT JOIN core.dim_person p USING(person_id) LEFT JOIN core.dim_team d USING(team_id)
                WHERE season_year=$1 AND season_type=$2 AND entity=$3 AND measure=$4"),params)
        }
        "estimated" => (format!("SELECT e.*, p.display_name label, t.display_name team_name,
                try_cast({} AS DOUBLE) x,try_cast({} AS DOUBLE) y,try_cast(e.gp AS DOUBLE) sample
                FROM core.{relation} e LEFT JOIN core.dim_person p USING(person_id) LEFT JOIN core.dim_team t USING(team_id)
                WHERE season_year=$1",ident(&cohort.x),ident(&cohort.y)),vec![text(&cohort.year)]),
        _ => {
            let metric = |field: &str| {
                if field == "matchup_fg_pct" || field == "matchup_fg3_pct" {
                    let attempts = if field == "matchup_fg_pct" { "matchup_fga" } else { "matchup_fg3a" };
                    format!("CASE WHEN m.{attempts}>0 THEN try_cast(m.{} AS DOUBLE) END",ident(field))
                } else {
                    format!("try_cast(m.{} AS DOUBLE)",ident(field))
                }
            };
            (format!("SELECT m.*,concat_ws(' vs ',o.display_name,d.display_name) label,
                o.display_name offense_name,d.display_name defender_name,
                {} x,{} y,try_cast(m.matchup_fga AS DOUBLE) sample
                FROM core.{relation} m LEFT JOIN core.dim_person o ON o.person_id=m.off_player_id
                LEFT JOIN core.dim_person d ON d.person_id=m.def_player_id
                WHERE season_id=$1 AND matchup_type=$2 AND
                  ($3='' OR try_cast($3 AS BIGINT) IN (m.off_player_id,m.def_player_id))",
                metric(&cohort.x),metric(&cohort.y)),vec![text(&cohort.year),text(&cohort.stage),text(&cohort.person)])
        }
    };
    let sample_bind = format!("{}{}", '$', args.len() + 1);
    let x_bind = format!("{}{}", '$', args.len() + 2);
    args.extend([
        Bind::BigInt(i64::from(cohort.min_sample)),
        cohort.min_x.map_or(Bind::Null, Bind::Double),
    ]);
    let eligible = format!(
        "isfinite(x) AND isfinite(y) AND ({sample_bind}=0 OR sample>={sample_bind}) AND ({x_bind}::DOUBLE IS NULL OR x>={x_bind}::DOUBLE)"
    );
    let summary = query(db, &format!("WITH selected AS ({prefix})
        SELECT count(*) observed,count_if({eligible}) eligible,avg(y) FILTER (WHERE {eligible}) average_y,
               sum(x) FILTER (WHERE {eligible}) total_x,sum(y) FILTER (WHERE {eligible}) total_y FROM selected"), &args)?;
    let rows = query(db, &format!("WITH selected AS ({prefix})
        SELECT * FROM selected WHERE {eligible} ORDER BY sample DESC NULLS LAST,label,x,y LIMIT 3500"), &args)?;
    Ok(json!({"rows":rows,"summary":summary.first(),"relation":relation}))
}
