# Five-player lineup explorer

## Competitor evidence

PBP Stats and Cleaning the Glass compare lineup units and possession-weighted outcomes. [PBP Stats help](https://api.pbpstats.com/docs) · [Cleaning the Glass lineups](https://cleaningtheglass.com/stats/lineups)

## Atlas baseline

Atlas has individual raw rotation lanes, with partial coverage. [Rotation rendering](../../../apps/basketball-atlas/src/game.tsx#L247) · [Rotation data](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L320)

## Implementation

Derive non-overlapping five-player units for both teams with audited period/game coverage and same-clock tie handling. Use verified starts and substitutions or complete intervals, and annotate excluded games and intervals. Add game, season, team and min-possession selectors, with minutes, points for/against and per-100 ratings based on valid possessions when available.

## Acceptance

Verify exactly five distinct players per side on each included interval and unique possession attribution. No lineup rating when the data cannot reconcile. Click a unit to see eligible games and evidence.
