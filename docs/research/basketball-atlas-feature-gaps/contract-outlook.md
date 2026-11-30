# Multi-year contract outlook

## Competitor evidence

Spotrac shows future team obligations, options and thresholds in a multi-year ledger. [Knicks yearly salary sheet](https://www.spotrac.com/nba/new-york-knicks/yearly)

## Atlas baseline

Atlas lists a person’s reported salary per season without team projections. [Salary view](../../../apps/basketball-atlas/src/people.tsx#L102)

## Implementation

Build a team and player timeline of known annual salary observations, then support validated annual obligations, guarantees, options, qualifying offers and effective dates from authorized local imports or proven warehouse source data. Distinguish guaranteed, optional, reported-only and missing values. Permit group totals only when the indicated component scope is covered.

## Acceptance

Show partial future years as partial, hide unknown obligation totals, and verify that toggling an imported team/player option changes the correct future net total only.
