# Possession finder

## Competitor evidence

PBP Stats exposes actual possessions and a finder by team, game context and play outcome. [NBA possession finder](https://www.pbpstats.com/possession-finder/nba) · [API terms](https://api.pbpstats.com/docs)

## Atlas baseline

Atlas loads ordered events with game-level phase and actor controls. [Play/event view](../../../apps/basketball-atlas/src/game.tsx#L181)

## Implementation

Build a read-only event reconstruction which identifies control changes, made shots, live turnovers, defensive rebounds, completed free-throw trips and period boundaries. Preserve technical throws, and-ones, team rebounds and untimed phases. Include only games passing documented reconciliation gates. Show individual possessions with event boundaries and aggregate offensive/defensive counts.

## Acceptance

Check audited fixtures for field goals, turnovers, offensive rebounds, technical free throws and trailing period events. Compare possession starts and scoring with independent game evidence and surface omitted or unreconciled intervals.
