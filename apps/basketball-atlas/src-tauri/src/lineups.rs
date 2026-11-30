mod ledger;

use std::collections::{BTreeMap, BTreeSet};

use duckdb::{Connection, types::Value as Bind};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{AtlasResult, query, text};
use ledger::{ClockFormat, Context, Event, Floor, Input, Ledger, Possession, reconstruct};

const MAX_GAMES: usize = 150;
const PAGE_SIZE: usize = 50;

#[derive(Default, Deserialize)]
#[serde(default)]
struct Request {
    mode: String,
    game: String,
    season: String,
    stage: String,
    from: String,
    to: String,
    team: String,
    opponent: String,
    period: Option<u32>,
    min_clock: Option<f64>,
    max_clock: Option<f64>,
    min_margin: Option<i64>,
    max_margin: Option<i64>,
    start: String,
    outcome: String,
    side: String,
    garbage: String,
    clutch: bool,
    drop_heaves: bool,
    included: Vec<String>,
    excluded: Vec<String>,
    actor: String,
    common_games: bool,
    unit: Vec<String>,
    subunit_size: Option<usize>,
    min_possessions: u64,
    page: usize,
    labels: Vec<ContextLabel>,
}

#[derive(Deserialize)]
struct ContextLabel {
    game_id: String,
    action: i64,
    context: String,
    source: String,
}

struct Game {
    id: String,
    teams: [String; 2],
    names: [String; 2],
    score: [i64; 2],
    clock: ClockFormat,
    date: String,
}

impl Game {
    fn from_row(row: &Value) -> AtlasResult<Self> {
        Ok(Self {
            id: field(row, "game_id").to_owned(),
            teams: [
                field(row, "home_team_id").to_owned(),
                field(row, "away_team_id").to_owned(),
            ],
            names: [
                field(row, "home_name").to_owned(),
                field(row, "away_name").to_owned(),
            ],
            score: [
                row["home_score"].as_i64().ok_or("Missing home final")?,
                row["away_score"].as_i64().ok_or("Missing away final")?,
            ],
            clock: ClockFormat {
                regulation_periods: row["regulation_periods"]
                    .as_u64()
                    .and_then(|periods| u32::try_from(periods).ok())
                    .unwrap_or(4),
                regulation_seconds: row["regulation_seconds"].as_f64(),
                overtime_seconds: row["overtime_seconds"].as_f64(),
            },
            date: field(row, "game_date").to_owned(),
        })
    }

    fn name(&self) -> String {
        format!("{} at {}", self.names[1], self.names[0])
    }
}

fn field<'a>(row: &'a Value, name: &str) -> &'a str {
    row[name].as_str().unwrap_or("")
}

fn team_label() -> &'static str {
    "coalesce(nullif(t.display_name,''), t.abbreviation, cast(t.team_id AS VARCHAR))"
}

fn selection(req: &Request) -> (String, Vec<Bind>) {
    let mut scope = String::from("g.league='NBA'");
    let mut args = Vec::new();
    if !req.game.is_empty() {
        scope.push_str(" AND g.game_id = ?");
        args.push(text(&req.game));
        return (scope, args);
    }
    let mut filter = |clause: &str, value: &str| {
        if !value.is_empty() {
            scope.push_str(clause);
            args.push(text(value));
        }
    };
    filter(" AND g.season_year = ?", &req.season);
    filter(" AND g.season_type = ?", &req.stage);
    filter(" AND g.game_date >= CAST(? AS DATE)", &req.from);
    filter(" AND g.game_date <= CAST(? AS DATE)", &req.to);
    filter(
        " AND try_cast(? AS BIGINT) IN (g.home_team_id,g.away_team_id)",
        &req.team,
    );
    filter(
        " AND try_cast(? AS BIGINT) IN (g.home_team_id,g.away_team_id)",
        &req.opponent,
    );
    (scope, args)
}

fn load_games(db: &Connection, scope: &str, args: &[Bind]) -> AtlasResult<Vec<Game>> {
    let games =
        query(
            db,
            &format!(
        "SELECT g.game_id,g.game_date,g.home_team_id,g.away_team_id,r.home_score,r.away_score,
         coalesce(home_label.season_team_name,home.display_name,home.abbreviation,cast(g.home_team_id AS VARCHAR)) home_name,
         coalesce(away_label.season_team_name,away.display_name,away.abbreviation,cast(g.away_team_id AS VARCHAR)) away_name,
         coalesce(f.regulation_periods,4) regulation_periods,
         CASE WHEN f.game_id IS NULL THEN 720 WHEN f.regulation_mode='timed' THEN f.regulation_seconds END regulation_seconds,
         CASE WHEN f.game_id IS NULL OR f.overtime_mode='timed' THEN 300 END overtime_seconds
         FROM core.game_all_leagues g JOIN core.fact_game_result r USING(game_id)
         LEFT JOIN core.dim_team home ON home.team_id=g.home_team_id
         LEFT JOIN core.dim_team away ON away.team_id=g.away_team_id
         LEFT JOIN core.game_team_labels home_label ON home_label.game_id=g.game_id AND home_label.side='home'
         LEFT JOIN core.game_team_labels away_label ON away_label.game_id=g.game_id AND away_label.side='away'
         LEFT JOIN core.event_period_format f USING(game_id)
         WHERE {scope} ORDER BY g.game_date DESC,g.game_id LIMIT {}", MAX_GAMES + 1),
            args,
        )?;
    games.iter().map(Game::from_row).collect()
}

struct GameInputs {
    box_possessions: [Option<f64>; 2],
    scores: BTreeMap<u32, [Option<i64>; 2]>,
    starters: Floor,
    players: [BTreeMap<String, String>; 2],
    display: BTreeMap<String, String>,
    events: Vec<Event>,
}

fn read_game(db: &Connection, game: &Game) -> AtlasResult<GameInputs> {
    let args = [text(&game.id)];
    let mut box_possessions = [None, None];
    for row in query(
        db,
        "SELECT team_id,poss FROM core.fact_team_game_stats WHERE game_id=?",
        &args,
    )? {
        if let Some(side) = game
            .teams
            .iter()
            .position(|id| id == field(&row, "team_id"))
        {
            box_possessions[side] = row["poss"].as_f64().filter(|value| *value > 0.0);
        }
    }
    let mut scores: BTreeMap<u32, [Option<i64>; 2]> = BTreeMap::new();
    for row in query(
        db,
        "SELECT period_number,team_id,points FROM core.fact_game_period_score WHERE game_id=?",
        &args,
    )? {
        let Some(period) = row["period_number"]
            .as_u64()
            .and_then(|value| u32::try_from(value).ok())
        else {
            continue;
        };
        let Some(side) = game
            .teams
            .iter()
            .position(|team| team == field(&row, "team_id"))
        else {
            continue;
        };
        scores.entry(period).or_default()[side] = row["points"].as_i64();
    }
    let mut players: [BTreeMap<String, String>; 2] = Default::default();
    let mut starters: Floor = Default::default();
    let mut display = BTreeMap::new();
    for row in query(
        db,
        "
        SELECT p.person_id,p.team_id,p.display_name, coalesce(s.starter,FALSE) starter
        FROM (
            SELECT b.person_id,b.team_id,d.display_name
            FROM core.fact_player_game_stats b JOIN core.dim_person d USING(person_id)
            WHERE b.game_id=?
            UNION
            SELECT e.person_id,e.team_id,d.display_name
            FROM core.fact_play_event e JOIN core.dim_person d USING(person_id)
            WHERE e.game_id=? AND e.action_kind='substitution'
            UNION
            SELECT b.person_id,b.team_id,d.display_name
            FROM core.fact_starting_lineup b JOIN core.dim_person d USING(person_id)
            WHERE b.game_id=?
        ) p LEFT JOIN (
            SELECT person_id,team_id, TRUE starter FROM core.fact_starting_lineup WHERE game_id=?
        ) s USING(person_id,team_id)",
        &[
            text(&game.id),
            text(&game.id),
            text(&game.id),
            text(&game.id),
        ],
    )? {
        let Some(side) = game
            .teams
            .iter()
            .position(|id| id == field(&row, "team_id"))
        else {
            continue;
        };
        let id = field(&row, "person_id").to_owned();
        let name = field(&row, "display_name").to_owned();
        if row["starter"] == true {
            starters[side].insert(id.clone());
        }
        players[side].insert(id.clone(), name.trim().to_lowercase().replace('’', "'"));
        display.insert(id, name);
    }
    let events = query(db, "SELECT game_id,action_number,period,seconds_remaining,team_id,person_id,
        action_kind,source_action,source_subtype,description,field_goal_value,shot_made,reported_home_score,reported_away_score
        FROM core.fact_play_event WHERE game_id=? ORDER BY period,action_number", &args)?
        .iter().filter_map(|row| Event::from_row(row, &game.teams)).collect();
    Ok(GameInputs {
        box_possessions,
        scores,
        starters,
        players,
        display,
        events,
    })
}

impl GameInputs {
    fn ledger(&self, game: &Game, labels: &BTreeMap<i64, Context>) -> Ledger {
        reconstruct(Input {
            events: &self.events,
            periods: &self.scores,
            final_score: game.score,
            starters: self.starters.clone(),
            players: &self.players,
            labels,
            clock: game.clock,
        })
    }
}

fn possession_row(
    game: &Game,
    item: &Possession,
    side: Option<usize>,
    labels: &[ContextLabel],
) -> Value {
    json!({
        "game_id": game.id, "game": game.name(), "game_date": game.date, "period": item.period,
        "start_action": item.start_action, "end_action": item.end_action, "start_clock": item.start_clock,
        "end_clock": item.end_clock,
        "team_margin": side.map(|perspective| if perspective == item.offense { item.margin } else { -item.margin }),
        "duration": (item.start_clock - item.end_clock).max(0.0),
        "start": item.start, "outcome": item.outcome, "margin": item.margin, "points": item.points,
        "offense_team_id": game.teams[item.offense], "offense": game.names[item.offense],
        "defense": game.names[1 - item.offense],
        "side": side.map(|side| if side == item.offense { "Offense" } else { "Defense" }),
        "clutch": item.clutch(), "garbage_time": item.garbage_time, "heave": item.heave_window(),
        "lineup_verified": item.floor.is_some(),
        "plays": item.plays.iter().map(|play| json!({ "action":play.action, "points":play.points,
            "context":play.context, "source": labels.iter().find(|label| label.action == play.action && label.game_id == game.id).map(|label| &label.source)
        })).collect::<Vec<_>>(),
        "events": item.descriptions
    })
}

pub fn game_possessions(db: &Connection, id: &str) -> AtlasResult<Vec<Value>> {
    let args = [text(id)];
    let Some(game) = load_games(db, "g.league='NBA' AND g.game_id=?", &args)?.pop() else {
        return Ok(Vec::new());
    };
    let ledger = read_game(db, &game)?.ledger(&game, &BTreeMap::new());
    Ok(ledger
        .possessions
        .iter()
        .map(|item| possession_row(&game, item, None, &[]))
        .collect())
}

#[derive(Default)]
struct Metrics {
    seconds: f64,
    off: u64,
    def: u64,
    points_for: i64,
    points_against: i64,
    games: BTreeMap<String, (String, String)>,
}

impl Metrics {
    fn possession(&mut self, game: &Game, item: &Possession, side: usize) {
        if side == item.offense {
            self.off += 1;
            self.points_for += item.points;
        } else {
            self.def += 1;
            self.points_against += item.points;
        }
        self.game(game);
    }
    fn game(&mut self, game: &Game) {
        self.games
            .entry(game.id.clone())
            .or_insert_with(|| (game.name(), game.date.clone()));
    }
    fn merge(&mut self, other: &Self) {
        self.seconds += other.seconds;
        self.off += other.off;
        self.def += other.def;
        self.points_for += other.points_for;
        self.points_against += other.points_against;
        for (id, game) in &other.games {
            self.games.entry(id.clone()).or_insert_with(|| game.clone());
        }
    }
    fn row(&self, label: String, unit: &[String], opponent: &[String]) -> Value {
        let offensive = (self.off > 0).then(|| self.points_for as f64 * 100.0 / self.off as f64);
        let defensive =
            (self.def > 0).then(|| self.points_against as f64 * 100.0 / self.def as f64);
        json!({
            "label":label, "players":unit, "opponent_players":opponent,
            "minutes":self.seconds / 60.0, "off":self.off, "def":self.def, "possessions":self.off + self.def,
            "points_for":self.points_for, "points_against":self.points_against,
            "off_rating":offensive, "def_rating":defensive,
            "net_rating":offensive.zip(defensive).map(|(off,def)|off-def), "game_count":self.games.len(),
            "games":self.games.iter().map(|(id,(name,date))| json!({"game_id":id,"name":name,"date":date})).collect::<Vec<_>>()
        })
    }
}

fn subunit_metrics(
    units: &BTreeMap<Vec<String>, Metrics>,
    size: usize,
    seed: &[String],
) -> BTreeMap<Vec<String>, Metrics> {
    let mut result: BTreeMap<Vec<String>, Metrics> = BTreeMap::new();
    // Exact fives partition the audited sample, so summing each containing five
    // counts a possession or interval once for any particular pair or trio.
    for (unit, metrics) in units {
        let players: Vec<_> = unit
            .iter()
            .filter(|player| seed.is_empty() || seed.contains(player))
            .collect();
        for (i, first) in players.iter().enumerate() {
            for (j, second) in players.iter().enumerate().skip(i + 1) {
                if size == 2 {
                    result
                        .entry(vec![(*first).clone(), (*second).clone()])
                        .or_default()
                        .merge(metrics);
                } else {
                    for third in &players[j + 1..] {
                        result
                            .entry(vec![(*first).clone(), (*second).clone(), (*third).clone()])
                            .or_default()
                            .merge(metrics);
                    }
                }
            }
        }
    }
    result
}

fn options(db: &Connection, req: &Request) -> AtlasResult<Value> {
    let seasons = query(
        db,
        "SELECT DISTINCT season_year FROM core.game_all_leagues g
        JOIN core.fact_play_event e USING(game_id) WHERE g.league='NBA' ORDER BY season_year DESC",
        &[],
    )?;
    let label = team_label();
    let teams = query(db, &format!("SELECT DISTINCT cast(t.team_id AS VARCHAR) team_id,{label} name
        FROM core.dim_team t JOIN core.game_all_leagues g ON t.team_id IN (g.home_team_id,g.away_team_id)
        WHERE g.league='NBA' AND (?='' OR g.season_year=?) AND (?='' OR g.game_id=?)
        ORDER BY name,t.team_id::VARCHAR"), &[text(&req.season), text(&req.season), text(&req.game), text(&req.game)])?;
    Ok(json!({"seasons":seasons,"teams":teams}))
}

fn allows(req: &Request, item: &Possession, perspective: usize) -> bool {
    let offense = item.offense == perspective;
    let margin = if offense { item.margin } else { -item.margin };
    req.period.is_none_or(|period| period == item.period)
        && req.min_clock.is_none_or(|clock| clock <= item.start_clock)
        && req.max_clock.is_none_or(|clock| clock >= item.start_clock)
        && req.min_margin.is_none_or(|minimum| minimum <= margin)
        && req.max_margin.is_none_or(|maximum| maximum >= margin)
        && (req.start.is_empty()
            || serde_json::to_value(item.start)
                .ok()
                .and_then(|value| value.as_str().map(str::to_owned))
                .as_deref()
                == Some(&req.start))
        && (req.outcome.is_empty() || req.outcome == item.outcome)
        && (req.actor.is_empty() || item.actors.contains(&req.actor))
        && (req.side.is_empty() || (req.side == "offense") == offense)
        && (!req.clutch || item.clutch())
        && (!req.drop_heaves || !item.heave_window())
        && (req.garbage.is_empty()
            || req.garbage == "exclude" && item.garbage_time == Some(false)
            || req.garbage == "only" && item.garbage_time == Some(true)
            || req.garbage == "unknown" && item.garbage_time.is_none())
}

fn names_for(unit: &[String], names: &BTreeMap<String, String>) -> String {
    unit.iter()
        .map(|id| names.get(id).unwrap_or(id).as_str())
        .collect::<Vec<_>>()
        .join(" · ")
}

#[derive(Default)]
struct ContextMetrics {
    plays: u64,
    possessions: u64,
    points: i64,
}

fn add_context(metrics: &mut BTreeMap<Context, ContextMetrics>, item: &Possession) {
    let mut categories = BTreeSet::new();
    for play in &item.plays {
        let row = metrics.entry(play.context).or_default();
        row.plays += 1;
        row.points += play.points;
        categories.insert(play.context);
    }
    for category in categories {
        metrics.entry(category).or_default().possessions += 1;
    }
}

fn context_labels(
    req: &Request,
    game: &Game,
    input: &GameInputs,
) -> AtlasResult<BTreeMap<i64, Context>> {
    let mut labels = BTreeMap::new();
    for label in req.labels.iter().filter(|label| label.game_id == game.id) {
        let category = match label.context.as_str() {
            "transition" => Context::Transition,
            "half_court" => Context::HalfCourt,
            "putback" => Context::Putback,
            _ => return Err("Context labels accept transition, half_court, and putback.".into()),
        };
        let supported = input
            .events
            .iter()
            .any(|event| event.action == label.action && event.kind == "field_goal");
        if !supported
            || label.source.trim().is_empty()
            || labels.insert(label.action, category).is_some()
        {
            return Err(format!("Each imported label needs a unique eligible shot action and source (game {}, action {}).", game.id,label.action).into());
        }
    }
    Ok(labels)
}

fn validate(req: &Request) -> AtlasResult<()> {
    if req.included.len() + req.excluded.len() > 10 || req.labels.len() > 5000 {
        return Err("Too many players or play labels in one selection.".into());
    }
    let distinct: BTreeSet<_> = req.included.iter().chain(&req.excluded).collect();
    if distinct.len() != req.included.len() + req.excluded.len() {
        return Err("Choose each player once. A player cannot be both on and off.".into());
    }
    if let Some(size) = req.subunit_size {
        if !matches!(size, 2 | 3) {
            return Err("Choose pairs or trios.".into());
        }
        if !req.unit.is_empty()
            && (req.unit.len() != 5 || req.unit.iter().collect::<BTreeSet<_>>().len() != 5)
        {
            return Err("Choose five distinct players to limit the pair or trio ranking.".into());
        }
    }
    if (!req.team.is_empty() && req.team == req.opponent)
        || req
            .min_clock
            .zip(req.max_clock)
            .is_some_and(|(min, max)| min > max)
        || req
            .min_margin
            .zip(req.max_margin)
            .is_some_and(|(min, max)| min > max)
        || !req.from.is_empty() && !req.to.is_empty() && req.from > req.to
    {
        return Err("Check the filter bounds and select different teams.".into());
    }
    if !matches!(req.side.as_str(), "" | "offense" | "defense")
        || !matches!(req.garbage.as_str(), "" | "exclude" | "only" | "unknown")
    {
        return Err("Unknown possession filter.".into());
    }
    Ok(())
}

struct Analysis {
    coverage: Vec<Value>,
    players: BTreeMap<String, String>,
    team_players: BTreeSet<String>,
    unit_rows: BTreeMap<Vec<String>, Metrics>,
    matchups: BTreeMap<Vec<String>, Metrics>,
    combinations: BTreeMap<String, Metrics>,
    combination_units: BTreeMap<(String, Vec<String>), Metrics>,
    matching: Metrics,
    contexts: BTreeMap<Context, ContextMetrics>,
    possessions: Vec<Value>,
    found: usize,
    context_total: usize,
    unknown_garbage: usize,
    dropped: usize,
    lineup_possessions: usize,
    imported: usize,
}

impl Analysis {
    fn new() -> Self {
        Self {
            coverage: Vec::new(),
            players: BTreeMap::new(),
            team_players: BTreeSet::new(),
            unit_rows: BTreeMap::new(),
            matchups: BTreeMap::new(),
            combinations: BTreeMap::new(),
            combination_units: BTreeMap::new(),
            matching: Metrics::default(),
            contexts: BTreeMap::new(),
            possessions: Vec::new(),
            found: 0,
            context_total: 0,
            unknown_garbage: 0,
            dropped: 0,
            lineup_possessions: 0,
            imported: 0,
        }
    }
}

fn combination(floor: &BTreeSet<String>, req: &Request) -> (String, bool) {
    let membership = req
        .included
        .iter()
        .chain(&req.excluded)
        .map(|id| if floor.contains(id) { "On" } else { "Off" })
        .collect::<Vec<_>>()
        .join(" / ");
    (
        membership,
        req.included.iter().all(|id| floor.contains(id))
            && req.excluded.iter().all(|id| !floor.contains(id)),
    )
}

fn accumulate(
    db: &Connection,
    analysis: &mut Analysis,
    req: &Request,
    game: &Game,
) -> AtlasResult<()> {
    let input = read_game(db, game)?;
    let labels = context_labels(req, game, &input)?;
    let ledger = input.ledger(game, &labels);
    let side = if req.team.is_empty() {
        0
    } else {
        let Some(side) = game.teams.iter().position(|team| team == &req.team) else {
            return Ok(());
        };
        side
    };
    let common_game = !req.common_games
        || req.included.iter().chain(&req.excluded).all(|id| {
            ledger
                .intervals
                .iter()
                .any(|interval| interval.floor[side].contains(id))
        });
    analysis
        .team_players
        .extend(input.players[side].keys().cloned());
    analysis.players.extend(input.display);
    let complete = ledger.periods.iter().all(|period| period.reason.is_none());
    let box_comparison = (0..2).map(|team| {
        let computed = ledger.possessions.iter().filter(|item| item.offense == team).count();
        let reference = input.box_possessions[team];
        json!({"team":game.names[team], "sample_possessions":computed, "published_possessions":reference,
            "difference":reference.filter(|_|complete).map(|value| computed as f64 - value)})
    }).collect::<Vec<_>>();
    analysis.coverage.push(json!({
        "game_id":game.id, "game":game.name(), "game_date":game.date, "periods":ledger.periods,
        "possessions":ledger.possessions.len(), "lineup_minutes":ledger.intervals.iter().fold(0.0, |seconds, interval| seconds + interval.seconds) / 60.0,
        "administrative_points":ledger.administrative_points, "box_comparison":box_comparison, "complete":complete
    }));
    for interval in ledger.intervals {
        let own: Vec<_> = interval.floor[side].iter().cloned().collect();
        let unit = analysis.unit_rows.entry(own.clone()).or_default();
        unit.seconds += interval.seconds;
        unit.game(game);
        if req.unit == own {
            let opposing = analysis
                .matchups
                .entry(interval.floor[1 - side].iter().cloned().collect())
                .or_default();
            opposing.seconds += interval.seconds;
            opposing.game(game);
        }
        if common_game && (!req.included.is_empty() || !req.excluded.is_empty()) {
            let (membership, matches) = combination(&interval.floor[side], req);
            let bucket = analysis.combinations.entry(membership.clone()).or_default();
            bucket.seconds += interval.seconds;
            bucket.game(game);
            let unit = analysis
                .combination_units
                .entry((membership, own))
                .or_default();
            unit.seconds += interval.seconds;
            unit.game(game);
            if matches {
                analysis.matching.seconds += interval.seconds;
                analysis.matching.game(game);
            }
        }
    }
    for item in ledger.possessions {
        analysis.context_total += 1;
        analysis.unknown_garbage += usize::from(item.garbage_time.is_none());
        if !allows(req, &item, side) {
            analysis.dropped += 1;
            continue;
        }
        analysis.found += 1;
        if ((req.page * PAGE_SIZE)..((req.page + 1) * PAGE_SIZE)).contains(&(analysis.found - 1)) {
            analysis
                .possessions
                .push(possession_row(game, &item, Some(side), &req.labels));
        }
        add_context(&mut analysis.contexts, &item);
        analysis.imported += item
            .plays
            .iter()
            .filter(|play| labels.contains_key(&play.action))
            .count();
        let Some(floor) = &item.floor else {
            continue;
        };
        analysis.lineup_possessions += 1;
        let own: Vec<_> = floor[side].iter().cloned().collect();
        analysis
            .unit_rows
            .entry(own.clone())
            .or_default()
            .possession(game, &item, side);
        if req.unit == own {
            analysis
                .matchups
                .entry(floor[1 - side].iter().cloned().collect())
                .or_default()
                .possession(game, &item, side);
        }
        if common_game && (!req.included.is_empty() || !req.excluded.is_empty()) {
            let (membership, matches) = combination(&floor[side], req);
            analysis
                .combinations
                .entry(membership.clone())
                .or_default()
                .possession(game, &item, side);
            analysis
                .combination_units
                .entry((membership, own))
                .or_default()
                .possession(game, &item, side);
            if matches {
                analysis.matching.possession(game, &item, side);
            }
        }
    }
    Ok(())
}

pub fn run(db: &Connection, request: Value) -> AtlasResult<Value> {
    let req: Request = serde_json::from_value(request)?;
    validate(&req)?;
    if req.page > 1_000_000 {
        return Err("Page exceeds the result limit.".into());
    }
    if req.mode == "options" {
        return options(db, &req);
    }
    if req.game.is_empty() && (req.season.is_empty() || req.team.is_empty()) {
        return Err("Choose a season and team, or open Lineup analysis from a game.".into());
    }
    let (scope, args) = selection(&req);
    let mut games = load_games(db, &scope, &args)?;
    let capped = games.len() > MAX_GAMES;
    games.truncate(MAX_GAMES);
    if req
        .labels
        .iter()
        .any(|label| !games.iter().any(|game| game.id == label.game_id))
    {
        return Err("All imported play labels must belong to the selected games.".into());
    }
    let mut data = Analysis::new();
    for game in &games {
        accumulate(db, &mut data, &req, game)?;
    }
    let rank = |left: &(&Vec<String>, &Metrics), right: &(&Vec<String>, &Metrics)| {
        (right.1.off + right.1.def)
            .cmp(&(left.1.off + left.1.def))
            .then_with(|| right.1.seconds.total_cmp(&left.1.seconds))
            .then_with(|| left.0.cmp(right.0))
    };
    let mut units: Vec<_> = data
        .unit_rows
        .iter()
        .filter(|(_, row)| row.off + row.def >= req.min_possessions)
        .collect();
    units.sort_by(rank);
    let ranked_groups = req
        .subunit_size
        .map(|size| subunit_metrics(&data.unit_rows, size, &req.unit))
        .unwrap_or_default();
    let mut subunits: Vec<_> = ranked_groups
        .iter()
        .filter(|(_, row)| row.off + row.def >= req.min_possessions)
        .collect();
    subunits.sort_by(rank);
    let mut matchups: Vec<_> = data.matchups.iter().collect();
    matchups.sort_by(rank);
    let labels = data
        .team_players
        .iter()
        .map(|id| json!({"person_id":id, "name":data.players.get(id).unwrap_or(id)}))
        .collect::<Vec<_>>();
    Ok(json!({
        "games": data.coverage, "capped":capped, "players":labels, "game_label":games.first().filter(|_| !req.game.is_empty()).map(Game::name),
        "units":units.iter().map(|(players,row)| row.row(names_for(players,&data.players),players,&[])).collect::<Vec<_>>(),
        "subunits":subunits.iter().map(|(players,row)| row.row(names_for(players,&data.players),players,&[])).collect::<Vec<_>>(),
        "unit_label":names_for(&req.unit,&data.players),
        "matchups":matchups.iter().map(|(players,row)| row.row(names_for(players,&data.players),&req.unit,players)).collect::<Vec<_>>(),
        "combinations":data.combinations.iter().map(|(key,row)| {
            let mut record = row.row(key.clone(),&[],&[]);
            record["units"] = json!(data.combination_units.iter().filter(|((combination,_),_)| combination == key)
                .map(|((_,ids),unit)| unit.row(names_for(ids,&data.players),ids,&[])).collect::<Vec<_>>());
            record
        }).collect::<Vec<_>>(),
        "combination_players":req.included.iter().chain(&req.excluded).map(|id|data.players.get(id).unwrap_or(id)).collect::<Vec<_>>(),
        "matching":data.matching.row("Selected condition".to_owned(),&[],&[]),
        "contexts":data.contexts.iter().map(|(kind, metrics)| json!({"context":kind,"plays":metrics.plays,
            "possessions":metrics.possessions,"points":metrics.points,
            "points_per_play":metrics.points as f64 / metrics.plays as f64})).collect::<Vec<_>>(),
        "possessions":data.possessions, "found":data.found, "total":data.context_total, "dropped":data.dropped,
        "unknown_garbage":data.unknown_garbage,"lineup_possessions":data.lineup_possessions,"page_size":PAGE_SIZE,
        "imported":data.imported
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn players(ids: &str) -> Vec<String> {
        ids.chars().map(|id| id.to_string()).collect()
    }

    #[test]
    fn pairs_and_trios_aggregate_each_containing_five_once() {
        let seed = players("abcde");
        let overlapping = players("abcdf");
        let games = |ids: &[&str]| {
            ids.iter()
                .map(|id| (id.to_string(), (id.to_string(), "2020-01-01".to_owned())))
                .collect()
        };
        let units = BTreeMap::from([
            (
                seed.clone(),
                Metrics {
                    seconds: 60.0,
                    off: 3,
                    def: 1,
                    points_for: 4,
                    points_against: 1,
                    games: games(&["game-a"]),
                },
            ),
            (
                overlapping,
                Metrics {
                    seconds: 30.0,
                    off: 1,
                    def: 2,
                    points_for: 2,
                    points_against: 5,
                    games: games(&["game-a", "game-b"]),
                },
            ),
        ]);
        for (size, group, all_count) in [(2, "ab", 14), (3, "abc", 16)] {
            let ranked = subunit_metrics(&units, size, &[]);
            assert_eq!(ranked.len(), all_count);
            assert_eq!(
                ranked.values().map(|row| row.off + row.def).sum::<u64>(),
                70
            );
            let limited = subunit_metrics(&units, size, &seed);
            assert_eq!(limited.len(), 10);
            assert!(
                limited
                    .keys()
                    .all(|group| group.iter().all(|id| seed.contains(id)))
            );
            let row = &limited[&players(group)];
            assert_eq!((row.seconds, row.off, row.def), (90.0, 4, 3));
            assert_eq!(
                (row.points_for, row.points_against, row.games.len()),
                (6, 6, 2)
            );
            let record = row.row(group.to_owned(), &players(group), &[]);
            assert_eq!(record["possessions"], 7);
            assert_eq!(record["net_rating"], -50.0);
        }
    }

    #[test]
    fn no_filtered_possessions_does_not_zero_fill_ratings() {
        let units = BTreeMap::from([(
            players("abcde"),
            Metrics {
                seconds: 30.0,
                ..Metrics::default()
            },
        )]);
        let ranked = subunit_metrics(&units, 2, &[]);
        let row = ranked[&players("ab")].row("ab".to_owned(), &players("ab"), &[]);
        assert_eq!(row["minutes"], 0.5);
        assert_eq!(row["possessions"], 0);
        for field in ["off_rating", "def_rating", "net_rating"] {
            assert!(row[field].is_null());
        }
    }
}
