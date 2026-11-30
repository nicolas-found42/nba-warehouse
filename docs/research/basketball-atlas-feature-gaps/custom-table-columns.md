# Custom table columns

## Competitor evidence

Synergy Basketball Game Data lets a user change column visibility and order on analytical tables. [Synergy Game Data](https://support.synergysports.com/support/solutions/articles/77000565946-team-site-for-basketball-game-data-page)

## Atlas baseline

League History toggles between curated and full fields. [History table](../../../apps/basketball-atlas/src/history.tsx#L82)

## Implementation

Add a column chooser with reorder and reset, scoped to a logical table. Persist only recognized column keys, use the same visible ordering in exports and keep underlying record detail complete. Reconcile column settings after schema changes.

## Acceptance

Choose and reorder columns by keyboard, reopen the table, export and verify exact order, and confirm previously selected removed fields do not break the view.
