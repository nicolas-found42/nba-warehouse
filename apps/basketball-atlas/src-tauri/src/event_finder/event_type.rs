use duckdb::Connection;

use crate::db::{AtlasResult, ident, query};

const TURNOVER: &str = "(e.action_kind = 'turnover' OR ends_with(e.action_kind, '_turnover')
    OR e.action_kind IN ('traveling', 'palming', 'double_dribble', 'backcourt_violation'))";
const REBOUND: &str = "(e.action_kind IN ('rebound', 'offensive_rebound', 'defensive_rebound'))";
const FREE_THROW_MADE: &str =
    "regexp_matches(coalesce(e.description,''), '(?i)(\\([0-9]+ pts\\)|\\bmakes?\\b|\\bmade\\b)')
    AND NOT regexp_matches(coalesce(e.description,''), '(?i)\\bmiss(es|ed)?\\b')";
const FREE_THROW_MISSED: &str =
    "regexp_matches(coalesce(e.description,''), '(?i)\\bmiss(es|ed)?\\b')";
const ADMINISTRATIVE_THROW: &str =
    "regexp_matches(concat_ws(' ', e.source_action, e.source_subtype, e.description),
    '(?i)technical|defensive[ -]3[ -]second|take foul|clear path|flagrant|away[ -]from[ -]play')";

pub(super) fn candidates(db: &Connection, kind: &str) -> AtlasResult<String> {
    let condition = match kind {
        "" => "true",
        "field_goal" => "e.action_kind = 'field_goal'",
        "made_field_goal" => "e.action_kind = 'field_goal' AND e.shot_made IS TRUE",
        "missed_field_goal" => "e.action_kind = 'field_goal' AND e.shot_made IS FALSE",
        "two_point_attempt" => "e.action_kind = 'field_goal' AND e.field_goal_value = 2",
        "made_two_pointer" => {
            "e.action_kind = 'field_goal' AND e.field_goal_value = 2 AND e.shot_made IS TRUE"
        }
        "missed_two_pointer" => {
            "e.action_kind = 'field_goal' AND e.field_goal_value = 2 AND e.shot_made IS FALSE"
        }
        "three_point_attempt" => "e.action_kind = 'field_goal' AND e.field_goal_value = 3",
        "made_three_pointer" => {
            "e.action_kind = 'field_goal' AND e.field_goal_value = 3 AND e.shot_made IS TRUE"
        }
        "missed_three_pointer" => {
            "e.action_kind = 'field_goal' AND e.field_goal_value = 3 AND e.shot_made IS FALSE"
        }
        "free_throw" => "e.action_kind = 'free_throw'",
        "made_free_throw" => {
            return Ok(ordinary(&format!(
                "e.action_kind = 'free_throw' AND {FREE_THROW_MADE}"
            )));
        }
        "missed_free_throw" => {
            return Ok(ordinary(&format!(
                "e.action_kind = 'free_throw' AND {FREE_THROW_MISSED}"
            )));
        }
        "rebound" => REBOUND,
        "offensive_rebound" | "defensive_rebound" => return Ok(rebounds(kind)),
        "assist" | "credited_steal" | "credited_block" => return credits(db, kind),
        "steal" => "e.action_kind = 'steal'",
        "block" => "e.action_kind = 'block'",
        "turnover" => TURNOVER,
        "offensive_foul" => return Ok(offensive_fouls()),
        "bad_pass" => return Ok(turnover_type("bad[ _-]+pass|stolen[ _-]+pass")),
        "lost_ball" => return Ok(turnover_type("lost[ _-]+ball")),
        "traveling" => return Ok(turnover_type("travel(l?ing|s)?")),
        "palming" => return Ok(turnover_type("palming|carrying")),
        "double_dribble" => return Ok(turnover_type("double[ _-]+dribbl")),
        "and_one_opportunity" => return Ok(and_one(None, false)),
        "and_one_converted" => return Ok(and_one(None, true)),
        "and_one_opportunity_3" => return Ok(and_one(Some(2), false)),
        "and_one_converted_3" => return Ok(and_one(Some(2), true)),
        "and_one_opportunity_4" => return Ok(and_one(Some(3), false)),
        "and_one_converted_4" => return Ok(and_one(Some(3), true)),
        "foul" => {
            "regexp_matches(e.action_kind, '(^|_)foul(_|$)') AND NOT ends_with(e.action_kind, '_turnover')"
        }
        "substitution" => "e.action_kind = 'substitution'",
        "timeout" => {
            "e.action_kind IN ('timeout', 'full_timeout', 'short_timeout', 'official_timeout', 'official_time_out')"
        }
        "violation" => "e.action_kind = 'violation'",
        "jump_ball" => "e.action_kind IN ('jump_ball', 'jumpball')",
        _ => return Err("Choose a supported event type.".into()),
    };
    Ok(ordinary(condition))
}

fn ordinary(condition: &str) -> String {
    format!(
        "SELECT e.*, e.person_id AS event_person_id, e.team_id AS event_team_id
        FROM core.fact_play_event e SEMI JOIN fixtures USING (game_id) WHERE {condition}"
    )
}

fn turnover_type(pattern: &str) -> String {
    ordinary(&format!(
        "{TURNOVER} AND regexp_matches(concat_ws(' ', e.action_kind, e.source_subtype, e.description), '(?i)\\b({pattern})')"
    ))
}

fn offensive_fouls() -> String {
    // Feeds may publish the same foul as a foul row and a turnover row.
    // Keep the turnover in that case, which is the Event Finder category.
    let typed_foul = "e.action_kind IN ('offensive_foul', 'offensive_charge')
        OR e.action_kind = 'foul' AND regexp_matches(concat_ws(' ', e.source_subtype, e.description),
            '(?i)\\boff(ensive)?[ ._-]+(charg(e|ing)|foul)\\b|\\boffensive\\b')";
    let turnover_foul =
        "regexp_matches(concat_ws(' ', e.action_kind, e.source_subtype, e.description),
        '(?i)foul|\\bcharg(e|ing)\\b')";
    let primary = format!("{TURNOVER} AND {turnover_foul}");
    let backups = format!(
        "({typed_foul}) AND NOT EXISTS (
        SELECT 1 FROM turnovers t WHERE t.game_id=e.game_id AND t.period=e.period
          AND t.seconds_remaining=e.seconds_remaining AND t.team_id=e.team_id
          AND (t.person_id IS NULL OR e.person_id IS NULL OR t.person_id=e.person_id))"
    );
    format!(
        "WITH turnovers AS ({})
        SELECT * FROM turnovers UNION ALL {}",
        ordinary(&primary),
        ordinary(&backups)
    )
}

fn rebounds(kind: &str) -> String {
    let offensive = if kind == "offensive_rebound" {
        "e.team_id = prior.team_id"
    } else {
        "e.team_id <> prior.team_id"
    };
    let direction = if kind == "offensive_rebound" {
        "offensive"
    } else {
        "defensive"
    };
    let rebounds = ordinary(REBOUND);
    // A team or a player can rebound a miss. A later rebound can follow a
    // different event, so use the previous action that could end the sequence.
    format!("WITH rebounds AS (
        SELECT e.*, CASE
            WHEN e.action_kind='offensive_rebound' OR lower(e.source_subtype)='offensive'
              OR regexp_matches(e.description, '(?i)\\boffensive rebound\\b') THEN 'offensive'
            WHEN e.action_kind='defensive_rebound' OR lower(e.source_subtype)='defensive'
              OR regexp_matches(e.description, '(?i)\\bdefensive rebound\\b') THEN 'defensive'
          END AS direction
        FROM ({rebounds}) e
    ), boundaries AS (
        SELECT e.game_id, e.action_number, e.period, e.team_id,
            (e.action_kind = 'field_goal' AND e.shot_made IS FALSE OR
             e.action_kind = 'free_throw' AND ({FREE_THROW_MISSED}) AND NOT ({ADMINISTRATIVE_THROW})) AS miss
        FROM core.fact_play_event e SEMI JOIN fixtures USING (game_id)
        WHERE e.action_kind IN ('field_goal','free_throw','jump_ball','jumpball')
           OR {TURNOVER} OR {REBOUND}
    )
    SELECT e.* EXCLUDE(direction) FROM rebounds e WHERE direction = '{direction}'
    UNION ALL
    SELECT e.* EXCLUDE(direction) FROM (SELECT * FROM rebounds WHERE direction IS NULL
        AND actor_kind = 'person' AND team_id IS NOT NULL
        AND NOT regexp_matches(coalesce(source_subtype,''), '(?i)dead.ball')) e
    ASOF JOIN boundaries prior ON e.game_id=prior.game_id AND e.period=prior.period AND e.action_number > prior.action_number
    WHERE prior.miss AND {offensive}")
}

fn espn_credits(db: &Connection, role: &str) -> AtlasResult<String> {
    let receipts = query(
        db,
        "SELECT p.table_name AS plays, r.table_name AS roster
         FROM information_schema.tables p JOIN information_schema.tables r
           ON p.table_catalog=r.table_catalog AND p.table_schema=r.table_schema
           AND r.table_name=replace(p.table_name,'__play_source','__player_source')
         WHERE p.table_schema='audit' AND regexp_full_match(p.table_name,'season_[0-9]{4}__play_source')
         ORDER BY p.table_name",
        &[],
    )?;
    let mut sources = Vec::new();
    for receipt in receipts {
        let (Some(plays), Some(roster)) = (receipt["plays"].as_str(), receipt["roster"].as_str())
        else {
            continue;
        };
        let (plays, roster) = (ident(plays), ident(roster));
        sources.push(format!(
            "SELECT p.game_id,p.action_number,p.period,p.type_text,p.source_description,min(r.person_id) AS person_id
              FROM audit.{plays} p SEMI JOIN fixtures USING (game_id)
              JOIN audit.{roster} r ON r.game_id=p.game_id AND r.espn_athlete_id=p.athlete_id_2
              WHERE NOT r.did_not_play AND regexp_matches(p.source_description, '(?i)\\b{role}s?\\b')
              GROUP BY p.game_id,p.action_number,p.period,p.type_text,p.source_description
              HAVING count(DISTINCT r.person_id)=1"
        ));
    }
    if sources.is_empty() {
        return Ok("SELECT NULL::VARCHAR AS game_id, NULL::INTEGER AS action_number, NULL::INTEGER AS period,
            NULL::VARCHAR AS type_text, NULL::VARCHAR AS source_description, NULL::BIGINT AS person_id WHERE false".into());
    }
    Ok(sources.join(" UNION ALL "))
}

fn credits(db: &Connection, kind: &str) -> AtlasResult<String> {
    let (native, archive, condition, type_code, actor) = match kind {
        "assist" => (
            "assist_player_id",
            "player2_id",
            "e.action_kind = 'field_goal' AND e.shot_made IS TRUE",
            1,
            "assist",
        ),
        "credited_steal" => ("steal_player_id", "player2_id", TURNOVER, 5, "steal"),
        _ => (
            "block_player_id",
            "player3_id",
            "e.action_kind = 'field_goal' AND e.shot_made IS FALSE",
            2,
            "block",
        ),
    };
    let side = if kind == "assist" { "=" } else { "<>" };
    let explicit = ordinary(&format!(
        "e.action_kind = '{actor}' AND e.person_id IS NOT NULL"
    ));
    let espn = espn_credits(db, actor)?;
    Ok(format!("WITH explicit AS ({explicit}), espn AS ({espn}), credit AS (
        SELECT e.*, coalesce(nullif(native.{native},0), nullif(old.{archive},0), espn.person_id) AS credited_person_id
        FROM core.fact_play_event e SEMI JOIN fixtures USING (game_id)
        LEFT JOIN raw.fact_pbp_events native ON native.game_id=e.game_id AND native.action_number=e.action_number
            AND native.period=e.period AND native.clock=e.clock_iso AND native.action_type=e.source_action
            AND native.description IS NOT DISTINCT FROM e.description
        LEFT JOIN raw.fact_play_by_play old ON old.game_id=e.game_id AND old.event_num=e.action_number
            AND old.period=e.period AND old.event_msg_type={type_code}
            AND ltrim(old.pc_time_string,'0')=ltrim(replace(replace(replace(e.clock_iso,'PT',''),'M',':'),'S',''),'0')
            AND e.description IN (old.home_description,old.visitor_description,old.neutral_description)
        LEFT JOIN espn ON espn.game_id=e.game_id AND espn.action_number=e.action_number
            AND espn.period=e.period AND espn.type_text=e.source_action
            AND espn.source_description=e.description
        WHERE {condition}
    )
    SELECT * FROM explicit
    UNION ALL
    SELECT DISTINCT e.* EXCLUDE(credited_person_id), e.credited_person_id AS event_person_id, box.team_id AS event_team_id
    FROM credit e JOIN core.fact_player_game_stats box ON box.game_id=e.game_id AND box.person_id=e.credited_person_id
    WHERE box.team_id {side} e.team_id AND e.person_id IS DISTINCT FROM e.credited_person_id
      AND NOT EXISTS (
          SELECT 1 FROM explicit x WHERE x.game_id=e.game_id AND x.period=e.period AND x.person_id=e.credited_person_id
            AND abs(x.action_number-e.action_number) <= 12 AND abs(x.seconds_remaining-e.seconds_remaining) <= 1.25
      )"))
}

fn and_one(points: Option<u8>, converted: bool) -> String {
    let points = points.map_or(String::new(), |value| {
        format!("AND shot.field_goal_value={value}")
    });
    let made_throw = if converted {
        format!("AND ({FREE_THROW_MADE})")
    } else {
        String::new()
    };
    let event = if converted {
        "throw_action"
    } else {
        "shot_action"
    };
    // At the same clock, a corrected shot can receive an action ID after the
    // free throw. Recover that ordering only with a shooting foul and
    // consistent reported score pairs.
    format!("WITH scoped AS (SELECT e.* FROM core.fact_play_event e SEMI JOIN fixtures USING (game_id)),
    boundaries AS (
        SELECT e.* FROM scoped e WHERE e.action_kind='field_goal' OR {TURNOVER}
            OR (e.action_kind='free_throw' AND NOT ({ADMINISTRATIVE_THROW}))
    ), singles AS (
        SELECT e.*, CASE WHEN {FREE_THROW_MADE} THEN 1 WHEN {FREE_THROW_MISSED} THEN 0 END AS throw_points
        FROM scoped e
        WHERE e.action_kind='free_throw' AND e.person_id IS NOT NULL AND e.team_id IS NOT NULL
            AND NOT ({ADMINISTRATIVE_THROW})
            AND regexp_matches(concat_ws(' ', e.source_subtype, e.description), '(?i)\\b1\\s*of\\s*1\\b')
            {made_throw}
    ), adjacent AS (
        SELECT ft.game_id, ft.action_number AS throw_action, shot.action_number AS shot_action
        FROM singles ft ASOF JOIN boundaries shot ON ft.game_id=shot.game_id AND ft.period=shot.period
            AND ft.action_number > shot.action_number
        WHERE shot.action_kind='field_goal' AND shot.shot_made IS TRUE AND shot.field_goal_value IN (2,3)
          AND shot.person_id=ft.person_id AND shot.team_id=ft.team_id
          AND shot.seconds_remaining-ft.seconds_remaining BETWEEN 0 AND 1.25 {points}
    ), reordered AS (
        SELECT ft.game_id, ft.action_number AS throw_action, min(shot.action_number) AS shot_action
        FROM singles ft JOIN fixtures g USING (game_id)
        JOIN scoped shot ON shot.game_id=ft.game_id AND shot.period=ft.period
            AND shot.seconds_remaining=ft.seconds_remaining AND shot.action_number>ft.action_number
            AND shot.person_id=ft.person_id AND shot.team_id=ft.team_id
        ANTI JOIN adjacent a ON a.game_id=ft.game_id AND a.throw_action=ft.action_number
        WHERE shot.action_kind='field_goal' AND shot.shot_made IS TRUE AND shot.field_goal_value IN (2,3) {points}
          AND ft.reported_home_score=shot.reported_home_score+CASE WHEN ft.team_id=g.home_team_id THEN ft.throw_points ELSE 0 END
          AND ft.reported_away_score=shot.reported_away_score+CASE WHEN ft.team_id=g.away_team_id THEN ft.throw_points ELSE 0 END
          AND ft.throw_points IS NOT NULL AND EXISTS (
              SELECT 1 FROM scoped foul WHERE foul.game_id=ft.game_id AND foul.period=ft.period
                AND foul.seconds_remaining=ft.seconds_remaining AND foul.team_id<>ft.team_id
                AND foul.action_number<ft.action_number AND (
                    foul.action_kind='shooting_foul' OR foul.action_kind='foul' AND
                    regexp_matches(concat_ws(' ', foul.source_subtype, foul.description), '(?i)\\bshooting\\b')
                )
          )
        GROUP BY ft.game_id, ft.action_number HAVING count(*)=1
    ), pairs AS (SELECT * FROM adjacent UNION ALL SELECT * FROM reordered)
    SELECT e.*, e.person_id AS event_person_id, e.team_id AS event_team_id
    FROM (SELECT DISTINCT game_id, {event} AS action_number FROM pairs) p
    JOIN scoped e USING (game_id, action_number)")
}
