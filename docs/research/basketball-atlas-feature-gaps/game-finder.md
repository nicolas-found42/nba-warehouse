# Game finder

## Competitor evidence

Stathead offers player and team game lookups with combined season and stat constraints, plus several result grains. [Basketball tools](https://www.sports-reference.com/stathead/sport/basketball)

## Atlas baseline

Atlas has entity-specific game logs and a one-field relation filter. [Game logs](../../../apps/basketball-atlas/src/people.tsx#L189) · [History filters](../../../apps/basketball-atlas/src/history.tsx#L31)

## Implementation

Add a Find stats route with player, team and fixture modes. Use a set of named metrics and typed filters for league, season and date range, stage, team and opponent, venue side, outcome and min/max metric. Project NBA/BAA and ABA boxes into a common shape using canonical game results, keep participation evidence and null historical fields, and use bound parameters and deterministic pagination. Provide counts/totals and source/game detail links.

## Acceptance

Reproduce three known Curry games and minutes/points, a first-season BAA result and an ABA box. Combine filters, page without overlaps, and keep an unknown historical metric distinct from zero.
