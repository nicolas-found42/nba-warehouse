# Multi-game shooting explorer

## Competitor evidence

NBA Stats exposes season shooting splits by zone. Dunks & Threes shows shot density and shot-location profiles against team baselines. [NBA shooting by zone](https://nba.com/stats/players/shooting?DistanceRange=By%20Zone&SeasonType=Regular%20Season) · [Dunks & Threes game](https://dunksandthrees.com/games/22600041)

## Atlas baseline

Atlas plots individual attempts for one game. [Court](../../../apps/basketball-atlas/src/charts.tsx#L135) · [Game query](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L310)

## Implementation

Add a season/date, league, stage, team, player, clock and shot-type explorer. Query one attempt source per result, distinguish located and unlocated attempts, and include a paged evidence view with game links. Compute zone volume, FGM/FGA, eFG and team/league baselines at the same scope. Use coordinate bins plus recorded shot value and label provider zones separately.

## Acceptance

For overlap game `0022600294`, the NBA and ESPN sources each report 179 attempts. Independently verify the displayed totals for both source selections, and show unplaced shots and source limits.

## Run the shooting checks

With the Vite development server running and the debug app built, run `node scripts/verify-shooting.mjs` from `apps/basketball-atlas`. Set `ATLAS_DEV_URL` when the server is listening on a non-default port. The checks cover overlapping sources, location and zone reconciliation, score-context evidence, expected shooting, season and imported context, and local game tracking with a synthetic position and metric file.
