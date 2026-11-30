# On/off and with-or-without analysis

## Competitor evidence

PBP Stats has on/off and combination endpoints and Cleaning the Glass lets the user select players to include and exclude. [PBP Stats docs](https://api.pbpstats.com/docs) · [Cleaning the Glass example](https://cleaningtheglass.com/stats/team/21/lineups?off=4436&on=5091)

## Atlas baseline

Atlas displays raw rotations and tracking matchups. [Rotation rendering](../../../apps/basketball-atlas/src/game.tsx#L247)

## Implementation

Reuse valid five-player units and possession outcomes. Partition a team’s eligible minutes and possessions by a player being on or off and support multi-player include/exclude conditions. Weight points per 100 by actual denominators, show covered games and link to the underlying units.

## Acceptance

For an audited team sample, on plus off equals the covered sample, including when periods are missing. Contraindicated include/exclude filters are rejected and duplicate possession attribution is absent.
