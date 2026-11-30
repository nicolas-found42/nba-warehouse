# Game-level tracking and matchup tables

## Competitor evidence

NBA Finals analytics separate per-game tracking, hustle, defense and head-to-head matchup tables. [NBA Finals game analytics](https://www.nba.com/news/inside-the-box-score-2021-nba-finals-game-2)

## Atlas baseline

Atlas generally presents tracking, hustle and directional matchups as season aggregates. [Workbench query](../../../apps/basketball-atlas/src-tauri/src/workbench.rs#L21)

## Implementation

Extend the authorized tracking import contract to cover game-grain metric facts with explicit source and unique player, team or pair key. Add Game Lab data tabs presenting such measures independently of season aggregates and showing date/league coverage. Allow metric groups only with validated game-level input.

## Acceptance

Import a game with two directional matchups and game-specific hustle metrics. Rows must never appear on a different game, and an unsupported game must show documented absence instead of season values.
