# Hide scores

## Competitor evidence

NBA Hide Scores masks scores and game-revealing details while leaving a person able to choose when to see results. [NBA support](https://support.watch.nba.com/hc/en-us/articles/115000587174-Hide-Scores)

## Atlas baseline

Atlas renders final scores on lists, search and game detail. [Game list](../../../apps/basketball-atlas/src/seasons.tsx#L12) · [Game view](../../../apps/basketball-atlas/src/game.tsx#L67)

## Implementation

Add a preference persisted locally and an intentional per-game reveal. Gate scores, outcomes, records, charts, accessible names, alerts and bookmarked titles on score-bearing navigation surfaces. Limit revealed state to the intended game and avoid leaking a result in a live or archive feed.

## Acceptance

Turn hiding on, navigate across date, search, season, favorites, and game detail. Assert the score is absent from rendered text and accessible descriptions until revealed, and the preference survives restart.
