# Structured trade assets and directions

## Competitor evidence

The NBA trade tracker lists who receives players, picks, swaps and cash by team, with release links. [Official trade tracker](https://www.nba.com/news/2026-offseason-trade-tracker)

## Atlas baseline

Atlas has generic transaction participants and source rows. Many NBA-source trades lack incoming/outgoing roles. [Warehouse promotion](../../../warehouse/promote_new_sources.py#L175)

## Implementation

Extend transaction evidence with from/to teams, role and pick season/round/conditions when verified, plus asset types for cash, swap and unspecified consideration. Preserve source row fallback and support structured verified imports where raw descriptions are insufficient. Display asset movements by sender and receiver in transaction detail.

## Acceptance

Render a verified multi-team deal with one pick or swap and retain an unknown direction for an ambiguous old record. Confirm entries are not duplicated by reciprocal reports.
