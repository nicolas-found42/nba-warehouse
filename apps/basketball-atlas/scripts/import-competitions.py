# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb==2.0.0", "pdfplumber==0.11.11"]
# ///
"""Build Atlas's local WNBA and Division I data file from SportsDataverse releases."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from itertools import chain
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen

import duckdb

from competition_poll import MEN_AP_URL, WOMEN_AP_URL, insert_ap, load_ap
from competition_bracket import MEN_BRACKETS_URL, WOMEN_FIELD_URL, apply_men_seeds, apply_women_seeds, load_men_seeds, load_women_seeds
from competition_early import EARLIEST, early_assets, import_early_espn
from competition_tournament import materialize_tournament_results

RELEASES = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
LEAGUES = {"WNBA": (1997, 2026), **{league: (first, 2027) for league, (first, _) in EARLIEST.items()}}
STATS = (
    "pts", "reb", "ast", "stl", "blk", "tov", "pf", "fgm", "fga",
    "fg3m", "fg3a", "ftm", "fta", "oreb", "dreb", "minutes", "plus_minus",
)
DEFAULT_WAREHOUSE = Path.home() / "Library/Application Support/NBA Warehouse/data/nba-warehouse.duckdb"


def assets(league, year):
    if league == "WNBA":
        files = {
            "schedule": f"wnba_stats_schedules/wnba_schedule_{year}.parquet",
            "boxes": f"wnba_stats_player_game_logs/player_game_logs_{year}.parquet",
        }
        if year == 2026:
            files["player_box"] = f"wnba_stats_player_boxscores/player_boxscores_{year}.parquet"
        return files
    if year < 2010:
        return early_assets(league, year)
    gender = "m" if league == "NCAAM" else "w"
    term = "mens" if gender == "m" else "womens"
    files = {
        kind: f"ncaa_{gender}bb_{kind}/ncaa_{gender}bb_{kind}_{year}.parquet"
        for kind in ("schedule", "team_ids", "team_box", "player_box")
    }
    files["espn_schedule"] = f"espn_{term}_college_basketball_schedules/{gender}bb_schedule_{year}.parquet"
    files["espn_teams"] = f"{gender}bb_crosswalk/ncaa_espn_team_crosswalk.parquet"
    files["player_aliases"] = f"{gender}bb_groups/{gender}bb_player_aliases.parquet"
    if league == "NCAAM" or year >= 2021:
        files["espn_crosswalk"] = f"{gender}bb_crosswalk/{gender}bb_schedule_crosswalk_{year}.parquet"
    return files


def download(cache, relative, refresh, url=None):
    target = cache / relative
    if target.is_file() and not refresh:
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as temporary:
        pending = Path(temporary) / target.name
        request = Request(url or f"{RELEASES}/{relative}", headers={"User-Agent": "Basketball-Atlas-Competition-Import"})
        with urlopen(request, timeout=45) as response, pending.open("wb") as file:
            shutil.copyfileobj(response, file)
        with pending.open("rb") as file:
            if target.suffix == ".pdf":
                if file.read(5) != b"%PDF-":
                    raise ValueError(f"{relative} did not contain a PDF")
            else:
                head = file.read(4)
                file.seek(-4, os.SEEK_END)
                if head != b"PAR1" or file.read(4) != b"PAR1":
                    raise ValueError(f"{relative} did not contain a Parquet file")
        pending.replace(target)
    return target


SCHEMA = f"""
    CREATE TABLE competition_game (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, game_id VARCHAR NOT NULL,
        game_date DATE NOT NULL, stage VARCHAR, home_name VARCHAR NOT NULL, away_name VARCHAR NOT NULL,
        home_id VARCHAR, away_id VARCHAR, home_division_one BOOLEAN NOT NULL, away_division_one BOOLEAN NOT NULL,
        home_points INTEGER NOT NULL, away_points INTEGER NOT NULL,
        score_source VARCHAR NOT NULL, neutral_site BOOLEAN, overtime_periods INTEGER,
        home_conference VARCHAR, away_conference VARCHAR,
        tournament VARCHAR, tournament_round VARCHAR, tournament_region VARCHAR,
        home_seed INTEGER, away_seed INTEGER,
        home_org_id VARCHAR, away_org_id VARCHAR,
        PRIMARY KEY (league, game_id)
    );
    CREATE TABLE competition_box (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, game_id VARCHAR NOT NULL,
        side VARCHAR NOT NULL, scope VARCHAR NOT NULL, entity_id VARCHAR, display_name VARCHAR NOT NULL,
        {", ".join(stat + " DOUBLE" for stat in STATS)}
    );
    CREATE TABLE competition_source (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, kind VARCHAR NOT NULL, url VARCHAR NOT NULL,
        PRIMARY KEY (league, season, kind)
    );
    CREATE TABLE competition_player_career (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, team_id VARCHAR NOT NULL,
        entity_id VARCHAR NOT NULL, career_id VARCHAR NOT NULL,
        PRIMARY KEY (league, season, team_id, entity_id)
    );
    CREATE TABLE competition_ap_poll (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, published DATE NOT NULL,
        release_start DATE NOT NULL, complete BOOLEAN NOT NULL,
        PRIMARY KEY (league, season, published)
    );
    CREATE TABLE competition_ap_rank (
        league VARCHAR NOT NULL, season INTEGER NOT NULL, published DATE NOT NULL, team_id VARCHAR NOT NULL, rank INTEGER NOT NULL,
        PRIMARY KEY (league, season, published, team_id)
    );
    CREATE TABLE competition_metadata (schema_version INTEGER NOT NULL, built_at TIMESTAMPTZ NOT NULL);
"""


def register(db, files):
    for kind, path in files.items():
        db.from_parquet(str(path)).create_view(f"source_{kind}", replace=True)


def stats_projection(mapping):
    return ", ".join(f"try_cast({mapping.get(stat, stat)} AS DOUBLE) AS {stat}" for stat in STATS)


def insert_boxes(db, league, year, sql):
    db.execute(f"""
        INSERT INTO competition_box
        WITH source_rows AS ({sql}), unique_rows AS (
            SELECT DISTINCT * FROM source_rows
        ), checked AS (
            SELECT *, count(*) OVER (PARTITION BY game_id, side, scope, entity_id) AS identity_rows
            FROM unique_rows
        )
        SELECT ?, ?, game_id, side, scope, entity_id, display_name, {", ".join(STATS)}
        FROM checked
        WHERE display_name IS NOT NULL AND (entity_id IS NULL OR identity_rows = 1)
    """, [league, year])


def import_wnba(db, year, has_player_box):
    db.execute("""
        INSERT INTO competition_game
        SELECT DISTINCT 'WNBA', CAST(season AS INTEGER), game_id, try_cast(game_date AS DATE),
            CASE season_type WHEN 'regular-season' THEN 'Regular season' WHEN 'playoffs' THEN 'Playoffs' END,
            home_team_name, away_team_name, home_team_id::VARCHAR, away_team_id::VARCHAR, true, true,
            home_pts, away_pts, 'WNBA Stats', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
            home_team_id::VARCHAR, away_team_id::VARCHAR
        FROM source_schedule
        WHERE season = ? AND home_pts <> away_pts
          AND try_cast(game_date AS DATE) IS NOT NULL AND home_team_id <> away_team_id
    """, [year])
    insert_boxes(db, "WNBA", year, f"""
        SELECT g.game_id, if(b.team_id::VARCHAR = g.home_id, 'home', 'away') AS side,
            if(b.measure_type = 'p', 'player', 'team') AS scope,
            CASE WHEN b.measure_type = 'p' THEN b.player_id::VARCHAR ELSE b.team_id::VARCHAR END AS entity_id,
            CASE WHEN b.measure_type = 'p' THEN nullif(trim(b.player_name), '') ELSE b.team_name END AS display_name,
            {stats_projection({"minutes": "b.min"})}
        FROM source_boxes b
        JOIN competition_game g ON g.league = 'WNBA' AND g.game_id = b.game_id AND g.season = b.season
            AND b.team_id::VARCHAR IN (g.home_id, g.away_id)
        WHERE ({str(not has_player_box).lower()} AND b.measure_type = 'p' AND b.player_id IS NOT NULL AND b.min IS NOT NULL)
           OR (b.measure_type IS NULL AND b.player_id IS NULL
               AND b.pts = CASE WHEN b.team_id::VARCHAR = g.home_id THEN g.home_points ELSE g.away_points END)
    """)
    if has_player_box:
        projection = stats_projection({
            "pts": "points", "reb": "rebounds_total", "ast": "assists", "stl": "steals", "blk": "blocks",
            "tov": "turnovers", "pf": "fouls_personal", "fgm": "field_goals_made", "fga": "field_goals_attempted",
            "fg3m": "three_pointers_made", "fg3a": "three_pointers_attempted", "ftm": "free_throws_made",
            "fta": "free_throws_attempted", "oreb": "rebounds_offensive", "dreb": "rebounds_defensive",
            "minutes": "try_cast(split_part(b.minutes, ':', 1) AS DOUBLE) + try_cast(split_part(b.minutes, ':', 2) AS DOUBLE) / 60",
            "plus_minus": "plus_minus_points",
        })
        insert_boxes(db, "WNBA", year, f"""
            SELECT g.game_id, if(b.team_id::VARCHAR = g.home_id, 'home', 'away') AS side,
                'player' AS scope, b.person_id::VARCHAR AS entity_id,
                nullif(trim(concat_ws(' ', b.first_name, b.family_name)), '') AS display_name, {projection}
            FROM source_player_box b
            JOIN competition_game g ON g.league = 'WNBA' AND g.game_id = b.game_id AND g.season = {year}
                AND b.team_id::VARCHAR IN (g.home_id, g.away_id)
            WHERE b.person_id IS NOT NULL AND regexp_full_match(b.minutes, '[0-9]+:([0-5][0-9]|60)')
        """)


def import_ncaa(db, league, year, has_espn_crosswalk):
    db.execute("""
        CREATE OR REPLACE TEMP VIEW division_one AS
        SELECT lower(trim(team)) AS team_key, min(id::VARCHAR) AS id,
            CASE WHEN count(DISTINCT conference) = 1 THEN min(conference) END AS conference
        FROM source_team_ids
        WHERE nullif(trim(id::VARCHAR), '') IS NOT NULL
        GROUP BY 1 HAVING count(DISTINCT id::VARCHAR) = 1
    """)
    crosswalk = ("""
        UNION
        SELECT ncaa_contest_id, espn_game_id::VARCHAR AS espn_id FROM source_espn_crosswalk
        WHERE ncaa_contest_id IS NOT NULL AND espn_game_id IS NOT NULL AND match_confidence = 1.0
    """ if has_espn_crosswalk else "")
    espn_columns = set(db.table("source_espn_schedule").columns)
    ranks = [f"try_cast({side}_current_rank AS INTEGER) AS {side}_rank"
             if f"{side}_current_rank" in espn_columns else f"NULL AS {side}_rank" for side in ("home", "away")]
    db.execute(rf"""
        INSERT INTO competition_game
        WITH observed_ids AS (
            SELECT contest_id,
                CASE WHEN count(DISTINCT nullif(trim(home_ncaa_team_id), '')) = 1
                    THEN min(nullif(trim(home_ncaa_team_id), '')) END AS home_id,
                CASE WHEN count(DISTINCT nullif(trim(away_ncaa_team_id), '')) = 1
                    THEN min(nullif(trim(away_ncaa_team_id), '')) END AS away_id,
                CASE WHEN count(DISTINCT nullif(trim(home_espn_team_id), '')) = 1
                    THEN min(nullif(trim(home_espn_team_id), '')) END AS home_espn_id,
                CASE WHEN count(DISTINCT nullif(trim(away_espn_team_id), '')) = 1
                    THEN min(nullif(trim(away_espn_team_id), '')) END AS away_espn_id
            FROM source_team_box GROUP BY contest_id
        ), division_ids AS (
            SELECT id, CASE WHEN count(DISTINCT conference) = 1 THEN min(conference) END AS conference
            FROM division_one GROUP BY id
        ), espn_team_map AS (
            SELECT ncaa_team_id::VARCHAR AS ncaa_id,
                CASE WHEN count(DISTINCT espn_team_id) = 1 THEN min(espn_team_id) END AS espn_id,
                CASE WHEN count(DISTINCT ncaa_org_id) = 1 THEN min(ncaa_org_id)::VARCHAR END AS org_id
            FROM source_espn_teams WHERE season = '{year - 1}-{year % 100:02d}'
            GROUP BY 1
        ), local AS (
            SELECT s.*, coalesce(try_cast(s.game_date AS DATE), try_strptime(s.game_date, '%m/%d/%Y')::DATE) AS played_on,
                home_id.id AS home_division_id, away_id.id AS away_division_id,
                coalesce(ids.home_id, home.id) AS home_ncaaid, coalesce(ids.away_id, away.id) AS away_ncaaid,
                home_id.conference AS home_conference, away_id.conference AS away_conference,
                coalesce(ids.home_espn_id, home_map.espn_id) AS home_espn_id,
                coalesce(ids.away_espn_id, away_map.espn_id) AS away_espn_id,
                home_map.org_id AS home_org_id, away_map.org_id AS away_org_id
            FROM source_schedule s
            LEFT JOIN observed_ids ids USING (contest_id)
            LEFT JOIN division_one home ON home.team_key = lower(trim(s.home))
            LEFT JOIN division_one away ON away.team_key = lower(trim(s.away))
            LEFT JOIN division_ids home_id ON home_id.id = coalesce(ids.home_id, home.id)
            LEFT JOIN division_ids away_id ON away_id.id = coalesce(ids.away_id, away.id)
            LEFT JOIN espn_team_map home_map ON home_map.ncaa_id = home_id.id
            LEFT JOIN espn_team_map away_map ON away_map.ncaa_id = away_id.id
            WHERE s.season = ? AND lower(trim(s.home)) <> lower(trim(s.away))
        ), explicit_match AS (
            SELECT DISTINCT contest_id, espn_game_id::VARCHAR AS espn_id FROM source_team_box
            WHERE nullif(espn_game_id::VARCHAR, '') IS NOT NULL
            {crosswalk}
        ), espn_final AS (
            SELECT *, {", ".join(ranks)}
            FROM source_espn_schedule
            WHERE status_type_name = 'STATUS_FINAL'
                AND home_score <> away_score AND home_id <> away_id
            QUALIFY count(*) OVER (PARTITION BY game_id) = 1
        ), candidates AS (
            SELECT contest_id, espn_id FROM explicit_match
            UNION
            SELECT s.contest_id, e.game_id::VARCHAR
            FROM local s JOIN espn_final e ON e.season = s.season AND e.game_date = s.played_on AND (
                (s.home_espn_id = e.home_id::VARCHAR AND s.away_espn_id = e.away_id::VARCHAR
                    AND s.home_score = e.home_score AND s.away_score = e.away_score)
                OR (s.home_espn_id = e.away_id::VARCHAR AND s.away_espn_id = e.home_id::VARCHAR
                    AND s.home_score = e.away_score AND s.away_score = e.home_score))
        ), unique_match AS (
            SELECT contest_id, espn_id FROM candidates
            QUALIFY count(*) OVER (PARTITION BY contest_id) = 1 AND count(*) OVER (PARTITION BY espn_id) = 1
        ), resolved AS (
            SELECT s.*, home_division_id IS NOT NULL AS home_division_one, away_division_id IS NOT NULL AS away_division_one,
                e.game_id AS espn_id, e.tournament_id, e.notes_headline, e.season_type, e.conference_competition,
                e.neutral_site, e.status_period, e.format_regulation_periods,
                coalesce(s.home_espn_id = e.home_id::VARCHAR, s.away_espn_id = e.away_id::VARCHAR) AS same_side,
                coalesce(if(same_side, e.home_score, e.away_score), s.home_score) AS home_points,
                coalesce(if(same_side, e.away_score, e.home_score), s.away_score) AS away_points,
                if(same_side, e.home_rank, e.away_rank) AS home_rank, if(same_side, e.away_rank, e.home_rank) AS away_rank
            FROM local s
            LEFT JOIN unique_match match USING (contest_id)
            LEFT JOIN espn_final e ON e.game_id::VARCHAR = match.espn_id AND e.season = s.season AND e.game_date = s.played_on
                AND (s.home_espn_id IN (e.home_id::VARCHAR, e.away_id::VARCHAR)
                    OR s.away_espn_id IN (e.home_id::VARCHAR, e.away_id::VARCHAR))
                AND (s.home_espn_id IS NULL OR s.home_espn_id IN (e.home_id::VARCHAR, e.away_id::VARCHAR))
                AND (s.away_espn_id IS NULL OR s.away_espn_id IN (e.home_id::VARCHAR, e.away_id::VARCHAR))
                AND (s.home_espn_id IS NULL OR s.away_espn_id IS NULL OR s.home_espn_id <> s.away_espn_id)
        ), annotations AS (
            SELECT *,
                lower(nullif(regexp_extract(notes_headline,
                    '(?i)(?:\s-\s|\bregion(?:\s-)?\s)(opening round|first four|1st round|2nd round|3rd round|first round|second round|sweet 16|elite 8|final four|national championship(?:s)?|semifinal|final)(?:\s+at\s.+)?$', 1), '')) AS raw_round,
                coalesce(
                    nullif(regexp_extract(notes_headline, '(?i)\s-\s([^-]+?)\s+Region(?:\s+-\s+|\s+(?:Semifinal|Final)\b)', 1), ''),
                    nullif(regexp_extract(notes_headline, '(?i)\s-\s((?:[^-]+?\s+Regional\s+\d+|Regional\s+\d+\s+in\s+[^-]+?))\s-\s', 1), '')
                ) AS raw_region
            FROM resolved
        ), normalized AS (
            SELECT *,
                CASE
                    WHEN raw_round = 'opening round' THEN 'Opening Round'
                    WHEN raw_round = 'first four' OR raw_round = '1st round' AND {str(league == 'NCAAM' and 2011 <= year <= 2015).lower()} THEN 'First Four'
                    WHEN {str(league == 'NCAAM' and 2011 <= year <= 2015).lower()} AND raw_round = '2nd round' THEN 'Round of 64'
                    WHEN raw_round IN ('1st round', 'first round') THEN 'Round of 64'
                    WHEN raw_round IN ('2nd round', 'second round', '3rd round') THEN 'Round of 32'
                    WHEN raw_round = 'sweet 16' OR raw_round = 'semifinal' AND raw_region IS NOT NULL THEN 'Sweet 16'
                    WHEN raw_round = 'elite 8' OR raw_round = 'final' AND raw_region IS NOT NULL THEN 'Elite 8'
                    WHEN raw_round = 'final four' THEN 'Final Four'
                    WHEN raw_round IN ('national championship', 'national championships') THEN 'National Championship'
                END AS ncaa_round
            FROM annotations
        ), verified_regional_names AS (
            SELECT DISTINCT lower(raw_region) AS region_key FROM normalized
            WHERE tournament_id = 22 AND ncaa_round IN ('Sweet 16', 'Elite 8')
        )
        SELECT DISTINCT ?, CAST(season AS INTEGER), contest_id, played_on,
            CASE WHEN tournament_id = 22 THEN 'NCAA Tournament'
                 WHEN conference_competition AND regexp_matches(notes_headline, '(?i)\b(tournament|championship)\b')
                    THEN 'Conference tournament'
                 WHEN season_type = 2 AND conference_competition THEN 'Regular season conference'
                 WHEN season_type = 2 AND conference_competition = false THEN 'Regular season non-conference'
                 WHEN season_type = 3 THEN 'Other postseason' END,
            home, away, home_ncaaid, away_ncaaid, home_division_one, away_division_one, home_points, away_points,
            if(espn_id IS NULL, 'NCAA play-by-play archive', 'ESPN schedule'), neutral_site,
            CASE WHEN format_regulation_periods > 0 AND status_period >= format_regulation_periods
                THEN try_cast(status_period - format_regulation_periods AS INTEGER) END,
            home_conference, away_conference,
            CASE WHEN tournament_id = 22 THEN 'NCAA Tournament'
                 WHEN conference_competition AND regexp_matches(notes_headline, '(?i)\b(tournament|championship)\b')
                    THEN trim(split_part(notes_headline, ' - ', 1)) END,
            CASE WHEN tournament_id = 22 THEN ncaa_round END,
            CASE WHEN tournament_id = 22 AND ({str(league == 'NCAAM').lower()} OR {year} >= 2023
                    OR lower(raw_region) IN (SELECT region_key FROM verified_regional_names))
                THEN raw_region END,
            CASE WHEN tournament_id = 22 AND home_rank BETWEEN 1 AND 16 THEN home_rank END,
            CASE WHEN tournament_id = 22 AND away_rank BETWEEN 1 AND 16 THEN away_rank END,
            home_org_id, away_org_id
        FROM normalized
        WHERE home_points <> away_points AND played_on IS NOT NULL
    """, [year, league])
    stat_names = {"reb": "b.orb + b.drb", "fg3m": "b.tpm", "fg3a": "b.tpa",
                  "oreb": "b.orb", "dreb": "b.drb", "minutes": "b.mins", "plus_minus": "NULL"}
    for scope in ("team", "player"):
        team = scope == "team"
        identity = ("CASE WHEN u.side = 'home' THEN g.home_id ELSE g.away_id END"
                    if team else "nullif(trim(b.player_id::VARCHAR), '')")
        label = ("b.team" if team else "coalesce(nullif(trim(b.clean_name), ''), nullif(trim(b.player), ''))")
        score = "CASE WHEN u.side = 'home' THEN g.home_points ELSE g.away_points END"
        participation = ("true" if team else "(b.mins > 0 OR greatest(b.pts, b.ast, b.orb, b.drb, b.stl, b.blk, b.tov, b.pf, b.fga, b.fta) > 0)")
        mapping = stat_names
        if team:
            fields = {**stat_names, "stl": "NULL", "pf": "NULL", "tov": "b.to", "minutes": "NULL"}
            mapping = {stat: f"CASE WHEN b.pts = ({score}) THEN {fields.get(stat, 'b.' + stat)} END"
                       for stat in STATS}
            mapping["pts"] = score
        projection = stats_projection(mapping)
        insert_boxes(db, league, year, f"""
            SELECT g.game_id, u.side, '{scope}' AS scope, {identity} AS entity_id,
                {label} AS display_name, {projection}
            FROM source_{scope}_box b
            JOIN competition_game g ON g.league = '{league}' AND g.game_id = b.contest_id AND g.season = b.season
            CROSS JOIN LATERAL (SELECT CASE
                WHEN lower(trim(b.team)) = lower(trim(g.home_name)) THEN 'home'
                WHEN lower(trim(b.team)) = lower(trim(g.away_name)) THEN 'away'
                WHEN nullif(trim(b.team_ncaa_team_id), '') = g.home_id THEN 'home'
                WHEN nullif(trim(b.team_ncaa_team_id), '') = g.away_id THEN 'away'
                END AS side) u
            WHERE u.side IS NOT NULL AND {participation}
        """)

    db.execute("""
        INSERT INTO competition_player_career
        WITH roster AS (
            SELECT player_id::VARCHAR AS entity_id, team_ncaa_team_id::VARCHAR AS team_id,
                min(team_espn_team_id::VARCHAR) AS espn_team_id
            FROM source_player_box
            WHERE player_id IS NOT NULL AND team_ncaa_team_id IS NOT NULL AND season = $2
            GROUP BY 1, 2 HAVING count(DISTINCT team_espn_team_id::VARCHAR) = 1
        ), matched AS (
            SELECT r.team_id, r.entity_id, min(a.athlete_id::VARCHAR) AS career_id
            FROM roster r JOIN source_player_aliases a
                ON a.source_player_id::VARCHAR = r.entity_id AND a.source_team_id::VARCHAR = r.team_id
                AND a.team_id::VARCHAR = r.espn_team_id AND $2 BETWEEN a.valid_from AND a.valid_to
                AND a.source = 'ncaa' AND a.athlete_id_source = 'espn'
                AND a.match_method IN ('name_jersey', 'name') AND a.match_confidence >= 0.95
            WHERE try_cast(a.athlete_id AS BIGINT) > 0
            GROUP BY r.team_id, r.entity_id HAVING count(DISTINCT a.athlete_id::VARCHAR) = 1
        ), unique_athlete AS (
            SELECT career_id FROM matched
            GROUP BY career_id HAVING count(DISTINCT entity_id) = 1
        )
        SELECT $1, $2, m.team_id, m.entity_id, m.career_id
        FROM matched m JOIN unique_athlete USING (career_id)
    """, [league, year])


def materialize_game_polls(db):
    db.execute("""
        CREATE TABLE competition_game_ap AS
        WITH polls AS (
            SELECT g.league, g.season, g.game_id, g.home_id, g.away_id,
                g.home_division_one, g.away_division_one, p.published, p.complete
            FROM competition_game g ASOF JOIN competition_ap_poll p
                ON g.league = p.league AND g.season = p.season AND g.game_date > p.published
            WHERE NOT EXISTS (
                SELECT 1 FROM competition_ap_poll release
                WHERE release.league = g.league AND release.season = g.season
                    AND g.game_date BETWEEN release.release_start AND release.published
            )
        )
        SELECT p.league, p.game_id, p.published AS ap_poll_date,
            coalesce(h.rank, CASE WHEN p.complete AND p.home_division_one AND p.home_id IS NOT NULL THEN 0 END) AS home_ap_rank,
            coalesce(a.rank, CASE WHEN p.complete AND p.away_division_one AND p.away_id IS NOT NULL THEN 0 END) AS away_ap_rank
        FROM polls p
        LEFT JOIN competition_ap_rank h ON (h.league, h.season, h.published, h.team_id) = (p.league, p.season, p.published, p.home_id)
        LEFT JOIN competition_ap_rank a ON (a.league, a.season, a.published, a.team_id) = (p.league, p.season, p.published, p.away_id);
        CREATE UNIQUE INDEX competition_game_ap_id ON competition_game_ap (league, game_id);
    """)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--league", action="append", choices=LEAGUES, help="Repeat to select more than one competition")
    parser.add_argument("--from-year", type=int, help="First season ending year, inclusive")
    parser.add_argument("--through-year", type=int, help="Last season ending year, inclusive")
    warehouse = Path(os.environ.get("ATLAS_WAREHOUSE", DEFAULT_WAREHOUSE))
    default_output = Path(os.environ.get("ATLAS_COMPETITION_DATA", warehouse.with_name("basketball-atlas-competitions.duckdb")))
    parser.add_argument("--output", type=Path, default=default_output)
    parser.add_argument("--cache", type=Path, default=Path.home() / "Library/Caches/Basketball Atlas/competitions")
    parser.add_argument("--refresh", action="store_true", help="Download all requested releases again")
    parser.add_argument("--replace", action="store_true", help="Replace an existing competition database after a successful import")
    args = parser.parse_args()
    args.output = args.output.expanduser().resolve()
    if args.output.exists() and not args.replace:
        parser.error(f"{args.output} exists. Pass --replace to update it.")
    if args.output == warehouse.expanduser().resolve() or args.output.name == "nba-warehouse.duckdb":
        parser.error("Select a separate file for competition data.")
    if args.from_year and args.through_year and args.from_year > args.through_year:
        parser.error("--from-year must be on or before --through-year")
    seasons = {}
    for league in dict.fromkeys(args.league or LEAGUES):
        first, last = LEAGUES[league]
        start = max(first, args.from_year or first)
        end = args.through_year or last
        for year in range(start, end + 1):
            seasons[league, year] = assets(league, year)
    if not seasons:
        parser.error("No competition seasons are in the selected range.")
    ordered_assets = list(dict.fromkeys(chain.from_iterable(year.values() for year in seasons.values())))
    cache = args.cache.expanduser()
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = {asset: pool.submit(download, cache, asset, args.refresh) for asset in ordered_assets}
        poll_files = {
            league: pool.submit(download, cache, f"ncaa-record-books/{league}.pdf", args.refresh, url)
            for league, url in (("NCAAM", MEN_AP_URL), ("NCAAW", WOMEN_AP_URL))
            if any(key_league == league and year <= 2026 for key_league, year in seasons)
        }
        ap_editions = {
            league: load_ap(file.result(), (year for key_league, year in seasons if key_league == league and year <= 2026), league == "NCAAW")
            for league, file in poll_files.items()
        }
        women_years = [year for league, year in seasons if league == "NCAAW" and year <= 2026]
        women_seeds = load_women_seeds(
            download(cache, "ncaa-record-books/NCAAW-field.pdf", args.refresh, WOMEN_FIELD_URL),
            women_years,
        ) if women_years else {}
        men_years = [year for league, year in seasons if league == "NCAAM" and year <= 2026]
        men_seeds = load_men_seeds(
            download(cache, "ncaa-record-books/NCAAM-brackets.pdf", args.refresh, MEN_BRACKETS_URL),
            men_years,
        ) if men_years else {}
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=args.output.parent) as workspace:
            temporary = Path(workspace) / "competitions.duckdb"
            with duckdb.connect(str(temporary)) as db:
                db.execute("SET threads=4; SET memory_limit='768MB'; SET preserve_insertion_order=false")
                db.execute(SCHEMA)
                for (league, year), items in seasons.items():
                    register(db, {kind: futures[asset].result() for kind, asset in items.items()})
                    if league == "WNBA":
                        import_wnba(db, year, "player_box" in items)
                    else:
                        if year < 2010:
                            import_early_espn(db, league, year, items)
                        else:
                            import_ncaa(db, league, year, "espn_crosswalk" in items)
                        if editions := ap_editions.get(league, {}).get(year):
                            complete = insert_ap(db, league, year, editions, early_espn=year < 2010)
                            db.execute("INSERT INTO competition_source VALUES (?, ?, 'AP poll record', ?)",
                                       [league, year, MEN_AP_URL if league == "NCAAM" else WOMEN_AP_URL])
                            print(f"{league} {year}: {len(editions)} dated AP polls, {complete} with all ranked schools linked", flush=True)
                        if league == "NCAAW" and year in women_seeds:
                            filled = apply_women_seeds(db, year, women_seeds[year])
                            db.execute("INSERT INTO competition_source VALUES (?, ?, 'NCAA tournament field', ?)",
                                       [league, year, WOMEN_FIELD_URL])
                            print(f"{league} {year}: restored {filled} historical tournament seeds", flush=True)
                        if league == "NCAAM" and year in men_seeds:
                            filled = apply_men_seeds(db, year, men_seeds[year])
                            db.execute("INSERT INTO competition_source VALUES (?, ?, 'NCAA tournament bracket', ?)",
                                       [league, year, MEN_BRACKETS_URL])
                            print(f"{league} {year}: restored {filled} historical tournament seeds", flush=True)
                    counts = db.execute("""
                        SELECT (SELECT count(*) FROM competition_game WHERE league = $1 AND season = $2),
                            (SELECT count(*) FROM competition_box WHERE league = $1 AND season = $2 AND scope = 'team'),
                            (SELECT count(*) FROM competition_box WHERE league = $1 AND season = $2 AND scope = 'player')
                    """, [league, year]).fetchone()
                    if counts[0] == 0:
                        raise ValueError(f"{league} {year} has no completed games")
                    print(f"{league} {year}: {counts[0]:,} completed games, {counts[1]:,} team boxes, {counts[2]:,} player boxes", flush=True)
                    for kind, relative in items.items():
                        db.execute("INSERT INTO competition_source VALUES (?, ?, ?, ?)",
                                   [league, year, kind, f"{RELEASES}/{relative}"])
                db.execute("CREATE INDEX competition_box_game ON competition_box (game_id)")
                materialize_game_polls(db)
                materialize_tournament_results(db)
                db.execute("INSERT INTO competition_metadata VALUES (4, ?)", [datetime.now(timezone.utc)])
                db.execute("CHECKPOINT")
            if args.replace:
                temporary.replace(args.output)
            else:
                os.link(temporary, args.output)
    print(f"Installed {args.output}")


if __name__ == "__main__":
    main()
