WITH picks AS (
    SELECT key::INTEGER slot, value->>'kind' kind, (value->>'id')::BIGINT entity_id,
        value->>'from' first_year, value->>'through' last_year
    FROM json_each($1)
), fixtures AS (
    SELECT g.*, r.home_score, r.away_score, r.winner_team_id
    FROM core.game_all_leagues g
    JOIN core.game_result_all_leagues r USING(game_id)
    WHERE ($2='' OR g.league=$2)
      AND NOT EXISTS (SELECT 1 FROM json_each($6) excluded WHERE json_extract_string(excluded.value, '$') = g.game_id)
      AND g.season_type IN ('Regular','Playoffs') AND ($3='' OR g.season_type=$3)
), player_boxes AS (
    SELECT p.game_id,p.person_id,p.team_id,p.points pts,p.reb,p.assists ast,p.steals stl,p.blocks blk,
        p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM core.fact_player_game_stats p
    SEMI JOIN picks s ON s.kind='player' AND s.entity_id=p.person_id
    WHERE p.participation_status='played'
    UNION ALL
    SELECT p.game_id,p.person_id,p.team_id,p.pts,p.reb,p.ast,p.stl,p.blk,p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM core.aba_player_game_stats p
    SEMI JOIN picks s ON s.kind='player' AND s.entity_id=p.person_id
    WHERE p.participation_status='played'
), selected_teams AS (
    SELECT s.slot, s.entity_id team_id, g.game_id
    FROM picks s
    JOIN fixtures g ON s.entity_id IN (g.home_team_id,g.away_team_id)
      AND (s.first_year='' OR g.season_year>=s.first_year)
      AND (s.last_year='' OR g.season_year<=s.last_year)
    WHERE s.kind='team'
), team_boxes AS (
    SELECT p.game_id,p.team_id,p.reb,p.ast,p.stl,p.blk,p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM core.fact_team_game_stats p
    SEMI JOIN selected_teams s USING(game_id,team_id)
    UNION ALL
    SELECT p.game_id,p.team_id,p.reb,p.ast,p.stl,p.blk,p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM core.aba_team_game_stats p
    SEMI JOIN selected_teams s USING(game_id,team_id)
), observations AS (
    SELECT s.slot,g.league,g.season_year,g.game_date,g.game_id,p.team_id,g.winner_team_id,
        p.pts,p.reb,p.ast,p.stl,p.blk,p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM picks s
    JOIN player_boxes p ON s.kind='player' AND s.entity_id=p.person_id
    JOIN fixtures g ON p.game_id=g.game_id
      AND (s.first_year='' OR g.season_year>=s.first_year)
      AND (s.last_year='' OR g.season_year<=s.last_year)
      AND p.team_id IN (g.home_team_id,g.away_team_id)
    UNION ALL
    SELECT s.slot,g.league,g.season_year,g.game_date,g.game_id,s.team_id,g.winner_team_id,
        CASE WHEN s.team_id=g.home_team_id THEN g.home_score ELSE g.away_score END,
        p.reb,p.ast,p.stl,p.blk,p.fgm,p.fga,p.fg3m,p.fg3a,p.ftm,p.fta
    FROM selected_teams s
    JOIN fixtures g USING(game_id)
    LEFT JOIN team_boxes p USING(game_id,team_id)
), meetings AS (
    SELECT DISTINCT a.game_id
    FROM observations a JOIN observations b USING(game_id)
    WHERE $4 AND a.slot=0 AND b.slot=1 AND a.team_id<>b.team_id
), selected AS (
    SELECT o.* FROM observations o
    WHERE NOT $4 OR EXISTS (SELECT 1 FROM meetings m WHERE m.game_id=o.game_id)
), grouped AS (
    SELECT slot,league,season_year, grouping(season_year)=1 is_total,
        count(*) games,count(*) FILTER (WHERE winner_team_id=team_id) wins,
        count(*) FILTER (WHERE winner_team_id<>team_id) losses,
        count(pts) points_games, sum(pts)::BIGINT points, avg(pts) ppg,
        count(reb) rebound_games, sum(reb)::BIGINT rebounds, avg(reb) rpg,
        count(ast) assist_games, sum(ast)::BIGINT assists, avg(ast) apg,
        count(stl) steal_games, avg(stl) spg, count(blk) block_games, avg(blk) bpg,
        count(*) FILTER (WHERE fgm IS NOT NULL AND fga IS NOT NULL) fg_games,
        sum(fgm) FILTER (WHERE fgm IS NOT NULL AND fga IS NOT NULL)
            / nullif(sum(fga) FILTER (WHERE fgm IS NOT NULL AND fga IS NOT NULL),0) fg_rate,
        count(*) FILTER (WHERE fg3m IS NOT NULL AND fg3a IS NOT NULL) three_point_games,
        sum(fg3m) FILTER (WHERE fg3m IS NOT NULL AND fg3a IS NOT NULL)
            / nullif(sum(fg3a) FILTER (WHERE fg3m IS NOT NULL AND fg3a IS NOT NULL),0) three_point_rate,
        count(*) FILTER (WHERE ftm IS NOT NULL AND fta IS NOT NULL) ft_games,
        sum(ftm) FILTER (WHERE ftm IS NOT NULL AND fta IS NOT NULL)
            / nullif(sum(fta) FILTER (WHERE ftm IS NOT NULL AND fta IS NOT NULL),0) ft_rate
    FROM selected GROUP BY GROUPING SETS ((slot),(slot,league,season_year))
), meeting_page AS (
    SELECT g.game_id,g.game_date,g.season_year,g.league,g.home_score,g.away_score,
        coalesce(hl.season_team_name,h.display_name) home_name,
        coalesce(al.season_team_name,a.display_name) away_name
    FROM fixtures g
    JOIN meetings m USING(game_id)
    LEFT JOIN core.dim_team h ON g.home_team_id=h.team_id
    LEFT JOIN core.dim_team a ON g.away_team_id=a.team_id
    LEFT JOIN core.game_team_labels hl ON hl.game_id=g.game_id AND hl.side='home'
    LEFT JOIN core.game_team_labels al ON al.game_id=g.game_id AND al.side='away'
    ORDER BY g.game_date DESC,g.game_id DESC LIMIT 30 OFFSET $5
)
SELECT to_json(struct_pack(
    rows := coalesce((SELECT list(g ORDER BY slot,is_total DESC,season_year DESC,league) FROM grouped g), []),
    meetings := coalesce((SELECT list(m ORDER BY game_date DESC,game_id DESC) FROM meeting_page m), []),
    meeting_count := (SELECT count(*) FROM meetings)
))::VARCHAR AS stats;
