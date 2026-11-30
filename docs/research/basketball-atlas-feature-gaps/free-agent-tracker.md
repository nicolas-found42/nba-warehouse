# Free-agent and option tracker

## Competitor evidence

Spotrac organizes future free-agent candidates, contract status and player/team options. [Spotrac NBA free agents](https://www.spotrac.com/nba/free-agents) · [Multi-year cap table](https://www.spotrac.com/nba/new-york-knicks/yearly)

## Atlas baseline

Atlas shows reported historical salary without verified free-agent and option status. [Salary table](../../../apps/basketball-atlas/src/people.tsx#L102)

## Implementation

Add a year and team-filtered list sourced from validated date-effective contract terms, with unrestricted/restricted status, option owner and known deadlines. Reuse Contract Outlook’s data and mark best-effort local signals with provenance. Never infer free agency solely from a missing future salary observation.

## Acceptance

An imported restricted free agent, accepted option and waived contract appear correctly by season and deadline. A player with salary evidence only is shown as unknown when status is requested.
