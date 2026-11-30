# Quarter and half finder

## Competitor evidence

Stathead can query individual or combined quarters and halves across games. [Basketball tools](https://www.sports-reference.com/stathead/sport/basketball)

## Atlas baseline

Atlas shows team periods and filtered plays inside one Game Lab. [Game bundle](../../../apps/basketball-atlas/src-tauri/src/basketball.rs#L294)

## Implementation

Add a cross-game period search supporting regulation quarters, halves and overtime. Start from verified team period points and offer only player counting metrics backed by attributable, reconciled event coverage. Track missing expected periods and expose game and period evidence. Treat special event formats as separate competition rules.

## Acceptance

Verify a modern quarter, a BAA half, an overtime-only selection and a game with no observed periods. No fabricated player minutes or assists when event attribution cannot support them.
