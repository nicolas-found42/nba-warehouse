# Calendar export

## Competitor evidence

The NBA App documents adding game schedules to external calendars. [NBA 2026–27 digital features](https://pr.nba.com/nba-brings-fans-closer-to-live-games-with-new-digital-experiences-for-2026-27-season)

## Atlas baseline

Atlas includes an in-app month calendar. [Month calendar](../../../apps/basketball-atlas/src/seasons.tsx#L107)

## Implementation

Add game-level and filtered schedule iCalendar export with stable IDs, RFC 5545 escaping and UTC times from verified published tips. Include source and explicit skipped counts when tips are missing. Handle schedule revisions by reusing event UID, and link to the official league/team calendar subscription for automatic schedule updates. [NBA calendar support](https://support.watch.nba.com/hc/en-us/articles/42701077319703-Download-the-NBA-Schedule-to-your-Calendar)

## Acceptance

A calendar parser imports known fixtures at expected local times on both sides of daylight saving. Unknown tips cannot become events at midnight, and repeated export retains event IDs.
