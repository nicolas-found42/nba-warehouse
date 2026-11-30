# Season and career finder

## Competitor evidence

Stathead ranks player and team seasons and careers over configurable years and thresholds. [Basketball tools](https://www.sports-reference.com/stathead/sport/basketball)

## Atlas baseline

The existing workbench only compares season tracking, estimated ratings and directional matchup cohorts. [Workbench modes](../../../apps/basketball-atlas/src-tauri/src/workbench.rs#L41)

## Implementation

Use the normalized box projection from Game finder. Group by entity and season or by entity across the filtered span, with league, stage and team controls. Offer total, per-game and supported rate metrics plus minimum appearances or opportunities. Compute percentages with summed makes and attempts. Keep team-season rollups separate from cross-team player totals.

## Acceptance

Verify Luka Dončić’s 635 points in 22 games for the 2023–24 playoffs and a traded player’s full-season shooting rate against a query that sums their makes and attempts across both teams. A zero or missing denominator produces an unavailable rate.
