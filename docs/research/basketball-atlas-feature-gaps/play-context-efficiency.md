# Transition, half-court and putback efficiency

## Competitor evidence

Cleaning the Glass describes play-grain transition, half-court and putbacks, including a change in context inside one possession. [Play context guide](https://cleaningtheglass.com/stats/guide/league_context)

## Atlas baseline

Atlas has game-level box scoring breakdowns and individual events. [Event schema](../../../warehouse/events.sql#L1) · [Team box schema](../../../warehouse/schema.sql#L95)

## Implementation

Use verified possessions and events to calculate transparent proxies after steals, defensive rebounds and quick offensive-rebound follow-ups. Keep raw transition classifications separate from event-only estimates and accept validated contextual play labels from authorized input. Report actual play counts, possessions, points and classified coverage.

## Acceptance

Test a transition miss followed by an offensive rebound and subsequent putback, where one possession has two plays. An unclassified single-play possession is counted in overall coverage without entering a guessed category.
