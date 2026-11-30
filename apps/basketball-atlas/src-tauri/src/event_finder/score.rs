// Use score pairs from the same published event. A missing potentially scoring
// event or a partial pair clears the previous score until a new pair is seen.
// The window includes every canonical event of a selected game.
pub(super) fn ctes(games: &str) -> String {
    format!(
        ",
        score_updates AS (
            SELECT e.game_id, e.action_number, e.period, e.seconds_remaining,
                CASE
                    WHEN e.reported_home_score IS NOT NULL AND e.reported_away_score IS NOT NULL
                         AND (r.home_score IS NULL OR e.reported_home_score <= r.home_score)
                         AND (r.away_score IS NULL OR e.reported_away_score <= r.away_score)
                    THEN true
                    ELSE false
                END AS has_pair,
                CASE
                    WHEN e.reported_home_score IS NOT NULL OR e.reported_away_score IS NOT NULL
                         OR (e.action_kind IN ('field_goal', 'unclassified_shot_action')
                             AND e.shot_made IS DISTINCT FROM false)
                         OR (e.action_kind = 'free_throw' AND NOT regexp_matches(
                             coalesce(e.description, ''), '\\bmiss(es|ed)?\\b', 'i'))
                         OR regexp_matches(e.action_kind, 'goaltend|replay|overturned|score_correction')
                    THEN struct_pack(
                        home := CASE WHEN has_pair THEN e.reported_home_score END,
                        away := CASE WHEN has_pair THEN e.reported_away_score END
                    )
                END AS update_score
            FROM core.fact_play_event e
            SEMI JOIN ({games}) selected_games USING (game_id)
            LEFT JOIN core.game_result_all_leagues r USING (game_id)
        ), score_state AS (
            SELECT game_id, action_number, period, seconds_remaining,
                last_value(update_score IGNORE NULLS) OVER play_order AS after_score
            FROM score_updates
            WINDOW play_order AS (PARTITION BY game_id ORDER BY period, seconds_remaining DESC, action_number)
        ), event_scores AS (
            SELECT game_id, action_number, after_score,
                lag(after_score) OVER play_order AS before_score
            FROM score_state
            WINDOW play_order AS (PARTITION BY game_id ORDER BY period, seconds_remaining DESC, action_number)
        )"
    )
}

pub(super) const EVENT_TEAM_MARGINS: &str = "
    CASE WHEN m.team_id = g.home_team_id THEN score.after_score.home - score.after_score.away
         WHEN m.team_id = g.away_team_id THEN score.after_score.away - score.after_score.home END AS score_margin_after,
    CASE WHEN m.team_id = g.home_team_id THEN score.before_score.home - score.before_score.away
         WHEN m.team_id = g.away_team_id THEN score.before_score.away - score.before_score.home END AS score_margin_before";
