"""Import dated Associated Press polls from the NCAA Division I record books."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
import re
from statistics import median
import unicodedata

import pdfplumber
from pdfplumber.utils import cluster_objects

MEN_AP_URL = "https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/m_basketball_RB/D1.pdf"
WOMEN_AP_URL = "https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/w_basketball_RB/D1.pdf"
MONTHS = {month: number for number, month in enumerate(
    ("January", "February", "March", "April", "May", "June", "July",
     "August", "September", "October", "November", "December"), 1)}
MONTHS.update({month[:3] + ".": number for month, number in list(MONTHS.items())})
RANK = re.compile(r"(?:[tT]-?)?([1-9]|1[0-9]|2[0-5])$")
SEASON = re.compile(r"(20[0-9]{2})[-–]([0-9]{2})( ASSOCIATED PRESS WEEK-BY-WEEK POLLS)?$")
MONTH_DAY = re.compile(r"(\d{1,2})/(\d{1,2})$")
# Alternate typography and school names used in the NCAA poll tables.
SCHOOL_ALIASES = {
    "brighamyoung": "byu",
    "connecticut": "uconn",
    "loyolachicago": "loyolail",
    "miamifl": "miami",
    "mississippi": "olemiss",
    "northcarolinast": "ncstate",
    "ncarolinast": "ncstate",
    "saintmarysca": "saintmarys",
    "stmarysca": "saintmarys",
    "stjohns": "stjohnsny",
    "southerncalifornia": "usc",
    "texaschristian": "tcu",
    "virginiacommonwealth": "vcu",
    "westernkentucky": "wku",
}


@dataclass
class Edition:
    published: date
    ranks: dict[str, int]
    complete: bool


def center(word):
    return (word["x0"] + word["x1"]) / 2


def key(name):
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    label = re.sub(r"\bst\.?\s*$", "state", ascii_name)
    label = re.sub(r"[^a-z0-9]", "", label)
    return SCHOOL_ALIASES.get(label, label)


def date_slots(month_words, day_words, year):
    """The calendar blocks reset their day number at each new month."""
    months = [MONTHS[word["text"]] for word in month_words if word["text"] in MONTHS]
    slots = [[]]
    for word in day_words:
        if not word["text"].isdigit():
            continue
        day = int(word["text"])
        if slots[-1] and day <= slots[-1][-1][0]:
            slots.append([])
        slots[-1].append((day, center(word)))
    if len(months) != len(slots):
        raise ValueError(f"Cannot align calendar columns in the NCAA AP record for {year}")
    return [(date(year - (month >= 10), month, day), x)
            for month, group in zip(months, slots) for day, x in group]


def parse_page(page, season, women):
    words = page.extract_words(x_tolerance=2, y_tolerance=2)
    lines = [sorted(row, key=lambda word: word["x0"]) for row in cluster_objects(words, "top", 2)]
    if women:
        header_index = next(index for index, row in enumerate(lines)
                            if sum(MONTH_DAY.fullmatch(word["text"]) is not None for word in row) >= 8)
        slots = []
        for word in lines[header_index]:
            match = MONTH_DAY.fullmatch(word["text"])
            if match:
                month, day = map(int, match.groups())
                slots.append((date(season - (month >= 10), month, day), word["x1"]))
        body_start = header_index + 1
        undated = []
    else:
        header_index = next(index for index, row in enumerate(lines)
                            if len({word["text"] for word in row} & MONTHS.keys()) >= 3)
        header, days = lines[header_index:header_index + 2]
        slots = date_slots(header, days, season)
        undated = [center(word) for word in header + days if word["text"] in {"PS", "Final"}]
        body_start = header_index + 2
    if len({when for when, _ in slots}) != len(slots) or slots != sorted(slots):
        raise ValueError(f"Unordered poll dates in the NCAA AP record for {season}")
    label_boundary = min(x for _, x in slots + [(None, x) for x in undated]) - 10
    positions = sorted(slots + [(None, x) for x in undated], key=lambda item: item[1])
    body = []
    complete_rows = []
    for line in lines[body_start:]:
        school = " ".join(word["text"] for word in line if center(word) < label_boundary)
        if not school:
            continue
        cells = [(center(word), RANK.fullmatch(word["text"])) for word in line if center(word) >= label_boundary and
                 (RANK.fullmatch(word["text"]) or word["text"] in {"-", "–", "—", "NR"})]
        ordered_row = len(cells) == len(positions) and all(abs(cell - x) <= 15 for (cell, _), (_, x) in zip(cells, positions))
        if ordered_row:
            complete_rows.append([x for x, _ in cells])
        body.append((school, cells, ordered_row))
    if complete_rows:
        positions = [(when, median(centers)) for (when, _), centers in zip(positions, zip(*complete_rows))]
    editions = {when: {} for when, _ in slots}
    for school, cells, ordered_row in body:
        for index, (x, rank) in enumerate(cells):
            when, slot = positions[index] if ordered_row else min(positions, key=lambda item: abs(item[1] - x))
            if when is None or not rank or not ordered_row and abs(x - slot) > (9 if women else 5):
                continue
            ranking = editions[when]
            if school in ranking:
                raise ValueError(f"Duplicate {school} rank in the {when} NCAA AP table")
            ranking[school] = int(rank[1])
    result = []
    for when, ranking in editions.items():
        ordered = sorted(ranking.values())
        if len(ordered) < 20:
            raise ValueError(f"Cannot read enough ranked teams in the {when} NCAA AP table")
        complete = len(ordered) >= 25 and not any(
            rank != index and (index == 1 or rank != ordered[index - 2])
            for index, rank in enumerate(ordered, 1)
        )
        result.append(Edition(when, ranking, complete))
    return result


def load_ap(path, seasons, women):
    wanted = set(seasons)
    result = {}
    with pdfplumber.open(path) as book:
        contents = book.pages[0].extract_text()
        first = re.search(r"National Polls\s+(\d+)" if women else r"Week-by-Week AP Polls\s+(\d+)", contents)
        last = re.search(r"Week-by-Week Coaches Polls\s+(\d+)", contents)
        if not first or not women and not last:
            raise ValueError("The NCAA record book is missing the AP poll chapter locator")
        for page in book.pages[int(first[1]) - 1:int(last[1]) - 1 if last else None]:
            start = [line.strip() for line in page.extract_text().splitlines()[:4]]
            title = next((match for line in start if (match := SEASON.fullmatch(line))), None)
            if title and bool(title[3]) == women:
                year = int(title[1]) + 1
                if year in wanted and year % 100 == int(title[2]):
                    result[year] = parse_page(page, year, women)
                    if result.keys() >= wanted:
                        break
            page.close()
    return result


def insert_ap(db, league, season, editions, early_espn=False):
    candidates = defaultdict(set)
    if early_espn:
        observed = db.execute("""
            SELECT DISTINCT home_location, home_display_name, 'espn:' || home_id::VARCHAR FROM source_espn_schedule
            WHERE season = ?
            UNION
            SELECT DISTINCT away_location, away_display_name, 'espn:' || away_id::VARCHAR FROM source_espn_schedule
            WHERE season = ?
        """, [season, season]).fetchall()
    else:
        observed = db.execute("""
            SELECT team, NULL AS location, id::VARCHAR FROM source_team_ids
            UNION
            SELECT ncaa_team, espn_location, ncaa_team_id::VARCHAR FROM source_espn_teams
            WHERE season = ?
        """, [f"{season - 1}-{season % 100:02d}"]).fetchall()
    for label, location, ncaa_id in observed:
        if ncaa_id:
            for name in (label, location):
                if name:
                    candidates[key(name)].add(ncaa_id)
    complete = 0
    for edition in editions:
        mapped = defaultdict(list)
        duplicates = Counter(edition.ranks.values())
        for label, rank in edition.ranks.items():
            possible = candidates[key(label)]
            if len(possible) == 1 and (edition.complete or duplicates[rank] == 1):
                mapped[next(iter(possible))].append(rank)
        ranks = {ncaa_id: ranks[0] for ncaa_id, ranks in mapped.items() if len(ranks) == 1}
        fully_mapped = edition.complete and len(ranks) == len(edition.ranks)
        complete += fully_mapped
        # The men's book can print a Tuesday date for a poll released Monday in
        # its early editions. Keep both days outside the dated-poll join.
        release_start = edition.published
        if league == "NCAAM" and season < 2010 and release_start.weekday() == 1:
            release_start -= timedelta(days=1)
        db.execute("INSERT INTO competition_ap_poll VALUES (?, ?, ?, ?, ?)",
                   [league, season, edition.published, release_start, fully_mapped])
        if ranks:
            db.executemany("INSERT INTO competition_ap_rank VALUES (?, ?, ?, ?, ?)",
                           [(league, season, edition.published, team, rank) for team, rank in ranks.items()])
    return complete
