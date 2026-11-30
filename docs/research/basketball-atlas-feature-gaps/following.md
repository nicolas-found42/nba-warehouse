# Following teams, players and games

## Competitor evidence

The NBA App has a personalized Following feed, and ESPN lets users follow teams and players. [NBA Following](https://pr.nba.com/nba-app-launches-new-digital-features-highlighted-by-multiview-ahead-of-the-2024-25-season) · [ESPN App](https://plus.espn.com/app)

## Atlas baseline

Atlas stores static view bookmarks. [Bookmarks](../../../apps/basketball-atlas/src/app.tsx#L65)

## Implementation

Store typed favorite IDs locally and add follow toggles to team, player and game views. Show a followed feed grouped by date, matching player appearances and verified scheduled team memberships where available. Maintain ordering and avoid conflating a saved view with an entity follow.

## Acceptance

Follow a team, an active player and a game, reload, and confirm one feed card per game with multiple matches. Missing player roster evidence produces no guessed affiliation.
