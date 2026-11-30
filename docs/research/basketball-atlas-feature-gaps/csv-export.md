# CSV export

## Competitor evidence

Sports Reference exposes exports for sortable results and PBP Stats offers programmatic statistical data retrieval. [Sports Reference data sharing](https://www.sports-reference.com/sharing.html) · [PBP Stats API](https://api.pbpstats.com/docs)

## Atlas baseline

Atlas tables have field and filter controls with no local export action. [Records view](../../../apps/basketball-atlas/src/history.tsx#L82)

## Implementation

Add local CSV export on record, finder and analysis tables with explicit current page versus all filtered rows when supported, selected columns, original values and stable ordering. Fetch bounded pages from one pinned generation for all rows. Preserve IDs and null semantics, escape multiline values and neutralize spreadsheet formulas in untrusted text.

## Acceptance

Export filtered rows spanning pages. Parse them to confirm row count, source ordering, exact large IDs, embedded commas/newlines and formula safety. Assert export does not switch generation mid-read.
