# Broadcast and streaming lookup

## Competitor evidence

NBA Tap to Watch and ESPN schedule point users to relevant national, local or League Pass options. [NBA viewing support](https://support.watch.nba.com/hc/en-us/articles/45190697886743-How-Can-I-Watch-Tonight-s-NBA-Games) · [ESPN schedule](https://www.espn.com/nba/schedule)

## Atlas baseline

The pregame projection includes fixture and tip but no broadcaster field. [Pregame schema](../../../warehouse/pregame_sources.sql#L1)

## Implementation

Add an official viewing link for eligible NBA fixtures and schema for verified broadcaster metadata if supplied by a licensed source. Display actual known options and use the official destination to resolve location and eligibility. Keep watch and highlights distinct.

## Acceptance

An upcoming NBA fixture has the correct official destination and imported broadcasts retain location qualifiers. Historic unsupported fixtures do not advertise an unverified broadcaster.
