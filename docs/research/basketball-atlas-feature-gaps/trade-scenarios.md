# Trade and roster scenarios

## Competitor evidence

Fanspo constructs multi-team player and pick trades and explains salary matching, cap/apron and eligibility constraints. [Trade machine](https://fanspo.com/nba/trade-machine) · [Rules](https://fanspo.com/nba/trade-machine/rules)

## Atlas baseline

Atlas shows historical transaction parties and some salary observations. [Transaction view](../../../apps/basketball-atlas/src/people.tsx#L228)

## Implementation

Add a local scenario editor to route players and picks among named teams, show incoming/outgoing amounts and prevent duplicate transfers or sends to the same team. Support date-effective roster, exception, protected pick and apron data imports. Run versioned determinable checks and display incomplete-data or undetermined status with explanations for checks without complete inputs. Keep simulations independent of the live warehouse.

## Acceptance

Move two players among three teams and verify conservation and projected deltas. Test duplicated/invalid assets and CBA fixtures with a complete data case and an incomplete data case. Never label an unverified scenario legal.
