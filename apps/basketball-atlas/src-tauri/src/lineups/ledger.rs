use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::Value;

pub type Floor = [BTreeSet<String>; 2];

#[derive(Clone, Debug)]
pub struct Event {
    pub period: u32,
    pub action: i64,
    pub clock: f64,
    pub team: Option<usize>,
    pub person: Option<String>,
    pub kind: String,
    pub source: String,
    pub subtype: String,
    pub description: String,
    pub shot_points: Option<i64>,
    pub shot_made: Option<bool>,
    pub reported: [Option<i64>; 2],
}

impl Event {
    pub fn from_row(row: &Value, teams: &[String; 2]) -> Option<Self> {
        let as_text = |key: &str| row[key].as_str().unwrap_or_default().to_owned();
        Some(Self {
            period: row["period"].as_u64()?.try_into().ok()?,
            action: row["action_number"].as_i64()?,
            clock: row["seconds_remaining"].as_f64()?,
            team: row["team_id"]
                .as_str()
                .and_then(|id| teams.iter().position(|team| team == id)),
            person: row["person_id"].as_str().map(str::to_owned),
            kind: as_text("action_kind"),
            source: as_text("source_action"),
            subtype: as_text("source_subtype"),
            description: as_text("description"),
            shot_points: row["field_goal_value"].as_i64(),
            shot_made: row["shot_made"].as_bool(),
            reported: [
                row["reported_home_score"].as_i64(),
                row["reported_away_score"].as_i64(),
            ],
        })
    }

    fn description_contains(&self, needle: &str) -> bool {
        self.description.to_ascii_lowercase().contains(needle)
    }

    fn end(&self) -> bool {
        self.kind == "end_period" || (self.kind == "period" && self.subtype == "end")
    }

    fn rebound(&self) -> Option<bool> {
        match (self.kind.as_str(), self.subtype.as_str()) {
            ("offensive_rebound", _) | ("rebound", "offensive") => Some(true),
            ("defensive_rebound", _) | ("rebound", "defensive") => Some(false),
            _ => None,
        }
    }

    fn turnover(&self) -> bool {
        self.kind == "turnover"
            || self.kind.ends_with("_turnover")
            || matches!(
                self.kind.as_str(),
                "traveling" | "double_dribble" | "backcourt_violation"
            )
            || (self.kind.contains("violation") && self.description_contains("turnover"))
    }

    fn jump_ball(&self) -> bool {
        matches!(self.kind.as_str(), "jump_ball" | "jumpball")
    }

    fn administrative_throw(&self) -> bool {
        self.description_contains("technical")
            || self.source.to_ascii_lowercase().contains("technical")
            || self.subtype.to_ascii_lowercase().contains("technical")
            || self.description_contains("defensive 3 second")
            || self.description_contains("take foul")
            || self.description_contains("clear path")
            || self.description_contains("flagrant")
            || self.description_contains("away from play")
            || self.description_contains("away-from-play")
    }

    fn throw_position(&self) -> Option<(u8, u8)> {
        [&self.subtype, &self.source, &self.description]
            .into_iter()
            .find_map(|entry| {
                let mut words = entry.split_whitespace();
                let mut preceding = "";
                while let Some(token) = words.next() {
                    if token == "of"
                        && let Ok(first) = preceding.parse::<u8>()
                        && let Some(last) = words.next().and_then(|word| word.parse::<u8>().ok())
                        && first > 0
                        && first <= last
                        && last <= 3
                    {
                        return Some((first, last));
                    }
                    preceding = token;
                }
                None
            })
    }

    fn throw_points(&self, team: usize, score: [i64; 2]) -> Option<i64> {
        let text = self.description.to_ascii_lowercase();
        if text.contains("miss") {
            Some(0)
        } else if text.contains(" makes ") || text.contains(" pts)") || text.contains("made") {
            Some(1)
        } else {
            self.reported[team]
                .map(|reported| reported - score[team])
                .filter(|points| (0..=1).contains(points))
        }
    }

    fn live_actor(&self) -> bool {
        self.kind == "field_goal"
            || self.kind == "free_throw" && !self.administrative_throw()
            || self.rebound().is_some()
            || self.turnover()
            || self.kind == "steal"
    }
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Start {
    Period,
    MadeBasket,
    FreeThrows,
    DefensiveRebound,
    Steal,
    Turnover,
    JumpBall,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Context {
    Transition,
    HalfCourt,
    Putback,
    AfterSteal,
    AfterDefensiveRebound,
    QuickFollowup,
    Unknown,
}

#[derive(Clone, Debug)]
pub struct Play {
    pub action: i64,
    pub points: i64,
    pub context: Context,
}

#[derive(Clone, Debug)]
pub struct Possession {
    pub period: u32,
    pub offense: usize,
    pub start_action: i64,
    pub end_action: i64,
    pub start_clock: f64,
    pub end_clock: f64,
    pub margin: i64,
    pub points: i64,
    pub start: Start,
    pub outcome: &'static str,
    pub floor: Option<Floor>,
    pub starters_on_floor: Option<usize>,
    pub garbage_time: Option<bool>,
    pub plays: Vec<Play>,
    pub descriptions: Vec<String>,
    pub actors: BTreeSet<String>,
}

impl Possession {
    pub fn heave_window(&self) -> bool {
        self.period <= 3 && self.start_clock <= 4.0
    }

    pub fn clutch(&self) -> bool {
        self.period >= 4 && self.start_clock <= 300.0 && self.margin.abs() <= 5
    }

    fn append(&mut self, event: &Event) {
        if let Some(actor) = &event.person {
            self.actors.insert(actor.clone());
        }
        if !event.description.is_empty() {
            self.descriptions.push(event.description.clone());
        }
    }

    fn finish(&mut self, event: &Event, outcome: &'static str, floor: &Option<Floor>) {
        self.end_action = event.action;
        self.end_clock = event.clock;
        self.outcome = outcome;
        self.floor = floor.clone();
    }
}

#[derive(Clone, Debug)]
pub struct Interval {
    pub seconds: f64,
    pub floor: Floor,
}

#[derive(Default)]
pub struct Ledger {
    pub possessions: Vec<Possession>,
    pub intervals: Vec<Interval>,
    pub periods: Vec<PeriodCoverage>,
    pub administrative_points: i64,
}

#[derive(Serialize)]
pub struct PeriodCoverage {
    pub period: u32,
    pub possessions: usize,
    pub lineup_seconds: f64,
    pub reason: Option<&'static str>,
    pub first_error_action: Option<i64>,
    pub lineup_reason: Option<&'static str>,
}

#[derive(Clone)]
struct Opening {
    kind: Start,
    action: i64,
    clock: f64,
    score: [i64; 2],
    floor: Option<Floor>,
}

fn attributed_context(
    play: &Event,
    possession: &Possession,
    rebound_clock: Option<f64>,
    labels: &BTreeMap<i64, Context>,
) -> Context {
    if let Some(context) = labels.get(&play.action) {
        return *context;
    }
    if rebound_clock.is_some_and(|clock| (0.0..=3.0).contains(&(clock - play.clock))) {
        return Context::QuickFollowup;
    }
    if possession.plays.is_empty() && (0.0..=7.0).contains(&(possession.start_clock - play.clock)) {
        return match possession.start {
            Start::Steal => Context::AfterSteal,
            Start::DefensiveRebound => Context::AfterDefensiveRebound,
            _ => Context::Unknown,
        };
    }
    Context::Unknown
}

fn same_clock(first: f64, second: f64) -> bool {
    (first - second).abs() < 0.01
}

fn during_garbage_time(
    period: u32,
    clock: f64,
    margin: i64,
    starters: Option<usize>,
) -> Option<bool> {
    if period != 4 {
        return Some(false);
    }
    let threshold = if clock > 540.0 {
        25
    } else if clock > 360.0 {
        20
    } else {
        10
    };
    if margin.abs() < threshold {
        return Some(false);
    }
    starters.map(|players| players <= 2)
}

fn exact_name(name: &str) -> String {
    name.trim().to_lowercase().replace('’', "'")
}

fn apply_substitutions(
    floor: &mut Option<Floor>,
    batch: &[Event],
    players: &[BTreeMap<String, String>; 2],
) {
    let Some(mut next) = floor.take() else {
        return;
    };
    let mut removed: Floor = Default::default();
    let mut added: Floor = Default::default();
    for sub in batch {
        let (Some(side), Some(person)) = (sub.team, &sub.person) else {
            return;
        };
        match sub.subtype.as_str() {
            "in" => {
                added[side].insert(person.clone());
            }
            "out" => {
                removed[side].insert(person.clone());
            }
            _ => {
                let Some((_, name)) = sub.description.split_once(" enters the game for ") else {
                    return;
                };
                let name = exact_name(name);
                let mut candidates = next[side]
                    .iter()
                    .filter(|id| players[side].get(*id) == Some(&name));
                let Some(outgoing) = candidates.next() else {
                    return;
                };
                if candidates.next().is_some() {
                    return;
                }
                removed[side].insert(outgoing.clone());
                added[side].insert(person.clone());
            }
        }
    }
    for side in 0..2 {
        if removed[side].len() != added[side].len()
            || !removed[side].is_subset(&next[side])
            || added[side]
                .iter()
                .any(|person| next[side].contains(person) && !removed[side].contains(person))
        {
            return;
        }
        next[side].retain(|person| !removed[side].contains(person));
        next[side].append(&mut added[side]);
    }
    if valid_floor(&next) {
        *floor = Some(next);
    }
}

fn valid_floor(floor: &Floor) -> bool {
    floor[0].len() == 5 && floor[1].len() == 5 && floor[0].is_disjoint(&floor[1])
}

fn has_and_one(event: &Event, later: &[Event]) -> bool {
    later
        .iter()
        .take_while(|other| (0.0..=1.25).contains(&(event.clock - other.clock)))
        .find(|other| {
            other.kind == "field_goal"
                || other.turnover()
                || other.kind == "free_throw" && !other.administrative_throw()
        })
        .is_some_and(|other| {
            other.kind == "free_throw"
                && other.team == event.team
                && other.person == event.person
                && other.throw_position() == Some((1, 1))
        })
}

pub struct Input<'a> {
    pub events: &'a [Event],
    pub periods: &'a BTreeMap<u32, [Option<i64>; 2]>,
    pub final_score: [i64; 2],
    pub starters: Floor,
    pub players: &'a [BTreeMap<String, String>; 2],
    pub labels: &'a BTreeMap<i64, Context>,
    pub clock: ClockFormat,
}

#[derive(Clone, Copy)]
pub struct ClockFormat {
    pub regulation_periods: u32,
    pub regulation_seconds: Option<f64>,
    pub overtime_seconds: Option<f64>,
}

impl ClockFormat {
    fn period_seconds(self, period: u32) -> Option<f64> {
        if period <= self.regulation_periods {
            self.regulation_seconds
        } else {
            self.overtime_seconds
        }
    }
}

impl Default for ClockFormat {
    fn default() -> Self {
        Self {
            regulation_periods: 4,
            regulation_seconds: Some(720.0),
            overtime_seconds: Some(300.0),
        }
    }
}

pub fn reconstruct(input: Input<'_>) -> Ledger {
    let mut result = Ledger::default();
    let mut score = [0, 0];
    let mut score_known = true;
    let mut floor = valid_floor(&input.starters).then(|| input.starters.clone());
    let last_period = input.periods.keys().next_back().copied().unwrap_or(0);
    let checked_final = last_period >= input.clock.regulation_periods
        && (1..=last_period).all(|period| {
            input
                .periods
                .get(&period)
                .is_some_and(|points| points.iter().all(Option::is_some))
        })
        && (0..2).all(|side| {
            input
                .periods
                .values()
                .map(|points| points[side].unwrap_or(0))
                .sum::<i64>()
                == input.final_score[side]
        });

    for period in 1..=last_period.max(input.clock.regulation_periods) {
        let timed_seconds = input.clock.period_seconds(period);
        let range_start = input.events.partition_point(|event| event.period < period);
        let range_end = input.events.partition_point(|event| event.period <= period);
        let events = &input.events[range_start..range_end];
        let box_score = input
            .periods
            .get(&period)
            .and_then(|points| Some([points[0]?, points[1]?]));
        let last_clock = events
            .iter()
            .find(|event| event.end())
            .map(|event| event.clock);
        let mut coverage = PeriodCoverage {
            period,
            possessions: 0,
            lineup_seconds: 0.0,
            reason: None,
            first_error_action: None,
            lineup_reason: None,
        };
        if let Some(length) = timed_seconds
            && checked_final
            && score_known
            && !events.is_empty()
            && last_clock.is_some_and(|clock| same_clock(clock, 0.0))
        {
            let analyzed = analyze_period(
                events,
                period,
                length,
                score,
                floor.take(),
                &input.starters,
                input.players,
                input.labels,
            );
            floor = analyzed.floor;
            coverage.lineup_seconds = analyzed
                .intervals
                .iter()
                .fold(0.0, |total, interval| total + interval.seconds);
            coverage.lineup_reason = analyzed.lineup_reason;
            result.intervals.extend(analyzed.intervals);
            if box_score.is_some_and(|expected| {
                (0..2).all(|side| analyzed.score[side] - score[side] == expected[side])
            }) && analyzed.valid
            {
                coverage.possessions = analyzed.possessions.len();
                result.possessions.extend(analyzed.possessions);
                result.administrative_points += analyzed.admin;
            } else {
                coverage.reason = Some(
                    analyzed
                        .reason
                        .unwrap_or("Play scoring does not match the published period totals"),
                );
                coverage.first_error_action = analyzed.first_error_action;
            }
        } else {
            coverage.reason = Some(if timed_seconds.is_none() {
                "Untimed game format"
            } else if !checked_final {
                "Complete period scores do not reconcile with the published final"
            } else if events.is_empty() {
                "No events for this period"
            } else if !score_known {
                "Opening score is unavailable"
            } else {
                "No verified period-end event"
            });
            floor = None;
        }
        if let Some(points) = box_score {
            for side in 0..2 {
                score[side] += points[side];
            }
        } else {
            score_known = false;
        }
        result.periods.push(coverage);
    }

    // When a late comeback makes the game competitive again, earlier fourth-quarter
    // stretches remain part of the competitive sample.
    let mut competitive_later = false;
    for item in result
        .possessions
        .iter_mut()
        .rev()
        .filter(|item| item.period == 4)
    {
        if item.garbage_time == Some(false) {
            competitive_later = true;
        }
        if competitive_later && item.garbage_time == Some(true) {
            item.garbage_time = Some(false);
        }
    }
    result
}

struct Period {
    possessions: Vec<Possession>,
    intervals: Vec<Interval>,
    floor: Option<Floor>,
    score: [i64; 2],
    admin: i64,
    valid: bool,
    reason: Option<&'static str>,
    first_error_action: Option<i64>,
    lineup_reason: Option<&'static str>,
}

impl Period {
    fn invalid(&mut self, event: &Event, reason: &'static str) {
        self.valid = false;
        if self.reason.is_none() {
            self.reason = Some(reason);
            self.first_error_action = Some(event.action);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn analyze_period(
    events: &[Event],
    period: u32,
    length: f64,
    score: [i64; 2],
    floor: Option<Floor>,
    starters: &Floor,
    players: &[BTreeMap<String, String>; 2],
    labels: &BTreeMap<i64, Context>,
) -> Period {
    let mut result = Period {
        possessions: Vec::new(),
        intervals: Vec::new(),
        floor,
        score,
        admin: 0,
        valid: true,
        reason: None,
        first_error_action: None,
        lineup_reason: None,
    };
    let mut opening = Opening {
        kind: Start::Period,
        action: events[0].action,
        clock: length,
        score,
        floor: result.floor.clone(),
    };
    let mut current: Option<Possession> = None;
    let mut expected_offense = None;
    let mut previous_clock = length;
    let mut rebound_clock = None;
    let mut throw_trip: Option<(usize, Option<String>, u8, u8, i64)> = None;
    let mut advance = 0;
    let mut lineup_reason = result
        .floor
        .is_none()
        .then_some("No verified opening lineup");
    let mut floor_at_clock = result.floor.clone();
    let mut seen_end = false;

    while advance < events.len() {
        let event = &events[advance];
        advance += 1;
        let clock = event.clock.clamp(0.0, length);
        if clock > previous_clock + 0.05 && event.live_actor() {
            result.invalid(event, "Live action moved the game clock backward");
        }
        if clock < previous_clock - 0.001 {
            if let Some(floor) = &result.floor {
                result.intervals.push(Interval {
                    seconds: previous_clock - clock,
                    floor: floor.clone(),
                });
            }
            previous_clock = clock;
            floor_at_clock = result.floor.clone();
        }
        if event.kind == "substitution" {
            let start = advance - 1;
            while events.get(advance).is_some_and(|next| {
                next.kind == "substitution" && same_clock(next.clock, event.clock)
            }) {
                advance += 1;
            }
            let was_known = result.floor.is_some();
            apply_substitutions(&mut result.floor, &events[start..advance], players);
            // At the start of a period, use the post-substitution group for context.
            if current.is_none() && same_clock(clock, length) {
                opening.floor = result.floor.clone();
            }
            if was_known && result.floor.is_none() {
                lineup_reason.get_or_insert("A substitution could not be verified");
            }
            continue;
        }
        if event.end() {
            if let Some(mut item) = current.take() {
                item.append(event);
                item.finish(event, "Period end", &result.floor);
                result.possessions.push(item);
            }
            seen_end = true;
            continue;
        }
        if seen_end {
            if event.live_actor() {
                result.invalid(event, "Live play follows the recorded period end");
            }
            continue;
        }
        let team = event.team;
        if event.live_actor()
            && let (Some(side), Some(person), Some(floor)) = (team, &event.person, &result.floor)
            && !floor[side].contains(person)
            && !floor_at_clock
                .as_ref()
                .is_some_and(|prior| prior[side].contains(person))
        {
            lineup_reason.get_or_insert("An event actor falls outside the reconstructed lineup");
        }

        if event.kind == "free_throw" && event.administrative_throw() {
            if let Some(side) = team
                && let Some(points) = event.throw_points(side, result.score)
            {
                result.score[side] += points;
                result.admin += points;
                if current.is_none() {
                    opening.score = result.score;
                }
                if let Some(item) = &mut current {
                    item.append(event);
                }
            } else {
                result.invalid(event, "Administrative free-throw points are unresolved");
            }
            continue;
        }

        if event.jump_ball() {
            if let Some(side) = team {
                let credited_turnover_follows = events[advance..]
                    .iter()
                    .take_while(|other| same_clock(other.clock, event.clock))
                    .find(|other| {
                        other.turnover() || other.kind == "field_goal" || other.kind == "free_throw"
                    })
                    .is_some_and(|other| other.turnover() && other.team == Some(1 - side));
                if credited_turnover_follows {
                    continue;
                }
                if let Some(mut item) = current.take() {
                    if item.offense != side {
                        item.append(event);
                        item.finish(event, "Jump ball", &result.floor);
                        result.possessions.push(item);
                    } else {
                        current = Some(item);
                        continue;
                    }
                }
                expected_offense = Some(side);
                opening = Opening {
                    kind: Start::JumpBall,
                    action: event.action,
                    clock: event.clock,
                    score: result.score,
                    floor: result.floor.clone(),
                };
            }
            continue;
        }

        let terminal_rebound = event.rebound() == Some(false) && current.is_some();
        let work = event.kind == "field_goal" || event.kind == "free_throw" || event.turnover();
        if !work && !terminal_rebound {
            if event.rebound() == Some(true)
                && let Some(item) = &mut current
            {
                if team.is_some_and(|side| side != item.offense) {
                    result.invalid(
                        event,
                        "Offensive rebound conflicts with the current offense",
                    );
                }
                if event.person.is_some() {
                    rebound_clock = Some(event.clock);
                }
            }
            if let Some(item) = &mut current {
                item.append(event);
            }
            continue;
        }

        let inferred_team = match (team, terminal_rebound, current.as_ref()) {
            (None, true, Some(item))
                if event.person.is_none() && event.description_contains("team") =>
            {
                Some(1 - item.offense)
            }
            (None, false, Some(item))
                if event.turnover()
                    && event.person.is_none()
                    && event.description_contains("team turnover") =>
            {
                Some(item.offense)
            }
            _ => team,
        };
        let Some(side) = inferred_team else {
            result.invalid(event, "Event team is unresolved");
            continue;
        };
        let offense = if terminal_rebound { 1 - side } else { side };
        if current.is_none() {
            if expected_offense.is_some_and(|expected| expected != offense) {
                // An explicit opening jump-ball owner is not available in every feed.
                // Opposing substantive actions are otherwise a missing control change.
                result.invalid(
                    event,
                    "Opening offense conflicts with the preceding control change",
                );
            }
            let starters_on_floor = opening.floor.as_ref().map(|floor| {
                (0..2)
                    .map(|index| floor[index].intersection(&starters[index]).count())
                    .sum()
            });
            let margin = opening.score[offense] - opening.score[1 - offense];
            current = Some(Possession {
                period,
                offense,
                start_action: opening.action,
                end_action: event.action,
                start_clock: opening.clock,
                end_clock: event.clock,
                margin,
                points: 0,
                start: opening.kind,
                outcome: "",
                floor: None,
                starters_on_floor,
                garbage_time: during_garbage_time(period, opening.clock, margin, starters_on_floor),
                plays: Vec::new(),
                descriptions: Vec::new(),
                actors: BTreeSet::new(),
            });
        }
        let item = current.as_mut().expect("possession initialized");
        if item.offense != offense {
            result.invalid(event, "Event team conflicts with the current offense");
        }
        item.append(event);
        let terminal = if terminal_rebound {
            Some(("Defensive rebound", Start::DefensiveRebound))
        } else if event.kind == "field_goal" {
            if throw_trip.take().is_some() {
                result.invalid(event, "Shot interrupts an incomplete free-throw trip");
            }
            let Some(made) = event.shot_made else {
                result.invalid(event, "Field-goal result is missing");
                continue;
            };
            let Some(value) = event.shot_points else {
                result.invalid(event, "Field-goal value is missing");
                continue;
            };
            let points = if made { value } else { 0 };
            item.points += points;
            result.score[side] += points;
            let context = attributed_context(event, item, rebound_clock.take(), labels);
            item.plays.push(Play {
                action: event.action,
                points,
                context,
            });
            (made && !has_and_one(event, &events[advance..]))
                .then_some(("Made basket", Start::MadeBasket))
        } else if event.kind == "free_throw" {
            let Some((part, total)) = event.throw_position() else {
                result.invalid(event, "Free-throw trip position is missing");
                continue;
            };
            let Some(points) = event.throw_points(side, result.score) else {
                result.invalid(event, "Free-throw result is missing");
                continue;
            };
            item.points += points;
            result.score[side] += points;
            let previous_points = if part == 1 {
                if throw_trip.take().is_some() {
                    result.invalid(
                        event,
                        "A new free-throw trip began before the preceding trip ended",
                    );
                }
                0
            } else {
                match throw_trip.take() {
                    Some((team, person, prior, size, points))
                        if team == side
                            && person == event.person
                            && prior + 1 == part
                            && size == total =>
                    {
                        points
                    }
                    _ => {
                        result.invalid(event, "Free-throw trip members or order do not reconcile");
                        0
                    }
                }
            };
            if part == total {
                let and_one = item.plays.last().is_some_and(|play| play.points > 1)
                    && events[..advance - 1]
                        .iter()
                        .rev()
                        .take_while(|other| (0.0..=1.25).contains(&(other.clock - event.clock)))
                        .any(|other| {
                            other.kind == "field_goal"
                                && other.shot_made == Some(true)
                                && other.person == event.person
                        });
                if and_one {
                    item.plays
                        .last_mut()
                        .expect("and-one follows a shot")
                        .points += points;
                } else {
                    let context = attributed_context(event, item, rebound_clock.take(), labels);
                    item.plays.push(Play {
                        action: event.action,
                        points: previous_points + points,
                        context,
                    });
                }
                (points == 1).then_some(("Made final free throw", Start::FreeThrows))
            } else {
                throw_trip = Some((
                    side,
                    event.person.clone(),
                    part,
                    total,
                    previous_points + points,
                ));
                None
            }
        } else {
            let stolen = event.description_contains("steals")
                || event.description_contains(" steal")
                || events[advance..]
                    .iter()
                    .take_while(|other| same_clock(other.clock, event.clock))
                    .any(|other| other.kind == "steal" && other.team == Some(1 - side));
            let context = attributed_context(event, item, rebound_clock.take(), labels);
            item.plays.push(Play {
                action: event.action,
                points: 0,
                context,
            });
            Some((
                "Turnover",
                if stolen {
                    Start::Steal
                } else {
                    Start::Turnover
                },
            ))
        };

        if let Some((outcome, next_start)) = terminal {
            if throw_trip.take().is_some() {
                result.invalid(
                    event,
                    "Control changes during an incomplete free-throw trip",
                );
            }
            let mut item = current.take().expect("terminal action has a possession");
            item.finish(event, outcome, &result.floor);
            result.possessions.push(item);
            expected_offense = Some(1 - offense);
            opening = Opening {
                kind: next_start,
                action: event.action,
                clock: event.clock,
                score: result.score,
                floor: result.floor.clone(),
            };
            rebound_clock = None;
        }
    }
    if throw_trip.is_some() || !seen_end {
        result.invalid(
            &events[events.len() - 1],
            "Period close or final free-throw trip is incomplete",
        );
    }
    result.lineup_reason = lineup_reason;
    if lineup_reason.is_some() || result.floor.is_none() {
        result.floor = None;
        result.intervals.clear();
        for item in &mut result.possessions {
            item.floor = None;
            item.starters_on_floor = None;
            item.garbage_time =
                during_garbage_time(item.period, item.start_clock, item.margin, None);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(
        action: i64,
        clock: f64,
        side: Option<usize>,
        person: Option<&str>,
        kind: &str,
        desc: &str,
    ) -> Event {
        Event {
            period: 1,
            action,
            clock,
            team: side,
            person: person.map(str::to_owned),
            kind: kind.to_owned(),
            source: String::new(),
            subtype: String::new(),
            description: desc.to_owned(),
            shot_points: None,
            shot_made: None,
            reported: [None, None],
        }
    }

    fn shot(action: i64, clock: f64, side: usize, person: &str, points: i64, made: bool) -> Event {
        Event {
            shot_points: Some(points),
            shot_made: Some(made),
            ..event(
                action,
                clock,
                Some(side),
                Some(person),
                "field_goal",
                "Shot",
            )
        }
    }

    fn eligible() -> Floor {
        [1..=5, 11..=15].map(|members| members.map(|id| id.to_string()).collect())
    }

    #[test]
    fn steals_and_putbacks_are_distinct_plays_and_an_and_one_keeps_its_possession() {
        let starters = eligible();
        let events = [
            event(1, 720.0, None, None, "start_period", "Start"),
            event(
                2,
                700.0,
                Some(0),
                Some("1"),
                "bad_pass_turnover",
                "Player steals",
            ),
            shot(3, 696.0, 1, "11", 2, false),
            event(
                4,
                695.0,
                Some(1),
                Some("12"),
                "offensive_rebound",
                "Player rebound",
            ),
            shot(5, 694.0, 1, "12", 2, true),
            event(
                6,
                694.0,
                Some(1),
                Some("12"),
                "free_throw",
                "Player makes free throw 1 of 1",
            ),
            event(
                7,
                690.0,
                Some(1),
                Some("13"),
                "free_throw",
                "Player makes technical free throw",
            ),
            shot(8, 683.0, 0, "1", 2, false),
            event(
                9,
                681.0,
                Some(1),
                Some("11"),
                "defensive_rebound",
                "Player rebound",
            ),
            event(
                10,
                675.0,
                Some(1),
                Some("11"),
                "free_throw",
                "Player makes free throw 1 of 2",
            ),
            event(
                11,
                675.0,
                Some(1),
                Some("11"),
                "free_throw",
                "Player makes free throw 2 of 2",
            ),
            event(12, 0.0, None, None, "end_period", "End period"),
        ];
        let observed = analyze_period(
            &events,
            1,
            720.0,
            [0, 0],
            Some(starters.clone()),
            &starters,
            &Default::default(),
            &Default::default(),
        );
        assert!(observed.valid);
        assert_eq!(observed.score, [0, 6]);
        assert_eq!(observed.admin, 1);
        assert_eq!(observed.possessions.len(), 4);
        let putback = &observed.possessions[1];
        assert_eq!(putback.points, 3);
        assert_eq!(putback.start, Start::Steal);
        assert_eq!(putback.start_action, 2);
        assert_eq!(putback.end_action, 6);
        assert_eq!(putback.plays.len(), 2);
        assert_eq!(putback.plays[0].context, Context::AfterSteal);
        assert_eq!(putback.plays[1].context, Context::QuickFollowup);
        assert_eq!(observed.possessions[2].margin, -4);
        assert_eq!(observed.possessions[3].start, Start::DefensiveRebound);
        assert_eq!(observed.possessions[3].plays.len(), 1);
        assert_eq!(
            observed.possessions[3].plays[0].context,
            Context::AfterDefensiveRebound
        );
        assert_eq!(
            observed.intervals.iter().map(|i| i.seconds).sum::<f64>(),
            720.0
        );
    }

    #[test]
    fn same_clock_substitutions_preserve_five_and_do_not_duplicate_possession() {
        let starters = eligible();
        let mut out = event(3, 700.0, Some(0), Some("1"), "substitution", "SUB out");
        out.subtype = "out".to_owned();
        let mut incoming = event(2, 700.0, Some(0), Some("6"), "substitution", "SUB in");
        incoming.subtype = "in".to_owned();
        let events = [
            event(1, 720.0, None, None, "start_period", "Start"),
            incoming,
            out,
            shot(4, 700.0, 0, "6", 2, true),
            event(
                5,
                700.0,
                Some(1),
                Some("16"),
                "substitution",
                "S. Sixth enters the game for S. Starter",
            ),
            shot(6, 690.0, 1, "16", 3, true),
            event(7, 0.0, None, None, "end_period", "End period"),
        ];
        let mut names: [BTreeMap<String, String>; 2] = Default::default();
        names[1].insert("11".to_owned(), "s. starter".to_owned());
        let observed = analyze_period(
            &events,
            1,
            720.0,
            [0, 0],
            Some(starters.clone()),
            &starters,
            &names,
            &Default::default(),
        );
        assert!(observed.valid);
        assert_eq!(observed.score, [2, 3]);
        assert_eq!(observed.possessions.len(), 2);
        assert!(observed.possessions[0].floor.as_ref().unwrap()[0].contains("6"));
        assert!(observed.possessions[0].floor.as_ref().unwrap()[1].contains("11"));
        assert!(observed.possessions[1].floor.as_ref().unwrap()[1].contains("16"));
        assert!(
            observed
                .intervals
                .iter()
                .all(|interval| valid_floor(&interval.floor))
        );
        assert_eq!(
            observed.intervals.iter().map(|i| i.seconds).sum::<f64>(),
            720.0
        );
    }

    #[test]
    fn lineup_gap_preserves_verified_possessions_and_unknown_garbage_time() {
        let starters = eligible();
        let events = [
            event(1, 720.0, None, None, "start_period", "Start"),
            event(
                2,
                700.0,
                Some(0),
                Some("6"),
                "substitution",
                "Unknown outgoing player",
            ),
            shot(3, 698.0, 0, "6", 2, true),
            event(4, 0.0, None, None, "end_period", "End period"),
        ];
        let observed = analyze_period(
            &events,
            4,
            720.0,
            [60, 30],
            Some(starters.clone()),
            &starters,
            &Default::default(),
            &Default::default(),
        );
        assert!(observed.valid);
        assert_eq!(observed.possessions.len(), 1);
        assert!(observed.possessions[0].floor.is_none());
        assert_eq!(observed.possessions[0].garbage_time, None);
        assert!(observed.intervals.is_empty());
    }

    #[test]
    fn context_boundaries_and_overtime_use_starting_state() {
        assert_eq!(during_garbage_time(4, 541.0, -24, Some(2)), Some(false));
        assert_eq!(during_garbage_time(4, 541.0, -25, Some(2)), Some(true));
        assert_eq!(during_garbage_time(4, 540.0, 20, Some(2)), Some(true));
        assert_eq!(during_garbage_time(4, 360.0, 10, Some(2)), Some(true));
        assert_eq!(during_garbage_time(4, 360.0, 10, Some(3)), Some(false));
        assert_eq!(during_garbage_time(5, 1.0, 25, Some(1)), Some(false));
        let mut row = Possession {
            period: 3,
            offense: 0,
            start_action: 1,
            end_action: 2,
            start_clock: 4.0,
            end_clock: 0.0,
            margin: 5,
            points: 0,
            start: Start::Turnover,
            outcome: "Period end",
            floor: None,
            starters_on_floor: None,
            garbage_time: None,
            plays: Vec::new(),
            descriptions: Vec::new(),
            actors: BTreeSet::new(),
        };
        assert!(row.heave_window());
        assert!(!row.clutch());
        row.period = 5;
        row.start_clock = 300.0;
        assert!(!row.heave_window());
        assert!(row.clutch());
        row.margin = -6;
        assert!(!row.clutch());
    }

    #[test]
    fn independent_period_and_final_scores_gate_coverage() {
        let starters = eligible();
        let mut events = Vec::new();
        for period in 1..=4 {
            for mut event in [
                shot(i64::from(period) * 10 + 1, 700.0, 0, "1", 2, true),
                event(
                    i64::from(period) * 10 + 2,
                    0.0,
                    None,
                    None,
                    "end_period",
                    "End",
                ),
            ] {
                event.period = period;
                events.push(event);
            }
        }
        let periods = BTreeMap::from([
            (1, [Some(2), Some(0)]),
            (2, [Some(2), Some(0)]),
            (3, [Some(2), Some(0)]),
            (4, [Some(2), Some(0)]),
        ]);
        let run = |final_score| {
            reconstruct(Input {
                events: &events,
                periods: &periods,
                final_score,
                starters: starters.clone(),
                players: &Default::default(),
                labels: &Default::default(),
                clock: ClockFormat::default(),
            })
        };
        assert_eq!(run([8, 0]).possessions.len(), 4);
        assert_eq!(run([10, 0]).possessions.len(), 0);
    }
}
