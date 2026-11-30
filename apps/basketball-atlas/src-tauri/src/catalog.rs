use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, ident, query, text};

pub fn list(db: &Connection) -> AtlasResult<Value> {
    let guide: Value = serde_json::from_str(include_str!("catalog-map.json"))?;
    let entries = query(db, "
        SELECT table_name AS name, CASE table_type WHEN 'BASE TABLE' THEN 'Table' ELSE 'View' END AS kind,
               count(column_name) fields
        FROM information_schema.tables LEFT JOIN information_schema.columns
          USING(table_catalog, table_schema, table_name)
        WHERE table_schema='core' GROUP BY 1,2
        UNION ALL
        SELECT function_name, CASE function_type WHEN 'table_macro' THEN 'Table macro' ELSE 'Scalar macro' END, NULL
        FROM duckdb_functions() WHERE schema_name='core' AND NOT internal
        ORDER BY name
    ", &[])?;
    let mut result = Vec::new();
    for mut entry in entries {
        let name = entry["name"].as_str().unwrap_or_default();
        let item = &guide[name];
        let area = item["area"]
            .as_str()
            .unwrap_or("New warehouse objects")
            .to_owned();
        let use_case = item["use"].clone();
        entry["area"] = json!(area);
        entry["use"] = use_case;
        result.push(entry);
    }
    Ok(json!(result))
}

#[derive(Deserialize)]
pub struct PageRequest {
    pub name: String,
    pub offset: u32,
    pub column: String,
    pub filter: String,
    pub exact: bool,
    #[serde(default)]
    pub sort: String,
    #[serde(default)]
    pub descending: bool,
}

pub fn page(db: &Connection, request: &PageRequest) -> AtlasResult<Value> {
    let PageRequest {
        name,
        offset,
        column,
        filter,
        exact,
        sort,
        descending,
    } = request;
    let columns = query(db, "
        SELECT column_name AS name,data_type AS type,is_nullable='YES' AS nullable
        FROM information_schema.columns WHERE table_schema='core' AND table_name=$1 ORDER BY ordinal_position
    ", &[text(name)])?;
    if columns.is_empty() {
        return Err("Choose a published core table or view.".into());
    }
    let primary = query(db, "
        SELECT unnest(constraint_column_names) AS name
        FROM duckdb_constraints() WHERE schema_name='core' AND table_name=$1 AND constraint_type='PRIMARY KEY'
    ", &[text(name)])?;
    let mut args = Vec::new();
    let predicate = if filter.is_empty() {
        String::new()
    } else {
        if !columns.iter().any(|c| c["name"] == column.as_str()) {
            return Err("Choose a field from this relation.".into());
        }
        args.push(text(&filter.chars().take(512).collect::<String>()));
        let field = ident(column);
        let lookup = match column.as_str() {
            "person_id" | "off_player_id" | "def_player_id" => {
                Some(("dim_person", "person_id", "display_name"))
            }
            "team_id" | "home_team_id" | "away_team_id" => {
                Some(("dim_team", "team_id", "display_name"))
            }
            _ => None,
        };
        if let Some((dimension, key, label)) = lookup
            && !filter.bytes().all(|byte| byte.is_ascii_digit())
        {
            format!(
                "WHERE EXISTS (SELECT 1 FROM core.{dimension} names WHERE names.{key}=item.{field}
                AND contains(lower(strip_accents(names.{label})),lower(strip_accents(?))))"
            )
        } else if *exact {
            format!("WHERE cast({field} AS VARCHAR) = ?")
        } else {
            format!("WHERE contains(lower(cast({field} AS VARCHAR)), lower(?))")
        }
    };
    args.push(Bind::BigInt(i64::from(*offset)));
    let order_by = if primary.is_empty() {
        "ALL".to_owned()
    } else {
        primary
            .iter()
            .flat_map(|value| value["name"].as_str())
            .map(ident)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let relation = ident(name);
    let order_by = if sort.is_empty() {
        order_by
    } else {
        if !columns.iter().any(|column| column["name"] == sort.as_str()) {
            return Err("Choose a sort option offered for this result.".into());
        }
        let direction = if *descending { "DESC" } else { "ASC" };
        let ties = if order_by == "ALL" {
            columns
                .iter()
                .flat_map(|field| field["name"].as_str())
                .map(ident)
                .collect::<Vec<_>>()
                .join(", ")
        } else {
            order_by
        };
        format!("{} {direction} NULLS LAST, {ties}", ident(sort))
    };
    let sql = format!(
        "SELECT * FROM core.{relation} item {predicate} ORDER BY {order_by} LIMIT 51 OFFSET ?"
    );
    let mut rows = query(db, &sql, &args)?;
    let more = rows.len() > 50;
    rows.truncate(50);
    Ok(json!({"columns":columns,"rows":rows,"more":more,"primary":primary}))
}

pub fn with_labels(db: &Connection, mut result: Value) -> AtlasResult<Value> {
    use std::collections::{HashMap, HashSet};

    let Some(rows) = result["rows"].as_array_mut() else {
        return Ok(result);
    };
    let groups = [
        (
            &["person_id", "off_player_id", "def_player_id"][..],
            "dim_person",
            "person_id",
            "display_name",
        ),
        (
            &["team_id", "home_team_id", "away_team_id", "winner_team_id"][..],
            "dim_team",
            "team_id",
            "display_name",
        ),
        (
            &["official_id"][..],
            "dim_official",
            "official_id",
            "concat_ws(' ',first_name,last_name)",
        ),
    ];
    for (fields, relation, identity, label) in groups {
        let ids = rows
            .iter()
            .flat_map(|row| fields.iter().filter_map(|field| row[*field].as_str()))
            .filter(|id| !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit()))
            .collect::<HashSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
            .join(",");
        if ids.is_empty() {
            continue;
        }
        let named = query(db, &format!("SELECT {identity}::VARCHAR AS entity_id,{label} AS label
            FROM core.{relation} WHERE {identity} IN (SELECT try_cast(unnest(str_split($1, ',')) AS BIGINT))"), &[text(&ids)])?;
        let lookup = named
            .iter()
            .filter_map(|row| Some((row["entity_id"].as_str()?, row["label"].as_str()?)))
            .collect::<HashMap<_, _>>();
        for row in rows.iter_mut() {
            for field in fields {
                if let Some(label) = row[*field].as_str().and_then(|id| lookup.get(id)) {
                    if row.get("labels").is_none() {
                        row["labels"] = json!({});
                    }
                    row["labels"][*field] = json!(label);
                }
            }
        }
    }
    Ok(result)
}

pub fn evaluate(db: &Connection, name: &str, inputs: &[String]) -> AtlasResult<Value> {
    let sql = match (name, inputs.len()) {
        ("pregame_fixture_at", 2) => {
            "SELECT * FROM core.pregame_fixture_at($1, cast($2 AS TIMESTAMPTZ)) LIMIT 250"
        }
        ("roster_at", 2) => "SELECT * FROM core.roster_at($1, cast($2 AS TIMESTAMPTZ)) LIMIT 250",
        ("injury_report_at", 2) => {
            "SELECT * FROM core.injury_report_at($1, cast($2 AS TIMESTAMPTZ)) LIMIT 250"
        }
        ("injury_name_key", 1) => "SELECT core.injury_name_key($1) result",
        ("injury_printed_name_key", 1) => "SELECT core.injury_printed_name_key($1) result",
        ("injury_team_code", 1) => "SELECT core.injury_team_code($1) result",
        ("injury_team_id", 3) => {
            "SELECT core.injury_team_id($1,cast($2 AS BIGINT),cast($3 AS BIGINT)) result"
        }
        _ => return Err("Provide all inputs for a supported core routine.".into()),
    };
    if inputs.iter().any(|input| input.len() > 512) {
        return Err("Macro inputs must be 512 characters or shorter.".into());
    }
    if name.ends_with("_at") && chrono::DateTime::parse_from_rfc3339(&inputs[1]).is_err() {
        return Err("Use an ISO 8601 cutoff with a timezone offset.".into());
    }
    Ok(json!(query(
        db,
        sql,
        &inputs.iter().map(|s| text(s)).collect::<Vec<_>>()
    )?))
}
