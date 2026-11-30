# Streak finder

## Competitor evidence

Stathead finds consecutive player or team games matching stat thresholds. [Finders overview](https://faq.sports-reference.com/portal/en/kb/articles/overview-of-stathead-search-tools)

## Atlas baseline

A single-entity game log can list results but has no consecutive-run computation. [Game logs](../../../apps/basketball-atlas/src/people.tsx#L189)

## Implementation

Compute maximal consecutive runs for supported game metrics or wins, with a selectable minimum length and controls for stage and season boundaries. Distinguish player appearances from team fixtures. Assign chronology before applying thresholds and distinguish a verified failure from an unknown record that breaks proof. Link to first and last matched games and show count and values.

## Acceptance

Create an independent streak fixture with an early miss, a DNP, a missing stat, a season boundary and tied lengths. Verify real box rows behind a returned result and re-run after changing one threshold.
