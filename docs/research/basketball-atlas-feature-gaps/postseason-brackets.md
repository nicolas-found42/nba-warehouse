# Postseason brackets

## Competitor evidence

RealGM displays historical round-by-round results and the NBA publishes round, series and individual game results. [1986 bracket](https://basketball.realgm.com/nba/playoffs/brackets/1986) · [2024 series](https://www.nba.com/news/2024-nba-playoffs-schedule)

## Atlas baseline

Atlas filters the season calendar to playoff games, without series navigation. [Season archive](../../../apps/basketball-atlas/src/seasons.tsx#L24)

## Implementation

Group fixtures by league, season, round and pair where those values are known. Derive the winner and series score from canonical results. Use era rules or verified historical mappings when recorded round metadata is missing, and render unresolved stages explicitly. Preserve byes, play-ins, postseason tiebreakers and round-robin pools separately. A team pair can play in more than one phase. [1954 postseason pools](https://www.basketball-reference.com/playoffs/NBA_1954.html) · [1947 BAA format](https://www.basketball-reference.com/playoffs/BAA_1947.html) · [1976 ABA format](https://www.basketball-reference.com/playoffs/ABA_1976.html)

## Acceptance

Reconstruct the 2024 NBA postseason and audit Boston–Dallas 4–1. Verify the 1954 pools, 1947 BAA title and 1976 ABA asymmetric bracket, with unresolved rounds or missing series games visible.
