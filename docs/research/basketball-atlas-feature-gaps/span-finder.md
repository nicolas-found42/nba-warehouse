# Fixed-game span finder

## Competitor evidence

Stathead searches fixed or anchored spans such as the first games of a career and ranks them by an aggregate. [Finders overview](https://faq.sports-reference.com/portal/en/kb/articles/overview-of-stathead-search-tools)

## Atlas baseline

Atlas pages individual games by entity and season. [Game logs](../../../apps/basketball-atlas/src/people.tsx#L189)

## Implementation

Add first, last and rolling N-game spans for players and teams, with a season or career anchor and a sortable total or rate. Apply ordinal windows in deterministic chronological order. Exclude incomplete windows and expose the included values and start/end game links. Reuse the finder metric definitions.

## Acceptance

Compare first, last and best three Curry appearances in a selected season with independent box-score queries. Check cross-season mode, a tie and a rolling span when one row has a missing stat.
