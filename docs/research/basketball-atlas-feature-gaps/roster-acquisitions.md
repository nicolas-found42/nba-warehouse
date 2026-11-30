# Roster acquisition history

## Competitor evidence

Spotrac lists each roster member’s acquisition method and date, and NBA trade reports link moves from the involved teams. [Spotrac acquisition breakdown](https://www.spotrac.com/nba/new-york-knicks/acquired) · [NBA trade tracker](https://www.nba.com/news/2026-offseason-trade-tracker)

## Atlas baseline

Atlas lists reported memberships and generic transaction history separately. [Team view](../../../apps/basketball-atlas/src/people.tsx#L150)

## Implementation

Build an acquisition timeline for current/selected roster scope. Link debut or first verified appearance and a qualifying signed, drafted, traded or claimed transaction if the direction and date are compatible. Use explicit unknowns for partial evidence and expose the transaction source.

## Acceptance

Verify a known drafted player, a player whose rights and debut team differ, and a roster spell without a matching transaction. Preserve temporal boundaries and avoid guessing the acquisition method.
