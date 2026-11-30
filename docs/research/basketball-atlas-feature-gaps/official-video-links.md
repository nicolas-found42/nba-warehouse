# Official video and highlight links

## Competitor evidence

NBA’s video status documentation and Stats event interface describe video for eligible games and event filters. [Video status](https://www.nba.com/stats/help/videostatus) · [Events](https://www.nba.com/stats/events)

## Atlas baseline

Atlas can select a shot and linked play but has no official watch action. [Game Lab](../../../apps/basketball-atlas/src/game.tsx#L200)

## Implementation

Link to official game video and to precise Stats event URLs only where the provider game and action identity are supported. Use the default browser, encode identifiers, label unknown clip availability, and keep an official game link as the fallback. Store links and provenance locally and avoid downloading or bundling third-party videos.

## Acceptance

A known video-covered NBA event opens the correct documented provider view. A historical or unverified action gets the correct fallback or unavailable text. Check the link against the provider route and ensure non-NBA IDs are excluded.
