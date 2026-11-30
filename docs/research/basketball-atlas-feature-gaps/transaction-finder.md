# Transaction finder

## Competitor evidence

The NBA transaction list has type, team and month selectors, and its trade tracker lists involved teams and assets. [NBA transactions](https://www.nba.com/players/transactions?Month=11) · [NBA trade tracker](https://www.nba.com/news/2026-offseason-trade-tracker)

## Atlas baseline

Atlas History supports one relation filter and team profiles display a fixed transaction list. [History filters](../../../apps/basketball-atlas/src/history.tsx#L31) · [Team transactions](../../../apps/basketball-atlas/src-tauri/src/people.rs#L196)

## Implementation

Add composable league, date, type, team and person filters using transaction headers and party role links. Page chronologically with stable IDs, retain unresolved participants and source provenance, and avoid duplicate rows when multiple parties match. Link to the existing transaction detail.

## Acceptance

Filter a known multi-team trade by a non-headline player and a participating club. Validate dates and types, verify unresolved parties remain visible, and page without repeated headers.
