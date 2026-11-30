use super::{AtlasResult, Filters, Metric, PLAYER_BOXES, SCOPE};

const FINISH: &str = "AND ($12::DOUBLE IS NULL OR value >= $12)
                       AND ($13::DOUBLE IS NULL OR value <= $13)";

pub(super) fn query(f: &Filters, metric: &Metric) -> AtlasResult<(String, String)> {
    let periods = match f.period.as_str() {
        "" | "q1" => "(1,1,'Q1')",
        "q2" => "(2,2,'Q2')",
        "q3" => "(3,3,'Q3')",
        "q4" => "(4,4,'Q4')",
        "any_quarter" => "(1,1,'Q1'),(2,2,'Q2'),(3,3,'Q3'),(4,4,'Q4')",
        "first_half" => "(1,2,'First half')",
        "second_half" => "(3,4,'Second half')",
        "overtime" => "(5,255,'Overtime')",
        _ => return Err("Choose a quarter, half or overtime.".into()),
    };
    let period_scope = format!(
        "{SCOPE},
      segments(first_period, last_period, period_label) AS (VALUES {periods}),
      scoped AS (
        SELECT s.*,t.display_name AS team_name,o.display_name AS opponent_name
        FROM sides s LEFT JOIN core.dim_team t ON t.team_id=s.team_id
        LEFT JOIN core.dim_team o ON o.team_id=s.opponent_id CROSS JOIN filters f
        WHERE NOT s.special_format
          AND (f.side = '' OR f.side = s.side)
          AND (f.outcome = '' OR s.won = (f.outcome = 'win'))
          AND (f.team IS NULL OR s.team_id=f.team)
          AND (f.opponent IS NULL OR s.opponent_id=f.opponent)
          AND ('{period_mode}' <> 'overtime' OR s.is_overtime IS TRUE)
      ), scope_segments AS (
        SELECT s.*,p.first_period,p.last_period AS segment_end,p.period_label,
               CASE WHEN p.first_period=5 THEN CASE WHEN s.last_period>4 THEN s.last_period-4 END
                    ELSE p.last_period-p.first_period+1 END AS expected_periods
        FROM scoped s CROSS JOIN segments p
      ), score_segments AS (
        SELECT DISTINCT s.game_id,t.team_id,s.period_label,s.first_period,s.segment_end
        FROM scope_segments s CROSS JOIN LATERAL (VALUES (s.team_id),(s.opponent_id)) t(team_id)
      ), observed AS (
        SELECT s.game_id,s.team_id,s.period_label,count(p.period_number) AS observed_periods,
               sum(p.points)::DOUBLE AS period_points
        FROM score_segments s LEFT JOIN core.fact_game_period_score p
            ON p.game_id=s.game_id AND p.team_id=s.team_id
           AND p.period_number BETWEEN s.first_period AND s.segment_end
        GROUP BY s.game_id,s.team_id,s.period_label
      )",
        period_mode = if f.period == "overtime" {
            "overtime"
        } else {
            "regulation"
        }
    );
    let base = match f.subject.as_str() {
        "team"
            if metric.denominator.is_none()
                && matches!(metric.key, "points" | "opponent_points" | "margin") =>
        {
            let (value, complete) = match metric.key {
                "opponent_points" => ("op.period_points", "op.observed_periods=s.expected_periods"),
                "margin" => (
                    "o.period_points-op.period_points",
                    "o.observed_periods=s.expected_periods AND op.observed_periods=s.expected_periods",
                ),
                _ => ("o.period_points", "o.observed_periods=s.expected_periods"),
            };
            format!("{period_scope},
          base AS (
            SELECT s.*,s.team_id AS entity_id,s.team_name AS entity_name,{observed} AS observed_periods,
                   CASE WHEN s.expected_periods>0 AND {complete}
                     THEN {value} END AS value, 'Verified period score' AS source
            FROM scope_segments s JOIN observed o USING (game_id,team_id,period_label)
            LEFT JOIN observed op ON op.game_id=s.game_id AND op.team_id=s.opponent_id AND op.period_label=s.period_label
          )",
                observed = match metric.key {
                    "opponent_points" => "op.observed_periods",
                    "margin" => "least(o.observed_periods,op.observed_periods)",
                    _ => "o.observed_periods",
                }
            )
        }
        "player" => player_periods(&period_scope, metric)?,
        _ => {
            return Err(
                "Choose team points, opponent points, scoring margin, or verified player stats."
                    .into(),
            );
        }
    };
    let direction = if f.order == "asc" { "ASC" } else { "DESC" };
    match f.period_report.as_str() {
        "details" => Ok((
            format!(
                "{base},
          result AS (
            SELECT *,rank() OVER (ORDER BY value {direction} NULLS LAST) AS value_rank
            FROM base WHERE true {FINISH}
          )"
            ),
            "value_rank,game_date,game_id,team_id,entity_name,first_period,entity_id".into(),
        )),
        "counts" => {
            if f.minimum.is_none() && f.maximum.is_none() {
                return Err("Enter a stat threshold to count qualifying periods.".into());
            }
            let scope = if f.group == "career" {
                "''"
            } else {
                "season_year"
            };
            Ok((format!("{base},
              summary AS (
                SELECT entity_id,any_value(entity_name) AS entity_name,league,{scope} AS period_scope,
                       count(*) AS candidate_periods,count(value) AS verified_periods,
                       count(*) FILTER (WHERE value IS NOT NULL {FINISH}) AS value
                FROM base GROUP BY entity_id,league,period_scope
              ), result AS (
                SELECT *,rank() OVER (ORDER BY value {direction}) AS value_rank
                FROM summary WHERE value>0
              )"), "value_rank,entity_name,entity_id,league,period_scope".into()))
        }
        _ => Err("Choose period results or qualifying period counts.".into()),
    }
}

fn player_periods(scope: &str, metric: &Metric) -> AtlasResult<String> {
    if metric.denominator.is_some() {
        return Err("Choose a counting stat for a player period.".into());
    }
    let (contribution, source) = match metric.key {
        "threes" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,1 AS amount
             FROM events e WHERE e.is_field_goal AND e.shot_made AND e.field_goal_value=3",
            "Attributed plays reconciled to player game threes",
        ),
        "field_goals" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,1 AS amount
             FROM events e WHERE e.is_field_goal AND e.shot_made",
            "Made shots reconciled to player game field goals",
        ),
        "field_goal_attempts" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,1 AS amount
             FROM events e WHERE e.is_field_goal",
            "Shots reconciled to player game field goal attempts",
        ),
        "points" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,
                    CASE WHEN e.is_field_goal THEN e.field_goal_value ELSE 1 END AS amount
             FROM events e WHERE (e.is_field_goal AND e.shot_made AND e.field_goal_value IN (2,3))
               OR (e.action_kind='free_throw'
                   AND NOT regexp_matches(coalesce(e.description,''),'(?i)\\bmiss(?:es|ed)?\\b')
                   AND regexp_matches(coalesce(e.description,''),'(?i)\\([0-9]+ pts\\)|\\bmakes\\b'))",
            "Attributed scoring plays reconciled to player and period points",
        ),
        "rebounds" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,1 AS amount
             FROM events e WHERE e.person_id IS NOT NULL
               AND e.action_kind IN ('rebound','offensive_rebound','defensive_rebound')",
            "Player rebound events reconciled to player game rebounds",
        ),
        "assists" => (
            "SELECT e.game_id,e.team_id,r.assist_player_id AS person_id,e.period,1 AS amount
             FROM events e JOIN raw.fact_pbp_events r USING (game_id,action_number)
             WHERE e.is_field_goal AND e.shot_made AND r.assist_player_id IS NOT NULL
               AND r.action_type=e.source_action AND r.period=e.period AND r.clock=e.clock_iso
               AND r.description IS NOT DISTINCT FROM e.description",
            "Typed assist credits linked to shots and reconciled to player game assists",
        ),
        "free_throw_attempts" => (
            "SELECT e.game_id,e.team_id,e.person_id,e.period,1 AS amount
             FROM events e WHERE e.action_kind='free_throw'",
            "Free throw events reconciled to player game attempts",
        ),
        _ => return Err("Choose a supported player period stat.".into()),
    };
    // A stat-free period still needs a known player actor for the newer metrics.
    // Preserve the established three-point result grain and its game check.
    let known_zero = if metric.key == "threes" {
        "true"
    } else {
        "x.person_id IS NOT NULL"
    };
    let period_score = if metric.key == "points" {
        "AND coalesce(total.period_total,0)=o.period_points"
    } else {
        ""
    };
    let typed_game = if metric.key == "assists" {
        "AND r.attributed_total>0"
    } else {
        ""
    };
    let boxes = PLAYER_BOXES.replace(
        "CROSS JOIN filters f WHERE f.person IS NULL OR b.person_id = f.person",
        "",
    );
    let stat = metric.key;
    Ok(format!("{scope},
      boxes AS ({boxes}),
      searched_sides AS (
        SELECT DISTINCT b.game_id,b.team_id FROM boxes b SEMI JOIN scoped s USING (game_id,team_id)
        CROSS JOIN filters f WHERE b.participation='played' AND (f.person IS NULL OR b.person_id=f.person)
      ), candidate_players AS (
        SELECT b.game_id,b.person_id,b.team_id,b.{stat} AS box_value
        FROM boxes b SEMI JOIN searched_sides s USING (game_id,team_id)
        WHERE b.participation='played' AND b.{stat} IS NOT NULL
      ), events AS (
        SELECT e.game_id,e.action_number,e.team_id,e.person_id,e.period,e.is_field_goal,
               e.shot_made,e.field_goal_value,e.action_kind,e.source_action,e.clock_iso,e.description
        FROM core.fact_play_event e SEMI JOIN searched_sides s USING (game_id)
      ), contributions AS ({contribution}),
      contributions_by_period AS (
        SELECT c.game_id,c.team_id,c.person_id,c.period,sum(c.amount) AS amount
        FROM contributions c SEMI JOIN searched_sides s USING (game_id,team_id)
        GROUP BY ALL
      ), contributions_by_game AS (
        SELECT game_id,team_id,person_id,sum(amount) AS attributed_value
        FROM contributions_by_period GROUP BY ALL
      ), reconciliation AS (
        SELECT coalesce(p.game_id,c.game_id) AS game_id,coalesce(p.team_id,c.team_id) AS team_id,
               count(*) FILTER (WHERE p.box_value IS DISTINCT FROM coalesce(c.attributed_value,0)) AS mismatches,
               sum(c.attributed_value) AS attributed_total
        FROM candidate_players p FULL JOIN contributions_by_game c USING (game_id,team_id,person_id)
        GROUP BY ALL
      ), segment_values AS (
        SELECT c.game_id,c.team_id,c.person_id,p.period_label,sum(c.amount) AS period_value
        FROM contributions_by_period c JOIN segments p ON c.period BETWEEN p.first_period AND p.last_period
        GROUP BY ALL
      ), segment_totals AS (
        SELECT game_id,team_id,period_label,sum(period_value) AS period_total
        FROM segment_values GROUP BY ALL
      ), event_periods AS (
        SELECT e.game_id,p.period_label,count(DISTINCT e.period) AS recorded_periods
        FROM events e JOIN segments p ON e.period BETWEEN p.first_period AND p.last_period
        GROUP BY ALL
      ), period_actors AS (
        SELECT DISTINCT e.game_id,e.team_id,e.person_id,p.period_label
        FROM events e JOIN segments p ON e.period BETWEEN p.first_period AND p.last_period
        WHERE e.person_id IS NOT NULL
      ), base AS (
        SELECT s.*,p.person_id,p.person_id AS entity_id,d.display_name AS entity_name,
               coalesce(e.recorded_periods,0) AS observed_periods,
               CASE WHEN s.expected_periods>0 AND e.recorded_periods=s.expected_periods
                    AND o.observed_periods=s.expected_periods AND r.mismatches=0
                    {typed_game} {period_score} AND (a.period_value IS NOT NULL OR {known_zero})
                    THEN coalesce(a.period_value,0)::DOUBLE END AS value,
               '{source}' AS source
        FROM candidate_players p JOIN scope_segments s USING (game_id,team_id)
        JOIN core.dim_person d USING (person_id)
        LEFT JOIN segment_values a USING (game_id,team_id,person_id,period_label)
        LEFT JOIN segment_totals total USING (game_id,team_id,period_label)
        LEFT JOIN event_periods e USING (game_id,period_label)
        LEFT JOIN period_actors x USING (game_id,team_id,person_id,period_label)
        LEFT JOIN observed o USING (game_id,team_id,period_label)
        LEFT JOIN reconciliation r USING (game_id,team_id)
        CROSS JOIN filters f WHERE f.person IS NULL OR p.person_id=f.person
      )"))
}
