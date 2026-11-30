use duckdb::types::Value as Bind;
use serde::Deserialize;

use crate::db::{AtlasResult, text};

use super::Filters;

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub(super) struct GameContext {
    pub game_ordinal: Option<u32>,
    pub game_ordinal_through: Option<u32>,
    pub ordinal_scope: String,
    pub playoff_round: String,
    pub series_game_number: Option<u32>,
    pub playoff_seed: Option<u32>,
    pub opponent_seed: Option<u32>,
    pub venue_status: String,
    pub game_duration: String,
    pub through_quarter: Option<u32>,
    pub quarter_margin_min: Option<i32>,
    pub quarter_margin_max: Option<i32>,
}

impl GameContext {
    pub(super) fn is_active(&self) -> bool {
        self.game_ordinal.is_some()
            || self.game_ordinal_through.is_some()
            || self.is_playoff()
            || !self.venue_status.is_empty()
            || !self.game_duration.is_empty()
            || self.through_quarter.is_some()
            || self.quarter_margin_min.is_some()
            || self.quarter_margin_max.is_some()
    }

    pub(super) fn is_playoff(&self) -> bool {
        !self.playoff_round.is_empty()
            || self.series_game_number.is_some()
            || self.playoff_seed.is_some()
            || self.opponent_seed.is_some()
    }
}

// Recognized, published round labels from core.dim_game. Earlier brackets can
// infer some rounds, but inferred rounds do not satisfy this exact-label filter.
const PUBLISHED_ROUND: &str = "
    CASE WHEN b.season_type = 'Playoffs' THEN
        CASE
            WHEN lower(trim(b.game_label)) IN ('nba finals', 'finals') THEN 'finals'
            WHEN lower(replace(trim(b.game_label), ' - ', ' ')) IN
                ('east first round', 'west first round', 'first round', 'opening round') THEN 'first_round'
            WHEN lower(replace(trim(b.game_label), ' - ', ' ')) IN
                ('east conf. semifinals', 'west conf. semifinals') THEN 'semifinals'
            WHEN lower(replace(trim(b.game_label), ' - ', ' ')) IN
                ('east conf. finals', 'west conf. finals') THEN 'subdivision_finals'
            WHEN b.season_year = '1953-54' AND lower(trim(b.game_label)) IN ('east -', 'west -') THEN 'round_robin'
        END
    END";

const PLAYER_APPEARANCES: &str = "
    SELECT DISTINCT g.game_id, p.person_id AS entity_id, g.league, g.season_year,
           g.season_type, g.game_date, native.game_datetime_est
    FROM core.game_all_leagues g
    JOIN (
        SELECT game_id, person_id FROM core.fact_player_game_stats WHERE participation_status = 'played'
        UNION ALL
        SELECT game_id, person_id FROM core.aba_player_game_stats WHERE participation_status = 'played'
    ) p USING (game_id)
    JOIN ordinal_subjects s ON s.entity_id = p.person_id AND s.league = g.league AND s.season_type = g.season_type
    LEFT JOIN core.dim_game native USING (game_id)";

const TEAM_APPEARANCES: &str = "
    SELECT DISTINCT g.game_id, team.entity_id, g.league, g.season_year,
           g.season_type, g.game_date, native.game_datetime_est
    FROM core.game_all_leagues g
    SEMI JOIN core.game_result_all_leagues r USING (game_id)
    CROSS JOIN LATERAL (VALUES (g.home_team_id), (g.away_team_id)) team(entity_id)
    JOIN ordinal_subjects s ON s.entity_id = team.entity_id AND s.league = g.league AND s.season_type = g.season_type
    LEFT JOIN core.dim_game native USING (game_id)";

pub(super) fn apply(f: &Filters, base: String, args: &mut Vec<Bind>) -> AtlasResult<String> {
    let context = &f.game_context;
    if !context.is_active() {
        return Ok(base);
    }
    if !matches!(
        f.mode.as_str(),
        "games" | "counts" | "records" | "totals" | "leaders" | "season_counts"
    ) {
        return Err("Game number and playoff filters apply to full-game finder results.".into());
    }
    if context.game_ordinal == Some(0)
        || context.game_ordinal_through == Some(0)
        || matches!((context.game_ordinal, context.game_ordinal_through), (Some(first), Some(last)) if first > last)
    {
        return Err("Choose positive game numbers in chronological order.".into());
    }
    if context
        .series_game_number
        .is_some_and(|game| !(1..=7).contains(&game))
    {
        return Err("Choose a series game number from 1 through 7.".into());
    }

    let mut predicates = Vec::new();
    super::choice(&context.venue_status, &["", "neutral", "non_neutral"])?;
    super::choice(&context.game_duration, &["", "overtime", "regulation"])?;
    if !context.venue_status.is_empty() {
        predicates.push(if context.venue_status == "neutral" {
            "g.neutral_site IS TRUE".into()
        } else {
            "g.neutral_site IS FALSE".into()
        });
    }
    if !context.game_duration.is_empty() {
        predicates.push(if context.game_duration == "overtime" {
            "g.is_overtime IS TRUE".into()
        } else {
            "g.is_overtime IS FALSE".into()
        });
    }
    let quarter_filter = context.through_quarter.is_some()
        || context.quarter_margin_min.is_some()
        || context.quarter_margin_max.is_some();
    let quarter_join = if quarter_filter {
        let quarter = context
            .through_quarter
            .filter(|quarter| (1..=4).contains(quarter))
            .ok_or("Choose a regulation quarter for the scoring margin.")?;
        if f.subject == "fixture"
            || (context.quarter_margin_min.is_none() && context.quarter_margin_max.is_none())
            || matches!((context.quarter_margin_min, context.quarter_margin_max), (Some(min), Some(max)) if min > max)
        {
            return Err("Choose a player or team and an ordered scoring margin through the selected quarter.".into());
        }
        args.push(Bind::BigInt(i64::from(quarter)));
        let quarter_param = format!("${}::BIGINT", args.len());
        for (operator, limit) in [
            (">=", context.quarter_margin_min),
            ("<=", context.quarter_margin_max),
        ] {
            if let Some(limit) = limit {
                args.push(Bind::Int(limit));
                predicates.push(format!(
                    "g.quarter_margin {operator} ${}::INTEGER",
                    args.len()
                ));
            }
        }
        format!("LEFT JOIN LATERAL (
            SELECT (sum(ps.points) FILTER (WHERE ps.team_id=b.team_id)
                - sum(ps.points) FILTER (WHERE ps.team_id=b.opponent_id))::INTEGER AS quarter_margin
            FROM core.fact_game_period_score ps
            WHERE ps.game_id=b.game_id AND NOT b.special_format
                AND ps.team_id IN (b.team_id,b.opponent_id) AND ps.period_number BETWEEN 1 AND {quarter_param}
            HAVING count(ps.points) FILTER (WHERE ps.team_id=b.team_id) = {quarter_param}
                AND count(ps.points) FILTER (WHERE ps.team_id=b.opponent_id) = {quarter_param}
        ) q ON true")
    } else {
        String::new()
    };
    if !context.playoff_round.is_empty() {
        super::choice(
            &context.playoff_round,
            &[
                "first_round",
                "semifinals",
                "subdivision_finals",
                "finals",
                "round_robin",
            ],
        )?;
        args.push(text(&context.playoff_round));
        predicates.push(format!("g.playoff_round = ${}::VARCHAR", args.len()));
    }
    if let Some(game) = context.series_game_number {
        args.push(Bind::BigInt(i64::from(game)));
        predicates.push(format!(
            "g.season_type = 'Playoffs' AND g.series_game_number = ${}::BIGINT",
            args.len()
        ));
    }

    let has_seed = context.playoff_seed.is_some() || context.opponent_seed.is_some();
    for (seed, opponent) in [(context.playoff_seed, false), (context.opponent_seed, true)] {
        let Some(seed) = seed else {
            continue;
        };
        if !(1..=16).contains(&seed) || opponent && f.subject == "fixture" {
            return Err(
                "Choose a seed from 1 through 16. Opponent seed applies to team or player results."
                    .into(),
            );
        }
        args.push(Bind::BigInt(i64::from(seed)));
        let parameter = format!("${}::BIGINT", args.len());
        let condition = if f.subject == "fixture" {
            format!("{parameter} IN (g.home_playoff_seed,g.away_playoff_seed)")
        } else if opponent {
            format!(
                "CASE WHEN g.side='home' THEN g.away_playoff_seed ELSE g.home_playoff_seed END = {parameter}"
            )
        } else {
            format!(
                "CASE WHEN g.side='home' THEN g.home_playoff_seed ELSE g.away_playoff_seed END = {parameter}"
            )
        };
        predicates.push(format!("g.season_type='Playoffs' AND ({condition})"));
    }

    let needs_schedule = has_seed || !context.venue_status.is_empty();
    let mut metadata = String::new();
    if quarter_filter {
        metadata.push_str(", q.quarter_margin");
    }
    let schedule_join = if needs_schedule {
        "LEFT JOIN raw.stg_schedule s ON s.game_id=b.game_id AND s.season_year=b.season_year
            AND s.home_team_team_id=b.home_team_id AND s.away_team_team_id=b.away_team_id"
    } else {
        ""
    };
    if has_seed {
        metadata.push_str(", CASE WHEN s.home_team_seed BETWEEN 1 AND 16 THEN s.home_team_seed END AS home_playoff_seed,
            CASE WHEN s.away_team_seed BETWEEN 1 AND 16 THEN s.away_team_seed END AS away_playoff_seed");
    }
    let neutral_join = if context.venue_status.is_empty() {
        ""
    } else {
        metadata.push_str(", CASE WHEN n.neutral_site IS NULL OR s.is_neutral IS NULL OR n.neutral_site=s.is_neutral
            THEN coalesce(n.neutral_site,s.is_neutral) END AS neutral_site");
        "LEFT JOIN core.bridge_event_fixture n ON n.game_id=b.game_id"
    };

    let mut ordinal_ctes = String::new();
    let mut projection = "g.*";
    let mut ordinal_join = "";
    if context.game_ordinal.is_some() || context.game_ordinal_through.is_some() {
        let season_partition = match (f.subject.as_str(), context.ordinal_scope.as_str()) {
            ("player", "career") => "",
            ("team" | "player", "" | "season") => ", season_year",
            _ => return Err("Choose a season game number for players or teams, or a career game number for players.".into()),
        };
        let appearances = if f.subject == "player" {
            PLAYER_APPEARANCES
        } else {
            TEAM_APPEARANCES
        };
        ordinal_ctes = format!(
            "
        , ordinal_subjects AS (SELECT DISTINCT entity_id, league, season_type FROM base)
        , appearances AS ({appearances})
        , ordinals AS (
            SELECT game_id, entity_id, row_number() OVER (
                PARTITION BY entity_id, league, season_type{season_partition}
                ORDER BY game_date, game_datetime_est NULLS LAST, game_id
            ) AS game_ordinal
            FROM appearances
        )
        "
        );
        let first_operator = if context.game_ordinal_through.is_some() {
            ">="
        } else {
            "="
        };
        for (operator, bound) in [
            (first_operator, context.game_ordinal),
            ("<=", context.game_ordinal_through),
        ] {
            if let Some(ordinal) = bound {
                args.push(Bind::BigInt(i64::from(ordinal)));
                predicates.push(format!("o.game_ordinal {operator} ${}::BIGINT", args.len()));
            }
        }
        projection = "g.*, o.game_ordinal";
        ordinal_join = "JOIN ordinals o USING (game_id, entity_id)";
    }

    let predicate = predicates.join(" AND ");
    Ok(format!(
        "
    WITH base AS (
        {base}
        {ordinal_ctes}
        , game_context AS (SELECT b.*, {PUBLISHED_ROUND} AS playoff_round{metadata}
          FROM base b {schedule_join} {neutral_join} {quarter_join})
        SELECT {projection} FROM game_context g {ordinal_join} WHERE {predicate}
    )
    "
    ))
}

#[cfg(test)]
mod tests {
    use duckdb::Connection;

    use crate::db::query;

    use super::*;

    #[test]
    fn ordinals_count_earlier_played_games_outside_the_filtered_dates() -> AtlasResult<()> {
        let db = Connection::open_in_memory()?;
        db.execute_batch("CREATE SCHEMA core;
            CREATE TABLE core.game_all_leagues (
                game_id VARCHAR, league VARCHAR, season_year VARCHAR, season_type VARCHAR, game_date DATE
            );
            INSERT INTO core.game_all_leagues VALUES
                ('a','NBA','2022-23','Regular','2023-01-01'),
                ('b','NBA','2022-23','Regular','2023-01-02'),
                ('c','NBA','2022-23','Regular','2023-01-03'),
                ('d','NBA','2023-24','Regular','2023-11-01');
            CREATE TABLE core.fact_player_game_stats (game_id VARCHAR, person_id BIGINT, participation_status VARCHAR);
            INSERT INTO core.fact_player_game_stats VALUES
                ('a',1,'played'),('b',1,'dnp'),('c',1,'played'),('d',1,'played');
            CREATE TABLE core.aba_player_game_stats (game_id VARCHAR, person_id BIGINT, participation_status VARCHAR);
            CREATE TABLE core.dim_game (game_id VARCHAR, game_datetime_est TIMESTAMP);")?;
        let base = "WITH base AS (
            SELECT *, 1::BIGINT entity_id, NULL::VARCHAR game_label FROM core.game_all_leagues
            WHERE game_id IN ('c','d')
        )";

        let mut f = Filters::default();
        for (scope, ordinal, game) in [("career", 2, "c"), ("career", 3, "d"), ("season", 1, "d")] {
            f.game_context.ordinal_scope = scope.into();
            f.game_context.game_ordinal = Some(ordinal);
            let mut args = Vec::new();
            let scoped = apply(&f, base.into(), &mut args)?;
            let rows = query(
                &db,
                &format!("{scoped} SELECT game_id, game_ordinal FROM base"),
                &args,
            )?;
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0]["game_id"], game);
            assert_eq!(rows[0]["game_ordinal"], ordinal);
        }
        Ok(())
    }
}
