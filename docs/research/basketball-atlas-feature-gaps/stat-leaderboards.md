# League and franchise leaderboards

## Competitor evidence

NBA Stats lists season and all-time leaders with metric-specific qualification. Basketball Reference has franchise career ranks. [NBA season leaders](https://www.nba.com/stats/leaders) · [NBA minimums](https://www.nba.com/stats/help/statminimums) · [Franchise leaders](https://www.basketball-reference.com/teams/BOS/leaders_career.html)

## Atlas baseline

Atlas standings and player logs do not present ranked statistical profiles. [Season view](../../../apps/basketball-atlas/src/seasons.tsx#L81)

## Implementation

Create Discover rankings entry points from season and team pages, powered by the finder aggregate. Provide season, stage, league and franchise career scopes, total/average/percentage metrics and published minimums when they can be implemented accurately. Give custom thresholds an explicit Atlas qualification label.

## Acceptance

Verify Celtics regular-season points led by John Havlicek at 26,377 in the current warehouse, and ensure field-empty BAA categories are unavailable rather than zero.
