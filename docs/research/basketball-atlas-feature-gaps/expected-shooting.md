# Expected shooting from historical location

## Competitor evidence

NBA’s xFG% estimates shot difficulty with factors including optical data. [NBA expected field goal percentage](https://www.nba.com/news/intro-to-expected-field-goal-percentage)

## Atlas baseline

Atlas has made/missed attempts and no expected-shot baseline. [Court](../../../apps/basketball-atlas/src/charts.tsx#L135)

## Implementation

Provide an Atlas historical location baseline trained only on prior eligible observed attempts, with sample-size floors and pooled fallbacks. Derive expected points/eFG and actual-minus-expected from location, known shot value and explicit scope. Publish version, build window, evidence and counts. Treat optical factors as separate from this local measure.

## Acceptance

Assert no hidden future outcomes inform a selected season. Validate hand-computed expectations on small cells, fallback on sparse zones and a visible baseline label with denominators.

## Atlas location baseline v1

Training uses the three season starts before the selected season and the same league, stage and attempt source. Each zone and shot-value rate needs at least 100 previous attempts. When that group is sparse or location is unknown, Atlas uses the pooled rate for that shot value if it has 100 previous attempts. The display shows target FGA, prior FGA, the fallback used and the covered share of target shots. Expected makes are the historical rate multiplied by the target attempt count. Expected points weight those makes by the recorded shot value. Actual-minus-expected calculations use the same covered attempts as the estimate.
