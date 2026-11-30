"""Build season outcomes from identified NCAA tournament fixtures."""


def materialize_tournament_results(db):
    db.execute("""
        CREATE TEMP TABLE ncaa_tournament_games AS
        SELECT league, season, game_id, home_id, away_id, home_points > away_points AS home_won,
            CASE tournament_round
                WHEN 'Opening Round' THEN 1 WHEN 'First Four' THEN 1
                WHEN 'Round of 64' THEN 2 WHEN 'Round of 32' THEN 3 WHEN 'Sweet 16' THEN 4
                WHEN 'Elite 8' THEN 5 WHEN 'Final Four' THEN 6 WHEN 'National Championship' THEN 7
            END AS round_number
        FROM competition_game
        WHERE stage = 'NCAA Tournament' AND league IN ('NCAAM', 'NCAAW');

        CREATE TEMP TABLE ncaa_tournament_sides AS
        SELECT league, season, home_id AS team_id, home_won AS won, round_number
        FROM ncaa_tournament_games
        UNION ALL
        SELECT league, season, away_id, NOT home_won, round_number
        FROM ncaa_tournament_games;

        CREATE TEMP TABLE ncaa_tournament_titles AS
        SELECT league, season, if(home_won, home_id, away_id) AS champion
        FROM ncaa_tournament_games WHERE round_number = 7
        QUALIFY count(*) OVER (PARTITION BY league, season) = 1 AND home_id IS NOT NULL AND away_id IS NOT NULL;

        CREATE TABLE competition_ncaa_finish AS
        SELECT s.league, s.season, s.team_id, max(s.round_number) AS reached_round,
            coalesce(bool_or(t.champion = s.team_id), false) AS champion,
            coalesce(bool_or(s.round_number = 7 AND NOT s.won AND t.champion IS NOT NULL), false) AS lost_title_game
        FROM ncaa_tournament_sides s
        LEFT JOIN ncaa_tournament_titles t USING (league, season)
        WHERE s.team_id IS NOT NULL
        GROUP BY s.league, s.season, s.team_id;

        CREATE TABLE competition_ncaa_field AS
        WITH losses AS (
            SELECT league, season, team_id, count(*) FILTER (WHERE NOT won) AS losses
            FROM ncaa_tournament_sides
            GROUP BY league, season, team_id
        ), season_sizes AS (
            SELECT g.league, g.season, count(*) AS games, count_if(g.home_id IS NOT NULL AND g.away_id IS NOT NULL) AS identified,
                CASE WHEN g.league = 'NCAAM' AND g.season BETWEEN 2001 AND 2010 THEN 65
                     WHEN g.league = 'NCAAM' AND g.season >= 2011 THEN 68
                     WHEN g.league = 'NCAAW' AND g.season >= 2022 THEN 68
                     ELSE 64 END AS expected
            FROM ncaa_tournament_games g
            GROUP BY g.league, g.season
        )
        SELECT sizes.league, sizes.season, sizes.expected AS teams
        FROM season_sizes sizes JOIN ncaa_tournament_titles title USING (league, season)
        JOIN losses l USING (league, season)
        WHERE sizes.season <> 2020 AND sizes.games = sizes.expected - 1 AND sizes.identified = sizes.games
        GROUP BY sizes.league, sizes.season, sizes.expected
        HAVING count(*) = sizes.expected
            AND bool_and(l.losses = CASE WHEN l.team_id = title.champion THEN 0 ELSE 1 END);
    """)
