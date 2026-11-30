# Date-based scoreboard

## Competitor evidence

Sofascore presents recent, live and future games in a day-oriented feed. [Sofascore basketball](https://www.sofascore.com/basketball)

## Atlas baseline

Atlas has a season/month/day archive and a small set of upcoming fixtures. [Seasons](../../../apps/basketball-atlas/src/seasons.tsx#L24) · [Home query](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L49)

## Implementation

Add a Today route with previous/next date, league, team and status filters, merging canonical finals and deduplicated upcoming captures at game ID grain. Show published tip, freshness and accurate statuses. Place the availability and source links next to the relevant fixtures.

## Acceptance

Pick a date with both future captures and finals, a historical date, and a date with no data. Verify each game appears once, time zones and published final cutoffs are visible, and a fixture links to Before Tip.
