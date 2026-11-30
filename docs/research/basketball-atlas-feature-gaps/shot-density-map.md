# Shot density and efficiency maps

## Competitor evidence

Dunks & Threes offers location density and zone comparison alongside game shooting data. [Dunks & Threes](https://dunksandthrees.com/) · [Game example](https://dunksandthrees.com/games/22600041)

## Atlas baseline

Atlas draws individual markers with one-game filters. [Existing shot marks](../../../apps/basketball-atlas/src/charts.tsx#L135)

## Implementation

Use the same scoped shooting data to aggregate court cells server-side. Add intensity views for attempts, FG%, and efficiency versus a selected baseline, with count-weighted summaries, sparse-bin handling and accessible tabular equivalents. Cell selection opens source-scoped attempts without requerying an unrelated cohort.

## Acceptance

Check all location cells sum to the reported geometry count, that empty bins differ from 0% bins, and that clicking a cell shows matching game/attempt details.

## Atlas court grid

The map uses 2.5-foot square cells on a 50-by-47-foot half court. The x-axis is relative to the basket toward each sideline, and the baseline is 5.1 feet behind the basket. The longitudinal limit is midcourt. An attempt must have reported coordinates within the court to enter a cell. Density shows the relative attempt count among visible cells. The accuracy and comparison layers show gray for cells with fewer than five attempts in a required cohort. The cell table lists the underlying counts, including real 0-for-N samples, and each cell opens only its matching source observations.
