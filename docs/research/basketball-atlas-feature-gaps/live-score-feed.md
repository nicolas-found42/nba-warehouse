# Live score and clock feed

## Competitor evidence

Sofascore updates scores and game states continuously. Sportradar documents credentialed NBA live-game endpoints and source caching. [Sofascore NBA](https://www.sofascore.com/basketball/tournament/usa/nba/132) · [Sportradar NBA live data](https://developer.sportradar.com/basketball/docs/nba-ig-live-game-retrieval)

## Atlas baseline

Atlas runs against a periodically refreshed warehouse and has no live feed. [Daily refresh](../../../README.md#daily-refresh) · [Atlas bridge](../../../apps/basketball-atlas/src-tauri/src/lib.rs#L13)

## Implementation

Add a separately configurable NBA live feed with normalized source statuses, period/clock, scores, source timestamps and staleness. Match fixture by audited provider ID, never by an ambiguous pair, and respect credential, coverage and TTL requirements. Offer repeatable local replay/file input for non-entitled operation while keeping production live status available only on authenticated success.

## Acceptance

Test a recorded sequence from scheduled to live to final, duplicate and out-of-order samples, a stale source and missing credentials. Verify the provider final waits for the canonical historical release before replacing historical facts.
