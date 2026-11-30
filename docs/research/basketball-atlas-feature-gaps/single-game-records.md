# Single-game records board

## Competitor evidence

The NBA publishes a record book with all-time and category records. [NBA all-time records](https://www.nba.com/news/history-all-time-records)

## Atlas baseline

Atlas offers source records but no curated ranked records by game stat. [League history](../../../apps/basketball-atlas/src/history.tsx#L18)

## Implementation

Build curated sortable individual and team single-game stat, margin and combined scoring records with a period scope when period data supports it. Reuse Game Finder for statistical ranking and game drill-down. Show ties and any coverage limits.

## Acceptance

Verify the 100-point NBA game and an independently computed team score record. Test ties and historical missing-stat handling. Open each result’s matching game link.
