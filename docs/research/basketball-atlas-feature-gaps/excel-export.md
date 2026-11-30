# Excel export

## Competitor evidence

Stathead’s basketball onboarding describes filtering and exporting results, including Excel workbooks. [Stathead basketball onboarding](https://info.sports-reference.com/stathead-basketball-getting-started) · [Search result download help](https://info.sports-reference.com/migration/knowledge/i-want-to-download-all-my-search-results)

## Atlas baseline

The app has interactive results and no workbook export. [History results](../../../apps/basketball-atlas/src/history.tsx#L95)

## Implementation

Reuse the same table selection and page scope as CSV. Save real XLSX with numeric cells and exact string identity fields, plain-text values without formulas, and a metadata sheet containing query scope and release. Use a small local dependency or existing local workbook capability.

## Acceptance

Read the result back with an independent parser, check its Excel format and workbook metadata, and verify the difference between numeric measures, text IDs and missing measures.
