# Shareable evidence tables

## Competitor evidence

Sports Reference can prune and share a table as HTML or formatted output with a citation. [Sports Reference sharing](https://www.sports-reference.com/sharing.html)

## Atlas baseline

Atlas has per-row details and local hash bookmarks. [Table components](../../../apps/basketball-atlas/src/ui.tsx#L30)

## Implementation

Offer a standalone HTML export for selected columns and rows with the view title, raw query settings, source scope and warehouse release timestamp. Include frozen chart or summary values when the view supplies them. Provide a print stylesheet and print/save-as-PDF control. Escape cells and metadata, use semantic tables, apply spoiler settings, and avoid external dependencies and local paths in shared files. [Hudl print and PDF](https://support.hudl.com/s/article/print-reports-hudl-v3?language=en_US)

## Acceptance

Open the exported HTML with Atlas offline. Verify sort, columns, provenance and frozen results. Confirm that HTML/script-like values remain inert.
