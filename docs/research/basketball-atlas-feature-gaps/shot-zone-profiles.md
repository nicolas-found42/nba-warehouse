# Zone splits and shot profiles

## Competitor evidence

NBA Stats provides seasonal zone/distance filters. Dunks & Threes shows rim, midrange and three-point attempt shares and differences versus team baselines. [NBA Stats zones](https://nba.com/stats/players/shooting?DistanceRange=By%20Zone&SeasonType=Regular%20Season) · [Dunks & Threes profiles](https://dunksandthrees.com/games/22600041)

## Atlas baseline

Atlas compares individual shot marks and attempt counts in Game Lab. [Shot panels](../../../apps/basketball-atlas/src/game.tsx#L200)

## Implementation

Make a shot-profile table from the source-scoped Shooting Explorer with zone/distance, attempts, makes, share, FG%, eFG and points per shot, and team/league, opponent and same-scope comparisons. Use documented zones, explicit geometry coverage and an unknown bucket. Keep displayable court geometry separate from original coordinates.

## Acceptance

Sum profile totals to the individual attempt grain, verify corner checks against geometry rather than inconsistent provider zone strings, and compare named team and opponent scopes on a small independently calculated fixture.

## Atlas zone definitions

A rim attempt is within four feet of the basket. Other paint is the area up to eight feet to either side and 13.9 feet toward midcourt from the basket. A recorded three-pointer is a corner three when it is at least 22 feet to either side and no further than 8.9 feet upcourt from the basket. Other frontcourt threes are above the break. Backcourt coordinates remain in their own zone and missing or out-of-bounds locations appear under **Unknown location**. Provider tags are retained in the individual evidence table.

Switch the profile to **Distance band** for five-foot groups through 44 feet, a 45-foot-and-longer group and an unknown-distance group. Source-reported distance is preferred. When it is unavailable, Atlas can use a valid shot location. Selecting a band narrows the attempt evidence to that same band.
