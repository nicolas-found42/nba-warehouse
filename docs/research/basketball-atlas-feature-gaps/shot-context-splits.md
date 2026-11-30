# Contextual shooting splits

## Competitor evidence

NBA Stats provides shooting dashboards for closest defender, touch time, dribbles and shot clock, along with opponent shooting. [Stats dashboard links](https://www.nba.com/stats/quicklinks) · [Defender splits](https://www.nba.com/stats/players/shots-closest-defender)

## Atlas baseline

Atlas supports several season tracking families in a generic scatter plot. Game Lab filters a single game by actor, period and range. [Compare Stats](../../../apps/basketball-atlas/src/workbench.tsx#L78) · [Game Lab](../../../apps/basketball-atlas/src/game.tsx#L181)

## Implementation

Expose curated catch-and-shoot, pull-up and defense samples as dedicated tables, with denominators. Add accessible clock, distance, outcome and score-context filters to the Shooting Explorer using verifiable inputs. Use an import for exact defender, dribble, touch and shot-clock buckets whose local raw tables are empty. Never use the period clock as a shot clock.

## Acceptance

Validate a real season of aggregate tracking, a tie-or-go-ahead shot filter with known prior score, and a source fixture with populated and missing bucket fields.

## Local context import

In **Shooting → Context splits**, select **Import shot context JSON**. Use this example shape with data from an authorized source.

```json
{
  "version": 1,
  "source": "Example provider",
  "rows": [
    {
      "season": "2025-26",
      "stage": "Regular",
      "team_id": "1610612744",
      "dimension": "defender",
      "bucket": "4–6 ft",
      "attempts": 10,
      "makes": 4,
      "threes": 1
    }
  ]
}
```

Supported dimensions are `defender`, `dribbles`, `touch_time`, and `shot_clock`. Use warehouse IDs as strings in the optional `person_id` and `team_id` fields. A row with neither ID represents a league aggregate. Each dimension and bucket must be unique within the season, stage, player and team scope. `threes` counts made three-pointers and may be omitted when unavailable, leaving eFG% undefined. The context file remains local. Choose a different dimension or season to see whether the file covers it.

Omit `bucket` or use `null` for explicitly unbucketed observations. Atlas displays those rows as **Unreported**.
