"""Import published Division I NCAA tournament seeds."""

from collections import defaultdict
import re

import pdfplumber
from pdfplumber.utils import cluster_objects

from competition_poll import key


WOMEN_FIELD_URL = "https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/w_final_four_records_book/Field.pdf"
MEN_BRACKETS_URL = "https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/m_final4/Brackets.pdf"
EDITION = re.compile(r"(?:19|20)\d{2}")
SEEDED_SCHOOL = re.compile(r"^(.+?) \(([1-9]|1[0-6])\)\s*\S")
MEN_EDITION = re.compile(r"^\s*(\d{4}) Championship Bracket\s*$", re.MULTILINE)
# Every region lists its 16 seeded round-of-64 slots in the same vertical order.
BRACKET_ORDER = (1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15) * 4
SEED_DIGIT = re.compile(r"[1-9]|1[0-6]")
PLAY_IN = re.compile(r"^%(?:Opening Round|First (?:Round - First )?Four)\b")
OPENING_SCORE = re.compile(r"(.+?)\s+\d{2,3}(?:\s+\(.*OT\))?")
FIRST_FOUR_MATCH = re.compile(r"(.+?)\s+\d{2,3},\s+(.+?)(?:\s+\d{2,3})?(?:\s+\(.*OT\))?")
# Published school abbreviations and print variants verified against the seasonal fixtures.
SCHOOL_ALIASES = {
    "albany": "ualbany",
    "albanyny": "ualbany",
    "alcorn": "alcornstate",
    "amcorpuschristi": "texasamcorpuschristi",
    "american": "americanuniversity",
    "bostonu": "bostonuniversity",
    "calfornia": "california",
    "calstfullerton": "calstatefullerton",
    "calstnorthridge": "calstatenorthridge",
    "centralconnstate": "centralconnecticut",
    "centralmich": "centralmichigan",
    "coastalcaro": "coastalcarolina",
    "detroit": "detroitmercy",
    "ekentucky": "easternkentucky",
    "easternky": "easternkentucky",
    "easternmich": "easternmichigan",
    "easternwash": "easternwashington",
    "easttennstate": "etsu",
    "easttennesseestate": "etsu",
    "fdu": "fairleighdickinson",
    "flaatlantic": "floridaatlantic",
    "georegtown": "georgetown",
    "gwashington": "georgewashington",
    "illchicago": "uic",
    "iuindy": "iupui",
    "lalafayette": "louisiana",
    "liubrooklyn": "liu",
    "lmuca": "loyolamarymount",
    "longislanduniversity": "liu",
    "mcneesestate": "mcneese",
    "middletenn": "middletennessee",
    "mississippival": "mississippivalleystate",
    "ncat": "northcarolinaat",
    "northernariz": "northernarizona",
    "northcarolinastate": "ncstate",
    "penn": "pennsylvania",
    "prairieview": "prairieviewam",
    "samhoustonstate": "samhouston",
    "saintfrancis": "saintfrancispa",
    "selouisiana": "southeasternla",
    "sfa": "stephenfaustin",
    "sfaustin": "stephenfaustin",
    "southala": "southalabama",
    "southeastmostate": "southeastmissouristate",
    "southfla": "southflorida",
    "southerncalfornia": "usc",
    "southernill": "southernillinois",
    "southernu": "southern",
    "stfrancispa": "saintfrancispa",
    "texasarlington": "utarlington",
    "ualr": "littlerock",
    "uncg": "uncgreensboro",
    "uni": "northerniowa",
    "westerncaro": "westerncarolina",
    "westernky": "wku",
    "westernmich": "westernmichigan",
    "wmichigan": "westernmichigan",
}


def school_key(name):
    label = key(name)
    return SCHOOL_ALIASES.get(label, label)


def load_women_seeds(path, seasons):
    """Read the NCAA field table, including editions that span two pages."""
    wanted = set(seasons)
    if not wanted:
        return {}
    editions = {}
    season = None
    in_table = False
    with pdfplumber.open(path) as book:
        for page in book.pages:
            for line in (page.extract_text() or "").splitlines():
                line = line.strip()
                if EDITION.fullmatch(line):
                    season = int(line)
                    in_table = False
                elif line.startswith("School (Seed)"):
                    in_table = True
                elif in_table and season in wanted and (school := SEEDED_SCHOOL.match(line)):
                    editions.setdefault(season, []).append((school[1], int(school[2])))
            page.close()

    for season, schools in editions.items():
        if len({school_key(school) for school, _ in schools}) != len(schools):
            raise ValueError(f"Duplicate seeded school in the {season} NCAA tournament field")
    return editions


def men_bracket(page, season):
    words = page.extract_words(x_tolerance=1.4, y_tolerance=1.9)
    rows = [sorted(row, key=lambda word: word["x0"]) for row in cluster_objects(words, "top", 1.8)]
    digits = [word for word in words if 40 <= word["x1"] <= 100 and SEED_DIGIT.fullmatch(word["text"])]
    columns = [
        column for column in cluster_objects(digits, "x1", 3)
        if tuple(int(word["text"]) for word in sorted(column, key=lambda word: word["top"])) == BRACKET_ORDER
    ]
    if len(columns) != 1:
        return []

    teams = []
    play_in_seeds = {}
    for row in rows:
        for index, digit in enumerate(row):
            if digit not in columns[0]:
                continue
            label = []
            previous = digit
            for word in row[index + 1:]:
                gap = word["x0"] - previous["x1"]
                if gap > (4.5 if label else 8):
                    break
                label.append(word["text"])
                previous = word
            printed = " ".join(label)
            name = printed.lstrip("%* ")
            if not re.fullmatch(r"[A-Za-z][A-Za-z&.'’(), /-]*", name):
                return []
            seed = int(digit["text"])
            teams.append((name, seed))
            if printed.startswith("%"):
                play_in_seeds[school_key(name)] = seed
    if len(teams) != 64 or len(play_in_seeds) != (1 if season < 2011 else 4):
        return []

    headings = [
        (word["top"], word["x0"])
        for row in rows for index, word in enumerate(row)
        if word["text"].startswith("%")
        and PLAY_IN.match(" ".join(part["text"] for part in row[index:index + 5]))
    ]
    if len(headings) != 1:
        return []
    top, left = headings[0]
    footnotes = [
        " ".join(word["text"] for word in row if word["x0"] > left + 10)
        for row in rows if top < row[0]["top"] < top + 65
    ]
    if season < 2011:
        participants = [match[1].lstrip("* ") for line in footnotes if (match := OPENING_SCORE.fullmatch(line))]
        confirmed = [name for name in participants if school_key(name) in play_in_seeds]
        if len(participants) != 2 or len(confirmed) != 1:
            return []
        pairs = [(confirmed[0], next(name for name in participants if name != confirmed[0]))]
    else:
        pairs = [
            (match[1], match[2]) for line in footnotes if (match := FIRST_FOUR_MATCH.fullmatch(line))
        ]

    used = set()
    for winner, opponent in pairs:
        name = school_key(winner)
        if name in used or name not in play_in_seeds or not school_key(opponent):
            return []
        used.add(name)
        teams.append((opponent, play_in_seeds[name]))
    if used != play_in_seeds.keys() or len({school_key(name) for name, _ in teams}) != len(teams):
        return []
    return teams


def load_men_seeds(path, seasons):
    """Read complete seeded editions covered by the bracket's left-column layout."""
    wanted = set(seasons) & (set(range(2002, 2020)) | set(range(2021, 2027)))
    if not wanted:
        return {}
    editions = {}
    with pdfplumber.open(path) as book:
        for page in book.pages:
            title = page.crop((0, 0, page.width, 111)).extract_text() or ""
            if (match := MEN_EDITION.search(title)) and (season := int(match[1])) in wanted:
                if teams := men_bracket(page, season):
                    editions[season] = teams
            page.close()
    return editions


def apply_women_seeds(db, season, seeds):
    return apply_seeds(db, "NCAAW", season, seeds)


def apply_men_seeds(db, season, seeds):
    return apply_seeds(db, "NCAAM", season, seeds)


def apply_seeds(db, league, season, seeds):
    """Fill missing seeds on confirmed tournament fixtures and return the number filled."""
    if not seeds:
        return 0

    source_views = {name for name, in db.execute("""
        SELECT table_name FROM information_schema.tables
        WHERE table_catalog IN (current_database(), 'temp')
          AND table_name IN ('source_team_ids', 'source_espn_teams', 'source_espn_schedule')
    """).fetchall()}
    identities = defaultdict(set)
    espn_ids = defaultdict(set)
    if "source_team_ids" in source_views:
        for name, team_id in db.execute("""
            SELECT team, nullif(trim(id::VARCHAR), '') FROM source_team_ids
            WHERE season = ?
        """, [season]).fetchall():
            if name and team_id:
                identities[school_key(name)].add(team_id)
    if "source_espn_teams" in source_views:
        for team_id, espn_id, ncaa, espn, location in db.execute("""
            SELECT nullif(trim(ncaa_team_id::VARCHAR), ''), nullif(trim(espn_team_id::VARCHAR), ''),
                ncaa_team, espn_display_name, espn_location
            FROM source_espn_teams WHERE season = ?
        """, [f"{season - 1}-{season % 100:02d}"]).fetchall():
            if not team_id:
                continue
            if espn_id:
                espn_ids[f"espn:{espn_id}"].add(team_id)
            for name in (ncaa, espn, location):
                if name:
                    identities[school_key(name)].add(team_id)

    fixtures = db.execute("""
        SELECT game_id, home_id, home_name, away_id, away_name, home_seed, away_seed
        FROM competition_game
        WHERE league = ? AND season = ? AND stage = 'NCAA Tournament'
    """, [league, season]).fetchall()

    def direct_identity(team_id):
        candidates = espn_ids.get(team_id)
        if candidates:
            return next(iter(candidates)) if len(candidates) == 1 else None
        return team_id

    if "source_espn_schedule" in source_views and any(game_id.startswith("espn:") for game_id, *_ in fixtures):
        for team_id, school in db.execute("""
            SELECT DISTINCT 'espn:' || side.team_id, side.school
            FROM competition_game g
            JOIN source_espn_schedule s ON g.game_id = 'espn:' || s.game_id::VARCHAR AND s.season = g.season
                AND g.home_id = 'espn:' || s.home_id::VARCHAR AND g.away_id = 'espn:' || s.away_id::VARCHAR
            CROSS JOIN LATERAL (VALUES (s.home_id::VARCHAR, s.home_location),
                (s.away_id::VARCHAR, s.away_location)) AS side(team_id, school)
            WHERE g.league = ? AND g.season = ? AND g.stage = 'NCAA Tournament' AND side.school IS NOT NULL
        """, [league, season]).fetchall():
            if identity := direct_identity(team_id):
                identities[school_key(school)].add(identity)

    for _, home_id, home, away_id, away, _, _ in fixtures:
        for team_id, name in ((direct_identity(home_id), home), (direct_identity(away_id), away)):
            if team_id:
                identities[school_key(name)].add(team_id)

    def fixture_identity(team_id, name):
        if team_id:
            return direct_identity(team_id)
        label = school_key(name)
        known = identities.get(label, set())
        if len(known) > 1:
            return None
        return next(iter(known), f"label:{label}") if label else None

    linked = []
    for game_id, home_id, home, away_id, away, home_seed, away_seed in fixtures:
        home_id = fixture_identity(home_id, home)
        away_id = fixture_identity(away_id, away)
        for team_id, name in ((home_id, home), (away_id, away)):
            if team_id:
                identities[school_key(name)].add(team_id)
        linked.append((game_id, home_id, away_id, home_seed, away_seed))

    school_matches = defaultdict(list)
    for name, seed in seeds:
        candidates = identities.get(school_key(name), set())
        if len(candidates) == 1:
            school_matches[next(iter(candidates))].append(seed)
    verified = {team_id: ranks[0] for team_id, ranks in school_matches.items() if len(ranks) == 1}

    updates = []
    for game_id, home_id, away_id, home_seed, away_seed in linked:
        if home_id == away_id:
            continue
        home = verified.get(home_id) if home_seed is None else None
        away = verified.get(away_id) if away_seed is None else None
        if home is not None or away is not None:
            updates.append((home, away, league, season, game_id))
    if updates:
        db.executemany("""
            UPDATE competition_game
            SET home_seed = coalesce(home_seed, ?), away_seed = coalesce(away_seed, ?)
            WHERE league = ? AND season = ? AND game_id = ? AND stage = 'NCAA Tournament'
        """, updates)
    return sum((home is not None) + (away is not None) for home, away, *_ in updates)
