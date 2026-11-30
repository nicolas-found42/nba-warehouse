# Team payroll and cap sheets

## Competitor evidence

Spotrac separates salaries, cap hits, holds, exception balances and dead money by season and team. [Lakers cap table](https://www.spotrac.com/nba/los-angeles-lakers/cap/_/year/2026)

## Atlas baseline

Atlas lists individual reported salary rows. [Player salary view](../../../apps/basketball-atlas/src/people.tsx#L102)

## Implementation

Add a team-season reported payroll view and use season-bound official threshold data when its source is verified. Provide distinct totals and coverage labels for salary, cap charge, holds/dead money and exceptions. Permit date-effective structured imports for cap components missing in the warehouse. Retain provenance for each player-team-season observation and do not add league-wide traded duplicates as if they were single contracts.

## Acceptance

Compare a known team-season to raw salary rows. Keep a traded player’s reported team history, unknown cap charges and absent thresholds distinct. For an imported complete cap fixture audit sums and each component.
