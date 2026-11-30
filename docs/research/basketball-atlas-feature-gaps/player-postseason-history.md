# Player postseason history

## Competitor evidence

RealGM provides a player’s chronological playoff series, team seed, opponents, game results and recorded DNP. [Jayson Tatum playoff history](https://basketball.realgm.com/player/Jayson-Tatum/Playoffs-History/52034)

## Atlas baseline

Player game logs filter by league and aggregate season. [Player log](../../../apps/basketball-atlas/src/people.tsx#L189)

## Implementation

Share the verified postseason series service and list a person’s team, opponent, postseason stage, series record, game links and participation for each season. Distinguish recorded DNP from a box-score gap and support a player who changed teams.

## Acceptance

Tatum’s 2023–24 series show Miami 4–1, Cleveland 4–1, Indiana 4–0 and Dallas 4–1. Verify an old postseason for a player whose series has incomplete participation evidence.
