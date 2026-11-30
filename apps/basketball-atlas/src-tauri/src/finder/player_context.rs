use duckdb::{Connection, types::Value as Bind};
use serde::{Deserialize, Serialize};

use crate::db::{AtlasResult, text};

use super::entity;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub(super) struct PlayerContext {
    draft_school: String,
    draft_year: String,
    draft_round: String,
    draft_pick: String,
    draft_team: String,
    min_age: String,
    max_age: String,
    birthday: String,
    player_role: String,
    bio_position: String,
    min_height: String,
    max_height: String,
}

impl PlayerContext {
    pub(super) fn is_active(&self) -> bool {
        [
            &self.draft_school,
            &self.draft_year,
            &self.draft_round,
            &self.draft_pick,
            &self.draft_team,
            &self.min_age,
            &self.max_age,
            &self.birthday,
            &self.player_role,
            &self.bio_position,
            &self.min_height,
            &self.max_height,
        ]
        .iter()
        .any(|value| !value.trim().is_empty())
    }

    pub(super) fn validate(&self, subject: &str, mode: &str) -> AtlasResult<()> {
        if self.is_active()
            && (subject != "player"
                || !matches!(
                    mode,
                    "games" | "counts" | "records" | "totals" | "leaders" | "season_counts"
                ))
        {
            return Err(
                "Use player context filters in a full-game or season player search.".into(),
            );
        }
        if !matches!(self.birthday.as_str(), "" | "on")
            || !matches!(self.player_role.as_str(), "" | "starter" | "reserve")
        {
            return Err("Choose a supported birthday or lineup-role filter.".into());
        }
        super::choice(&self.bio_position, &["", "guard", "forward", "center"])?;
        Ok(())
    }

    // This fragment runs where sides, player boxes and the person dimension
    // are already joined as s, b and p, respectively.
    pub(super) fn predicate(&self, db: &Connection, args: &mut Vec<Bind>) -> AtlasResult<String> {
        if !self.is_active() {
            return Ok(String::new());
        }
        let min_age = number(&self.min_age, "minimum age", 0)?;
        let max_age = number(&self.max_age, "maximum age", 0)?;
        if matches!((min_age, max_age), (Some(min), Some(max)) if min > max) {
            return Err("Minimum age must not exceed maximum age.".into());
        }

        let mut predicates = Vec::new();
        let min_height = number(&self.min_height, "minimum listed height", 1)?;
        let max_height = number(&self.max_height, "maximum listed height", 1)?;
        if matches!((min_height, max_height), (Some(min), Some(max)) if min > max) {
            return Err("Minimum listed height must not exceed maximum listed height.".into());
        }
        let mut bio = Vec::new();
        if !self.bio_position.is_empty() {
            let param = bind(args, text(&self.bio_position));
            bio.push(format!("list_contains(regexp_split_to_array(lower(bio.position),'[^a-z]+'),{param}::VARCHAR)"));
        }
        if min_height.is_some() || max_height.is_some() {
            let feet = "try_cast(split_part(bio.height,'-',1) AS INTEGER)";
            let inches = "try_cast(split_part(bio.height,'-',2) AS INTEGER)";
            bio.push(format!(
                "regexp_full_match(bio.height,'[0-9]+-[0-9]+') AND {inches} BETWEEN 0 AND 11"
            ));
            for (value, operator) in [(min_height, ">="), (max_height, "<=")] {
                if let Some(value) = value {
                    let param = bind(args, Bind::BigInt(value));
                    bio.push(format!(
                        "({feet} * 12 + {inches}) {operator} {param}::BIGINT"
                    ));
                }
            }
        }
        if !bio.is_empty() {
            predicates.push(format!(
                "EXISTS (SELECT 1 FROM raw.common_player_info bio
                WHERE try_cast(bio.person_id AS BIGINT)=b.person_id AND {})",
                bio.join(" AND ")
            ));
        }
        let mut draft = Vec::new();
        for (raw, label, minimum, column) in [
            (&self.draft_year, "draft year", 1, "draft_year"),
            (&self.draft_round, "draft round", 1, "round_number"),
            (&self.draft_pick, "overall draft pick", 1, "overall_pick"),
        ] {
            if let Some(value) = number(raw, label, minimum)? {
                let param = bind(args, Bind::BigInt(value));
                draft.push(format!("d.{column} = {param}::BIGINT"));
            }
        }
        if let Some(team_id) = entity(db, &self.draft_team, false)? {
            let param = bind(args, Bind::BigInt(team_id));
            draft.push(format!("d.team_id = {param}::BIGINT"));
        }
        if !self.draft_school.trim().is_empty() {
            let param = bind(args, text(self.draft_school.trim()));
            draft.push(format!(
                "d.organization_type IN ('College', 'College/University')
                 AND lower(strip_accents(trim(d.organization))) =
                     lower(strip_accents({param}::VARCHAR))"
            ));
        }
        if !draft.is_empty() {
            // Historical players can have more than one draft record. All the
            // requested attributes must match a single selection.
            predicates.push(format!(
                "EXISTS (
                    SELECT 1 FROM core.fact_draft_pick d
                    WHERE d.person_id = b.person_id AND {}
                 )",
                draft.join(" AND ")
            ));
        }

        let age = "(date_diff('year', p.birth_date, s.game_date) -
            ((month(s.game_date), day(s.game_date)) <
             (month(p.birth_date), day(p.birth_date)))::INTEGER)";
        for (value, operator) in [(min_age, ">="), (max_age, "<=")] {
            if let Some(value) = value {
                let param = bind(args, Bind::BigInt(value));
                predicates.push(format!("{age} {operator} {param}::BIGINT"));
            }
        }
        if self.birthday == "on" {
            predicates.push(
                "month(s.game_date) = month(p.birth_date)
                 AND day(s.game_date) = day(p.birth_date)"
                    .into(),
            );
        }
        if min_age.is_some() || max_age.is_some() || self.birthday == "on" {
            predicates.push("p.birth_date <= s.game_date".into());
        }
        if min_age.is_some()
            || max_age.is_some()
            || !self.birthday.is_empty()
            || !self.player_role.is_empty()
        {
            predicates.push("b.participation = 'played'".into());
        }

        if !self.player_role.is_empty() {
            let membership = if self.player_role == "starter" {
                "1"
            } else {
                "0"
            };
            predicates.push(format!(
                "EXISTS (
                    SELECT 1 FROM core.fact_starting_lineup l
                    WHERE l.game_id = s.game_id AND l.team_id = s.team_id
                    GROUP BY l.game_id, l.team_id
                    HAVING count(DISTINCT l.person_id) = 5
                      AND count(*) FILTER (WHERE l.source IS NULL OR l.source = 'pbp_inferred') = 0
                      AND count(*) FILTER (WHERE l.person_id = b.person_id) = {membership}
                 )"
            ));
        }

        Ok(format!(" AND {}", predicates.join(" AND ")))
    }
}

fn number(raw: &str, label: &str, minimum: i64) -> AtlasResult<Option<i64>> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let value = raw
        .parse::<i64>()
        .map_err(|_| format!("Use a whole number for {label}."))?;
    if value < minimum {
        return Err(format!("The {label} must be at least {minimum}.").into());
    }
    Ok(Some(value))
}

fn bind(args: &mut Vec<Bind>, value: Bind) -> String {
    args.push(value);
    format!("${}", args.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::query;

    fn fixture() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE SCHEMA core;
             CREATE TABLE core.fact_draft_pick (person_id BIGINT, draft_year SMALLINT,
                 round_number SMALLINT, overall_pick SMALLINT, team_id BIGINT,
                 organization VARCHAR, organization_type VARCHAR);
             CREATE TABLE core.dim_team (team_id BIGINT, display_name VARCHAR, abbreviation VARCHAR);
             CREATE TABLE core.team_source_id (team_id BIGINT, team_name VARCHAR);
             CREATE TABLE core.fact_starting_lineup (
                 game_id VARCHAR, team_id BIGINT, person_id BIGINT, source VARCHAR);
             CREATE TABLE person (person_id BIGINT, birth_date DATE);
             CREATE TABLE appearances (game_id VARCHAR, game_date DATE, team_id BIGINT,
                 person_id BIGINT, participation VARCHAR);
             INSERT INTO core.dim_team VALUES (20, 'Boston Celtics', 'BOS');
             INSERT INTO core.fact_draft_pick VALUES
                (1, 2010, 2, 31, 10, 'Kentucky', 'College'),
                (1, 2012, 1, 1, 20, 'UCLA', 'College/University'),
                (2, 2012, 1, 1, 20, 'Kentucky', 'College/University'),
                (3, 2012, 1, 1, 20, 'Kentucky', 'High School');
             INSERT INTO person VALUES (1, '1999-02-28'), (2, '1999-02-28'),
                (3, '1999-02-28'), (6, '2000-02-29'), (7, NULL);
             INSERT INTO appearances VALUES
                ('A', '2024-02-27', 20, 1, 'played'),
                ('B', '2024-02-28', 20, 2, 'played'),
                ('B', '2024-02-28', 20, 3, 'dnp'),
                ('B', '2024-02-28', 20, 6, 'played'),
                ('B', '2024-02-28', 20, 7, 'played'),
                ('C', '2024-02-29', 20, 6, 'played'),
                ('D', '2024-03-01', 20, 6, 'played'),
                ('E', '2024-03-02', 20, 6, 'played');
             INSERT INTO core.fact_starting_lineup
                SELECT 'B', 20, id, 'observed' FROM range(1,6) t(id)
                UNION ALL SELECT 'C', 20, id, 'observed' FROM range(1,5) t(id)
                UNION ALL SELECT 'D', 20, id, 'pbp_inferred' FROM range(1,6) t(id)
                UNION ALL SELECT 'E', 20, id, 'observed' FROM range(1,7) t(id);",
        ).unwrap();
        db
    }

    fn matched(db: &Connection, context: PlayerContext) -> Vec<(String, i64)> {
        let mut args = Vec::new();
        context.validate("player", "games").unwrap();
        let where_clause = context.predicate(db, &mut args).unwrap();
        query(
            db,
            &format!(
                "SELECT s.game_id, b.person_id AS player FROM appearances s
                 JOIN appearances b USING (game_id, person_id)
                 JOIN person p USING (person_id) WHERE true {where_clause}
                 ORDER BY 1, 2"
            ),
            &args,
        )
        .unwrap()
        .into_iter()
        .map(|row| {
            (
                row["game_id"].as_str().unwrap().into(),
                row["player"].as_i64().unwrap(),
            )
        })
        .collect()
    }

    #[test]
    fn draft_conditions_match_one_college_pick() {
        let db = fixture();
        let context = PlayerContext {
            draft_school: " kentucky ".into(),
            draft_year: "2012".into(),
            draft_round: "1".into(),
            draft_pick: "1".into(),
            draft_team: "BOS".into(),
            ..Default::default()
        };
        assert_eq!(matched(&db, context), [("B".into(), 2)]);
    }

    #[test]
    fn role_requires_a_complete_recorded_lineup_and_known_play() {
        let db = fixture();
        let starter = PlayerContext {
            player_role: "starter".into(),
            ..Default::default()
        };
        let reserve = PlayerContext {
            player_role: "reserve".into(),
            ..Default::default()
        };
        assert_eq!(matched(&db, starter), [("B".into(), 2)]);
        assert_eq!(matched(&db, reserve), [("B".into(), 6), ("B".into(), 7)]);
    }

    #[test]
    fn age_uses_birthdays_and_requires_a_known_birth_date_and_appearance() {
        let db = fixture();
        let at_24 = PlayerContext {
            min_age: "24".into(),
            max_age: "24".into(),
            ..Default::default()
        };
        assert_eq!(
            matched(&db, at_24),
            [
                ("A".into(), 1),
                ("C".into(), 6),
                ("D".into(), 6),
                ("E".into(), 6)
            ]
        );
        let birthdays = PlayerContext {
            birthday: "on".into(),
            ..Default::default()
        };
        assert_eq!(matched(&db, birthdays), [("B".into(), 2), ("C".into(), 6)]);
    }
}
