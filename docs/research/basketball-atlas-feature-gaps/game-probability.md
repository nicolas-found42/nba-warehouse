# In-game win, cover and leverage estimates

## Competitor evidence

ESPN Gamecast renders Win Probability, Game Flow and Cover Probability. PBP Stats defines a separate leverage probability endpoint. [ESPN Gamecast](https://www.espn.com/nba/game/_/gameId/401859967/knicks-spurs) · [PBP Stats API](https://api.pbpstats.com/openapi.json)

## Atlas baseline

Atlas has observed scoring traces and period checkpoints with no probability chart. [Game Lab](../../../apps/basketball-atlas/src/game.tsx#L171)

## Implementation

Build an independently estimated curve using prior NBA game states with verified scores, period, home margin and remaining time, with state-specific sample sizes and a held-out calibration view. Link chart points to Game Lab. Derive cover probability only using a uniquely selected pregame spread and report its source and cutoff. Expose probability swing as an explicitly defined local leverage measure on eligible possessions.

## Acceptance

Verify no future games train a historical chart, test overtime and balanced states, and report held-out reliability. For finals and absent traces verify appropriate endpoints and missing values. No cover probability without an eligible line.
