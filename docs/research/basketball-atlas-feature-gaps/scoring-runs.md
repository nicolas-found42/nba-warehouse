# Scoring runs and lead changes

## Competitor evidence

NBA Stats exposes a game summary with biggest lead, biggest run, lead changes and times tied, and provides score-linked play detail. [NBA Stats glossary](https://www.nba.com/stats/help/glossary)

## Atlas baseline

Atlas already correlates a score progression with selected plays but the summary does not present run and lead-change analysis. [Game score progression](../../../apps/basketball-atlas/src/game.tsx#L171)

## Implementation

Present reported game-level biggest lead/run, lead changes and ties with provenance. When validated running scores exist, derive clickable scoring runs and lead changes from ordered events and reuse Game Lab’s range selection. Retain ties, same-clock events and untimed phases, with an unavailable message for the event-level view when only period endpoints exist.

## Acceptance

Use a rich fixture, a current game without a reported event trace, and a target-score fixture. Verify runs against score deltas and keep reported and derived values labeled.
