mod basketball;
mod catalog;
mod competition_finder;
mod db;
mod event_finder;
mod finder;
mod front_office;
mod game_analysis;
mod lineups;
mod people;
mod postseason;
mod score_feed;
mod scoreboard;
mod shooting;
mod workbench;

use std::path::PathBuf;

use db::{AtlasResult, Warehouse};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeatureArea {
    CompetitionFinder,
    EventFinder,
    Finder,
    FrontOffice,
    GameAnalysis,
    Lineups,
    Postseason,
    ScheduleDensity,
    Scoreboard,
    Shooting,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case", tag = "action")]
pub enum Action {
    Release {
        refresh: bool,
    },
    Home,
    Freshness,
    Season {
        league: String,
        year: String,
        month: String,
        day: String,
        stage: String,
        offset: u32,
    },
    Search {
        needle: String,
    },
    Game {
        id: String,
    },
    RecapReport {
        id: String,
    },
    Replay {
        id: String,
        cutoff: String,
    },
    Directory,
    Person {
        id: String,
    },
    PlayerRest {
        id: String,
        #[serde(flatten)]
        selection: people::PlayerRestSelection,
    },
    Team {
        id: String,
    },
    Detail {
        entity: String,
        id: String,
    },
    EntityGames {
        entity: String,
        id: String,
        year: String,
        league: String,
        offset: u32,
    },
    Transaction {
        id: String,
    },
    Workbench,
    MetricFields {
        cohort: workbench::Cohort,
    },
    Compare {
        cohort: workbench::Cohort,
    },
    Catalog,
    RecordPage {
        #[serde(flatten)]
        page: catalog::PageRequest,
    },
    CatalogPage {
        #[serde(flatten)]
        page: catalog::PageRequest,
    },
    Evaluate {
        name: String,
        inputs: Vec<String>,
    },
    Feature {
        area: FeatureArea,
        query: Value,
    },
}

#[derive(Deserialize)]
pub struct Request {
    pub generation: Option<String>,
    #[serde(flatten)]
    pub action: Action,
}

pub struct Atlas {
    warehouse: Warehouse,
}

impl Atlas {
    pub fn new(app_cache: PathBuf) -> Self {
        Self {
            warehouse: Warehouse::new(app_cache),
        }
    }

    pub fn request(&self, request: Request) -> Result<Value, String> {
        self.run(request).map_err(|error| error.to_string())
    }

    fn run(&self, request: Request) -> AtlasResult<Value> {
        if let Action::Release { refresh } = request.action {
            return Ok(json!(self.warehouse.release(refresh)?));
        }
        if let Action::Feature {
            area: FeatureArea::CompetitionFinder,
            query,
        } = request.action
        {
            let (path, spill) = self.warehouse.competition_data();
            return competition_finder::run(&path, &spill, query);
        }
        if let Action::Feature {
            area: FeatureArea::Scoreboard,
            ref query,
        } = request.action
            && query["kind"] == "live"
        {
            let (date, games) = self
                .warehouse
                .with_database(request.generation.as_deref(), |db| {
                    scoreboard::live_games(db, query)
                })?;
            return score_feed::read(&date, &games);
        }
        self.warehouse
            .with_database(request.generation.as_deref(), |db| match request.action {
                Action::Release { .. } => unreachable!(),
                Action::Home => basketball::home(db),
                Action::Freshness => basketball::freshness(db),
                Action::Season {
                    league,
                    year,
                    month,
                    day,
                    stage,
                    offset,
                } => basketball::season(db, &league, &year, &month, &day, &stage, offset),
                Action::Search { needle } => basketball::search(db, &needle),
                Action::Game { id } => basketball::game(db, &id),
                Action::RecapReport { id } => basketball::recap_report(db, &id),
                Action::Replay { id, cutoff } => basketball::replay(db, &id, &cutoff),
                Action::Directory => people::directory(db),
                Action::Person { id } => people::person(db, &id),
                Action::PlayerRest { id, selection } => people::player_rest(db, &id, &selection),
                Action::Team { id } => people::team(db, &id),
                Action::Detail { entity, id } => people::detail(db, &entity, &id),
                Action::EntityGames {
                    entity,
                    id,
                    year,
                    league,
                    offset,
                } => people::entity_games(db, &entity, &id, &year, &league, offset),
                Action::Transaction { id } => people::transaction(db, &id),
                Action::Workbench => workbench::index(db),
                Action::MetricFields { cohort } => workbench::fields(db, &cohort),
                Action::Compare { cohort } => workbench::compare(db, &cohort),
                Action::Catalog => catalog::list(db),
                Action::RecordPage { page } => catalog::with_labels(db, catalog::page(db, &page)?),
                Action::CatalogPage { page } => catalog::page(db, &page),
                Action::Evaluate { name, inputs } => catalog::evaluate(db, &name, &inputs),
                Action::Feature { area, query } => match area {
                    FeatureArea::CompetitionFinder => unreachable!(),
                    FeatureArea::EventFinder => event_finder::run(db, query),
                    FeatureArea::Finder => finder::run(db, query),
                    FeatureArea::FrontOffice => front_office::run(db, query),
                    FeatureArea::GameAnalysis => game_analysis::run(db, query),
                    FeatureArea::Lineups => lineups::run(db, query),
                    FeatureArea::Postseason => postseason::run(db, query),
                    FeatureArea::ScheduleDensity => basketball::schedule_density::run(db, query),
                    FeatureArea::Scoreboard => scoreboard::run(db, query),
                    FeatureArea::Shooting => shooting::run(db, query),
                },
            })
    }
}
