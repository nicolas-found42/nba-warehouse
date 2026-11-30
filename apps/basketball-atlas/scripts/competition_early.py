"""Load pre-2010 college results and available boxes from ESPN release assets."""

EARLIEST = {"NCAAM": (2002, 2003), "NCAAW": (2001, 2004)}
STATS = (
    "pts", "reb", "ast", "stl", "blk", "tov", "pf", "fgm", "fga", "fg3m",
    "fg3a", "ftm", "fta", "oreb", "dreb", "minutes", "plus_minus",
)


def early_assets(league, year):
    first_schedule, first_box = EARLIEST[league]
    if not first_schedule <= year <= 2009:
        raise ValueError(f"{league} {year} is outside the early ESPN release range")
    gender = "m" if league == "NCAAM" else "w"
    term = "mens" if league == "NCAAM" else "womens"
    prefix = f"espn_{term}_college_basketball"
    files = {
        "espn_schedule": f"{prefix}_schedules/{gender}bb_schedule_{year}.parquet",
        "espn_teams": f"{gender}bb_crosswalk/ncaa_espn_team_crosswalk.parquet",
    }
    if year >= first_box:
        files.update(
            {
                "espn_team_box": f"{prefix}_team_boxscores/team_box_{year}.parquet",
                "espn_player_box": f"{prefix}_player_boxscores/player_box_{year}.parquet",
            }
        )
    return files


GAME_COLUMNS = """
    league, season, game_id, game_date, stage, home_name, away_name, home_id, away_id,
    home_division_one, away_division_one, home_points, away_points, score_source, neutral_site,
    overtime_periods, home_conference, away_conference, tournament, tournament_round,
    tournament_region, home_org_id, away_org_id
"""

# Join provider team IDs to a stable NCAA organization only if the crosswalk is
# unambiguous across every edition in which it observes the ESPN identifier.
GAME_QUERY = rf"""
    INSERT INTO competition_game ({GAME_COLUMNS})
    WITH team_alias AS (
        SELECT espn_team_id::VARCHAR AS id, min(ncaa_org_id)::VARCHAR AS org_id
        FROM source_espn_teams WHERE try_cast(ncaa_org_id AS BIGINT)>0
            AND try_cast(espn_team_id AS BIGINT)>0
        GROUP BY 1 HAVING count(DISTINCT ncaa_org_id) = 1
    ), conference_alias AS (
        SELECT espn_conference_id::VARCHAR AS id,
            CASE WHEN count(DISTINCT espn_conference_name) = 1 THEN min(espn_conference_name) END AS name
        FROM source_espn_teams
        WHERE season = (SELECT min(season) FROM source_espn_teams)
            AND try_cast(espn_conference_id AS INTEGER)>0
        GROUP BY 1
    ), season_conference AS (
        SELECT groups_id::VARCHAR AS id,
            CASE WHEN count(DISTINCT groups_name)=1 THEN min(groups_name) END AS name
        FROM source_espn_schedule
        WHERE season=$2 AND groups_is_conference IS TRUE AND try_cast(groups_id AS INTEGER)>0
        GROUP BY 1
    ), conferences AS (
        SELECT id,
            CASE WHEN s.name = 'Pac-12 Conference' AND a.name = 'Pacific-10 Conference' THEN a.name
                 ELSE coalesce(s.name, a.name) END AS name
        FROM season_conference s FULL JOIN conference_alias a USING (id)
    ), unique_finals AS (
        SELECT DISTINCT game_id, game_date, home_id::VARCHAR AS home_key, away_id::VARCHAR AS away_key,
            coalesce(nullif(trim(home_display_name), ''), nullif(trim(home_location), '')) AS home_label,
            coalesce(nullif(trim(away_display_name), ''), nullif(trim(away_location), '')) AS away_label,
            home_score, away_score, home_conference_id::VARCHAR AS home_conf_id,
            away_conference_id::VARCHAR AS away_conf_id, season_type, conference_competition,
            tournament_id, notes_headline, neutral_site, status_period, format_regulation_periods
        FROM source_espn_schedule
        WHERE season=$2 AND id=game_id AND try_cast(game_id AS BIGINT)>0
          AND status_type_completed IS TRUE AND status_type_name='STATUS_FINAL'
          AND home_score>0 AND away_score>0 AND home_score<>away_score
          AND try_cast(home_id AS BIGINT)>0 AND try_cast(away_id AS BIGINT)>0 AND home_id<>away_id
          AND game_date IS NOT NULL
    ), finals AS (
        SELECT *, (tournament_id IS NOT DISTINCT FROM 22 OR season_type=3 AND regexp_matches(notes_headline,
                '(?i)^(NCAA CHAMPIONSHIP(?: AT |$)|MEN''S BASKETBALL CHAMPIONSHIP - OPENING ROUND(?: AT |$))'))
                AS ncaa_tournament,
            conference_competition IS TRUE
            AND regexp_matches(notes_headline, '(?i)\b(tournament|championship)\b') AS conference_tournament,
            lower(regexp_extract(notes_headline,
                '(?i)\b(Opening Round|Play-In-Game|First Four|1st (?:Round|Rd)|2nd (?:Round|Rd)|Sweet 16|Elite 8|Final Four|National Championship|NCAA Championship)\b', 1))
                AS round_name
        FROM unique_finals
        QUALIFY count(*) OVER (PARTITION BY game_id)=1
    )
    SELECT $1, $2, 'espn:' || f.game_id, f.game_date,
        CASE WHEN f.ncaa_tournament THEN 'NCAA Tournament'
             WHEN f.conference_tournament THEN 'Conference tournament'
             WHEN f.season_type=2 AND f.conference_competition IS TRUE THEN 'Regular season conference'
             WHEN f.season_type=2 AND f.conference_competition IS FALSE THEN 'Regular season non-conference'
             WHEN f.season_type=2 THEN 'Regular season'
             WHEN f.season_type=3 THEN 'Other postseason' END,
        f.home_label, f.away_label, 'espn:' || f.home_key, 'espn:' || f.away_key,
        (hc.id IS NOT NULL OR f.ncaa_tournament IS TRUE),
        (ac.id IS NOT NULL OR f.ncaa_tournament IS TRUE),
        f.home_score, f.away_score, 'ESPN schedule', f.neutral_site,
        CASE WHEN f.format_regulation_periods>0 AND f.status_period>=f.format_regulation_periods
             THEN try_cast(f.status_period-f.format_regulation_periods AS INTEGER) END,
        hc.name, ac.name,
        CASE WHEN f.ncaa_tournament THEN 'NCAA Tournament'
             WHEN f.conference_tournament THEN nullif(trim(split_part(f.notes_headline, ' - ', 1)), '') END,
        CASE WHEN f.ncaa_tournament THEN CASE
             WHEN f.round_name IN ('opening round', 'play-in-game') THEN 'Opening Round'
             WHEN f.round_name='first four' THEN 'First Four'
             WHEN f.round_name IN ('1st round', '1st rd') THEN 'Round of 64'
             WHEN f.round_name IN ('2nd round', '2nd rd') THEN 'Round of 32'
             WHEN f.round_name='sweet 16' THEN 'Sweet 16' WHEN f.round_name='elite 8' THEN 'Elite 8'
             WHEN f.round_name='final four' THEN 'Final Four'
             WHEN f.round_name IN ('national championship', 'ncaa championship')
                  OR regexp_matches(f.notes_headline, '(?i)^championship( game)?( at |$)') THEN 'National Championship'
             END END,
        CASE WHEN f.ncaa_tournament THEN nullif(regexp_extract(f.notes_headline,
             '(?i)(?:^| - )([a-z]+(?: [a-z]+)*) Region(?:al)?(?: - | at |$)', 1), '') END,
        coalesce(h.org_id, 'espn:' || f.home_key), coalesce(a.org_id, 'espn:' || f.away_key)
    FROM finals f LEFT JOIN team_alias h ON h.id=f.home_key LEFT JOIN team_alias a ON a.id=f.away_key
    LEFT JOIN conferences hc ON hc.id=f.home_conf_id LEFT JOIN conferences ac ON ac.id=f.away_conf_id
    WHERE f.home_label IS NOT NULL AND f.away_label IS NOT NULL
"""

GAME_SIDES = """
    SELECT g.game_id, g.game_date, sides.side, sides.team_id, sides.opponent_id, sides.name,
           sides.team_score, sides.opponent_score
    FROM competition_game g
    CROSS JOIN LATERAL (VALUES
       ('home', g.home_id, g.away_id, g.home_name, g.home_points, g.away_points),
       ('away', g.away_id, g.home_id, g.away_name, g.away_points, g.home_points)
    ) sides(side, team_id, opponent_id, name, team_score, opponent_score)
    WHERE g.league=$1 AND g.season=$2 AND starts_with(g.game_id, 'espn:')
"""

BOX_STAT_FIELDS = {
    "ast": "b.assists", "stl": "b.steals", "blk": "b.blocks", "pf": "b.fouls",
    "fgm": "b.field_goals_made", "fga": "b.field_goals_attempted",
    "fg3m": "b.three_point_field_goals_made", "fg3a": "b.three_point_field_goals_attempted",
    "ftm": "b.free_throws_made", "fta": "b.free_throws_attempted",
    "oreb": "b.offensive_rebounds", "dreb": "b.defensive_rebounds",
}
TEAM_FIELDS = {**BOX_STAT_FIELDS, "reb": "b.total_rebounds", "tov": "b.total_turnovers"}
PLAYER_FIELDS = {
    **BOX_STAT_FIELDS, "pts": "b.points", "reb": "b.rebounds", "tov": "b.turnovers",
    "minutes": "b.minutes",
}
SIDE_MATCH = """
    b.season=$2 AND s.game_id='espn:' || b.game_id AND s.team_id='espn:' || b.team_id
    AND s.opponent_id='espn:' || b.opponent_team_id AND s.game_date=b.game_date
    AND s.team_score=b.team_score AND s.opponent_score=b.opponent_team_score
"""


def stats_sql(fields):
    return ", ".join(f"try_cast({fields.get(stat, 'NULL')} AS DOUBLE) AS {stat}" for stat in STATS)


def insert_team_boxes(db, league, year, has_box):
    observed = (
        f"""
        SELECT DISTINCT s.game_id, s.side, {stats_sql(TEAM_FIELDS)}
        FROM sides s JOIN source_espn_team_box b ON {SIDE_MATCH}
        """
        if has_box else f"SELECT game_id, side, {stats_sql({})} FROM sides WHERE false"
    )
    stats = ", ".join(f"o.{stat}" for stat in STATS if stat != "pts")
    db.execute(
        f"""
        INSERT INTO competition_box (league, season, game_id, side, scope, entity_id, display_name, {", ".join(STATS)})
        WITH sides AS ({GAME_SIDES}), observed AS ({observed}), trusted AS (
            SELECT * FROM observed QUALIFY count(*) OVER (PARTITION BY game_id,side)=1
        )
        SELECT $1, $2, s.game_id, s.side, 'team', s.team_id, s.name, s.team_score, {stats}
        FROM sides s LEFT JOIN trusted o USING (game_id, side)
        """,
        [league, year],
    )


def insert_player_boxes(db, league, year):
    db.execute(
        f"""
        INSERT INTO competition_box (league, season, game_id, side, scope, entity_id, display_name, {", ".join(STATS)})
        WITH sides AS ({GAME_SIDES}), observed AS (
            SELECT DISTINCT s.game_id, s.side, b.athlete_id::VARCHAR AS entity_id,
                trim(b.athlete_display_name) AS display_name, {stats_sql(PLAYER_FIELDS)}
            FROM sides s JOIN source_espn_player_box b ON {SIDE_MATCH}
            WHERE try_cast(b.athlete_id AS BIGINT)>0 AND nullif(trim(b.athlete_display_name), '') IS NOT NULL
              AND b.did_not_play IS FALSE
              AND (b.starter IS TRUE OR greatest(b.minutes, b.points, b.rebounds, b.assists, b.steals,
                    b.blocks, b.turnovers, b.fouls, b.field_goals_attempted, b.free_throws_attempted)>0)
        )
        SELECT $1, $2, game_id, side, 'player', entity_id, display_name, {", ".join(STATS)}
        FROM observed QUALIFY count(*) OVER (PARTITION BY game_id,side,entity_id)=1
        """,
        [league, year],
    )
    db.execute(
        f"""
        INSERT INTO competition_player_career
        WITH sides AS ({GAME_SIDES})
        SELECT DISTINCT $1, $2, s.team_id, p.entity_id, p.entity_id
        FROM sides s JOIN competition_box p USING (game_id, side)
        WHERE p.league=$1 AND p.season=$2 AND p.scope='player'
        """,
        [league, year],
    )


def import_early_espn(db, league, year, files):
    db.execute(GAME_QUERY, [league, year])
    insert_team_boxes(db, league, year, "espn_team_box" in files)
    if "espn_player_box" in files:
        insert_player_boxes(db, league, year)
