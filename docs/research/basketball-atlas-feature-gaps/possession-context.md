# Possession context and late-game splits

## Competitor evidence

PBP Stats filters possession data by game context and Cleaning the Glass documents a configurable interpretation of garbage time. [PBP Stats](https://www.pbpstats.com/) · [Cleaning the Glass methodology](https://cleaningtheglass.com/stats/guide/garbage_time)

## Atlas baseline

Game Lab filters by phase and clock within one game. [Game Lab filters](../../../apps/basketball-atlas/src/game.tsx#L181)

## Implementation

Add reusable filters on verified possessions for period, score margin and time at possession start, start type, and offense/defense. Offer explicit local garbage-time and clutch definitions plus transparent heave treatment. Leave transition, half-court and putbacks unclassified when play-grain observations cannot support them.

## Acceptance

Test time and margin boundaries, trailing and leading sides, overtime and incomplete scores. Ensure filters use the pre-possession score and excluded rows stay countable.
