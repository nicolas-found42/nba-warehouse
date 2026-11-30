# Franchise postseason history

## Competitor evidence

Basketball Reference shows year-by-year franchise finishes and the NBA has a league champions index. [Celtics franchise history](https://www.basketball-reference.com/teams/BOS/) · [NBA champions](https://www.nba.com/news/history-nba-champions)

## Atlas baseline

Atlas has franchise identity timelines and raw standings summaries. [Team view](../../../apps/basketball-atlas/src/people.tsx#L150)

## Implementation

Combine complete game results, historical team names, season standings and verified postseason brackets into a team-year index with coaches where available, playoff finish and series links. Add league champions with year and title series. Preserve overlapping franchise identities and competition scope.

## Acceptance

Confirm Boston’s 2023–24 title and series links, a season with no postseason, and a franchise changing name or league. Do not assign a championship from a partial series.
