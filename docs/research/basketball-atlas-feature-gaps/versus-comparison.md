# Player and team versus comparison

## Competitor evidence

Stathead compares career and selected-season records and shows same-game player meetings plus player-team and team-team splits. [Versus Finder](https://www.sports-reference.com/blog/2023/05/versus-finder-launches-on-stathead-basketball/)

## Atlas baseline

Atlas has solo careers and provider-defined tracking matchup scatter plots. [Player view](../../../apps/basketball-atlas/src/people.tsx#L45) · [Workbench](../../../apps/basketball-atlas/src/workbench.tsx#L28)

## Implementation

Add an original Compare pages workflow with stable person/team IDs, per-participant season selectors and normalized counting/rate metrics. List head-to-head games only where both selected participants qualify and use team-side membership to distinguish teammates and opponents. Show sample size and historical coverage. Link from player and team pages.

## Acceptance

Compare two active players over different seasons, then head-to-head only. A listed game must have verified appearances on opposing sides. Run team-versus-team and mixed player-team filters against canonical game results.
