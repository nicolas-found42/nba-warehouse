# Plain-language stat search

## Competitor evidence

StatMuse answers free-text basketball requests with underlying game rows and summary statistics. [Example question and results](https://www.statmuse.com/nba/ask/stephen-curry-last-10-games)

## Atlas baseline

Atlas search selects games, people and teams by text. [Entity search](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L176)

## Implementation

Expose a local question box on Find stats. Parse named entities and allowlisted expressions for latest games, totals, per-game values, thresholds, seasons and opponent splits into the same finder filter model. Display the interpreted filters and result table. Require a choice for ambiguous identities and give actionable examples when parsing fails. Run nothing based on raw question text as SQL.

## Acceptance

Run `Stephen Curry last 10 games` and a dated and opponent-scoped question. Confirm results match the structured finder, names with collisions request disambiguation, and unsupported questions produce no misleading result.
