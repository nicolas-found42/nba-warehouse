# Advanced box scores and Four Factors

## Competitor evidence

NBA Stats publishes game-level advanced boxes and Four Factors with metric definitions. [Finals game analysis](https://www.nba.com/news/inside-the-box-score-2021-nba-finals-game-2) · [Glossary](https://www.nba.com/stats/help/glossary)

## Atlas baseline

The game endpoint returns advanced fields, while Game Lab prioritizes traditional stats. [Game query](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L280) · [Box tables](../../../apps/basketball-atlas/src/game.tsx#L236)

## Implementation

Expose team and player advanced tables plus Four Factors and misc scoring. Prefer supplied metrics and report coverage. Show computations such as `(FGM + 0.5 × 3PM) / FGA` only when source numbers exist, with local estimates labeled. Keep possessions, ratings and estimates distinguishable.

## Acceptance

Audit known Utah–Oklahoma City values from game `0022301000`, verify computed shooting in a 2026–27 box with missing advanced metrics, and preserve ABA null coverage.
