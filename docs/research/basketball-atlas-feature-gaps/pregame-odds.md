# Point-in-time pregame odds

## Competitor evidence

Sofascore includes NBA odds on its tournament pages. [Sofascore NBA](https://www.sofascore.com/basketball/tournament/usa/nba/132)

## Atlas baseline

Atlas Before Tip includes injury, roster and fixture evidence. The existing warehouse `betting.odds_at` function applies a pre-tip cutoff. [Replay query](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L374) · [Warehouse odds contract](../../../README.md#pregame-queries)

## Implementation

Extend the selected cutoff view with source, book, market, bookmaker timestamp, matched home/away or over/under, line, and implied prices when present. Keep snapshot time and fixture tip constraints, compare snapshots using the same market/book, and indicate disconnected or unavailable sources.

## Acceptance

A qualifying known fixture returns only observations captured before the cutoff and tip. Compare two cutoffs and verify an unmatched game or timestamp-free source remains unavailable.
