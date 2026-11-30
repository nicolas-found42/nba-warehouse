# Portable analysis views

## Competitor evidence

Sports Reference shares saved table states and StatMuse puts reproducible questions behind shareable URLs. [Sports Reference sharing](https://www.sports-reference.com/sharing.html) · [StatMuse answer URL](https://www.statmuse.com/nba/ask/stephen-curry-last-10-games)

## Atlas baseline

Atlas bookmarks its hash only. Game time ranges and pinned stretches, as well as a Workbench brush and result pagination, have transient state. [Bookmarks](../../../apps/basketball-atlas/src/app.tsx#L119) · [Game selection](../../../apps/basketball-atlas/src/game.tsx#L68) · [Workbench selection](../../../apps/basketball-atlas/src/workbench.tsx#L45)

## Implementation

Version and serialize complete supported view state into portable local files and replayable route URLs, including filters, selected columns, chart selection and scope. Validate imports and preserve a saved snapshot marker so the app can display a different-release notice. Add copy and import actions without including local filesystem paths.

## Acceptance

Round-trip selected game stretches and a Workbench brush in a fresh session. Check version compatibility, malformed inputs, no network dependency and changed-release indication.
