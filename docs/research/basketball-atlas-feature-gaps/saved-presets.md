# Saved filters and research presets

## Competitor evidence

Synergy Basketball Team Site saves named filters and defaults for team, player and game lists. [Synergy Team Site help](https://support.synergysports.com/support/solutions/articles/77000565433-team-site-for-basketball-getting-started)

## Atlas baseline

Atlas bookmarks routes with automatic titles and can delete a bookmark. [Bookmarks](../../../apps/basketball-atlas/src/app.tsx#L119)

## Implementation

Add named presets for supported filters with edit, delete, optional default by view, and application to the appropriate route. Preserve legacy bookmarks, avoid selecting a default over an explicit route, and use portable view versioning.

## Acceptance

Rename a configuration, reopen and see the selected default, delete it and restore behavior. Verify an existing bookmark survives and an explicit incoming link wins over any default.
