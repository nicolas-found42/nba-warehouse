# Shooting context and optical tracking

## Competitor evidence

NBA CourtOptix describes player movement and ball trajectory views that need optical observations. [CourtOptix](https://www.nba.com/news/nba-courtoptix) · [Hawk-Eye deployment](https://pr.nba.com/nba-sony-hawk-eye-innovations-partnership)

## Atlas baseline

Atlas’s Workbench can access existing season tracking families. No raw shot detail rows or play-level trajectories were found in the local published warehouse. [Workbench](../../../apps/basketball-atlas/src-tauri/src/workbench.rs#L21)

## Implementation

Define a validated local import and inspection path for licensed position and trajectory data, with frames keyed by game, clock and provider event identity. Add a synchronized half-court viewer with seek/play, identity and field coverage and an event timeline. Enable tracking playback for verified imports.

## Acceptance

Verify play/pause, gaps, identity, action alignment and malformed imports with synthetic fixtures, then any authorized real fixture. Mark position, trajectory and derived provider coverage independently.

## Local import format

Open **Shooting → Optical tracking** and choose a game, or open the game’s **Game tracking** tab. Import a UTF-8 JSON file that you are authorized to use. Atlas validates the file against the selected warehouse game and stores it in the app’s local browser database. Removing the import clears that game’s local copy.

The root object contains `version: 1`, `source`, `game_id` and any of the lists `frames`, `events`, and `metrics`. Use warehouse IDs as strings to preserve precision and any leading zeros. The `source` is the data publisher or the user’s own capture identifier. A track may supply ball coordinates, player positions, or both. A metrics-only file is also supported.

- Each entry in `frames` requires increasing `t_ms` timestamps in milliseconds, `period`, and `seconds_remaining`. The optional `positions` list holds `{person_id, x, y}` objects. The optional `ball` holds `{x, y, z}` with optional height `z`. Coordinates are in feet on a 50-by-94-foot court, with `x` measured from the left sideline and `y` from one fixed end line. Keep the same coordinate orientation throughout a file.
- An entry in `events` holds a unique provider `id`, `t_ms`, `period`, `seconds_remaining`, and a `label`. Attach the provider event to a frame with `event_id`. The optional `action_number` links to an Atlas play in the same game and period. Atlas validates the linked clocks within one second. Provider IDs remain visible when no Atlas action is available.
- An entry in `metrics` holds `group`, `name`, and a finite `value` with optional `unit`. Supply `team_id` for a team metric or `person_id` for a player metric. Use `person_id` and `opponent_id` for a directional matchup. Players must have a box-score identity in the selected game. Each group, subject, opponent, and metric name identifies one row.

Files may contain at most 100,000 frames, 10,000 events, or 30,000 metrics, up to the 30 MB file limit. The viewer displays recorded frames and leaves gaps over 500 ms visible during playback. Confirm coverage in the app before treating a missing trajectory or metric as an observed zero.

Live CourtOptix and Hawk-Eye observations require an authorized source. Atlas can play and inspect the imported data once supplied.
