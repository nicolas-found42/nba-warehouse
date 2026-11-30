# Basketball Atlas

Basketball Atlas is a macOS desktop app for exploring the local NBA warehouse. Open a season to see scores, standings and a calendar. Search for a player to follow their career, or open a box score from any league with recorded games.

- **Games** shows the final, period scores, and player and team boxes. When play and shot data exist, filter the game by team, player or phase, and pin two stretches to compare their shot locations.
- **People & teams** follows players and franchises across seasons and leagues. Draft and combine results, coaching, awards, trades and reported salaries are available on the relevant pages.
- **Compare stats** plots season tracking, estimated ratings and directional player matchups. Select a region to find its observations or overlay another season at the same scale.
- **Before Tip** shows the published schedule, roster and injury reports at a chosen cutoff. Open it from an upcoming or completed NBA fixture.
- **League history** includes draft classes, award voting, venues, officiating and historical standings. Full stat lines and source details are also available from game, career, team and analysis pages.

The app uses Rust and Tauri with native DuckDB 2.0.0. The data stays on the computer and the warehouse file is read-only. It defaults to the warehouse in `~/Library/Application Support/NBA Warehouse/data/`. Set `ATLAS_WAREHOUSE` to use a different file. On the warehouse’s APFS volume, Atlas makes an isolated copy-on-write reader snapshot under the warehouse’s shared lock. Use the refresh button to pick up the next release.

## Research and scores

Use **Research** to open statistical finders, comparisons, shot analysis, lineup and possession analysis, postseason history, and team operations. **Games** opens the date-based scoreboard, following feed and alert settings. **Research views** in the toolbar saves named presets or exports a portable view. Supported result tables have **Columns** and **Export** controls. Desktop exports save to Downloads with a distinct filename.

- **Game finder** combines stat thresholds. **Qualifying game counts** ranks players or teams by the number of matching games.
- **Rest splits** on player profiles compares performance by days since the player’s previous recorded appearance.
- **Pairs & trios** ranks audited groups across a lineup sample. From a five-player unit, open the rankings for groups made up of those five players.
- **Schedule density** in Seasons compares a team’s rest and recent game load with each opponent’s.
- **Pregame odds timeline** in Before Tip shows timestamped quotes by market and sportsbook through the selected cutoff.

Finder supports observed game-number ranges, published playoff rounds and seeds, neutral-site and overtime filters, and player age, listed height and position, lineup role and draft filters. **Seasons & careers** can filter individual games before aggregating them, then qualify the result on separate aggregate thresholds. It supports player rates per 36 or 48 minutes, weighted shooting percentages, plus/minus, double-doubles and triple-doubles. Historical box stats with insufficient evidence stay blank. **Streaks** can use a home, away or opponent sequence. **Game spans** can require a minimum number of games meeting several stat conditions. **Quarters & halves** includes team scoring margin and player field goals that reconcile to the game box. On Research, **Event finder** links recorded plays back to Game Lab, and Shooting can find late-game attempts to tie or take the lead. Exportable tables also support Markdown.

**Advanced seasons** ranks Basketball Reference’s published NBA regular-season stats, including Win Shares, BPM, VORP, PER, and rates per 75 or 100 team possessions. Search full seasons or team stints. Additive Win Shares and VORP can cover several seasons. Date and opponent splits use **Seasons & careers**.

**Event finder** supports made and missed shots, two- and three-pointers, and-one opportunities and conversions, rebound direction, recorded assists, steals and blocks, and turnover subtypes. Combine event, season stage, period, clock range, and score or margin immediately after the play. Score filters require a known score.

**WNBA & college finders** searches player and team games, seasons and careers in the WNBA and both NCAA Division I competitions. Qualifying counts cover seasons per player, players by school or league season, game appearances by season, and distinct team games with a qualifying player. WNBA also has streaks, fixed-game spans and Versus with up to six subjects or two opponents head to head. College season filters use the ending year. Search by conference, NCAA tournament outcome, round, region, seed, game-time AP rank, venue and overtime where the archive has coverage. AP filters use the most recent dated, usable poll before game day. A game on a recorded poll release day has an unknown rank when the release time is unavailable. Game results link to local box scores and source files. Career totals use verified player identities, including players who transferred schools, and report identity coverage.

Import the competition archive from the Atlas app directory. This downloads public SportsDataverse releases and builds a separate read-only data file beside the warehouse. Subsequent imports reuse the downloads. Use `--replace` to update an existing competition file, and add `--refresh` to download the releases again. Set `ATLAS_COMPETITION_DATA` to put the competition file elsewhere.

```sh
uv run scripts/import-competitions.py
```

The importer keeps a source link for SportsDataverse releases and NCAA record books. It uses ESPN final scores for unambiguous college joins and the NCAA play-by-play archive for the other games. When the derived college team box disagrees with the chosen final score, its other counting stats are left blank. The earliest seasons have sparser player and team boxes. Latest college seasons may be in progress. [SportsDataverse releases](https://github.com/sportsdataverse/sportsdataverse-data/releases)

The scoreboard uses published schedules and warehouse results by default. To enable a live source, set `ATLAS_SPORTRADAR_API_KEY` for an entitled account and `ATLAS_SPORTRADAR_GAME_MAP` to a JSON file mapping canonical NBA game IDs to verified Sportradar game UUIDs, then enable the feed in **Games**. For local replay, set `ATLAS_LIVE_SCORES_FILE` instead. Score alerts check for new warehouse releases while Atlas is open.

Game-level optical tracking and advanced metrics can be loaded from local evidence in the relevant view. Team operations can load local evidence for contract terms, cap charges, options, and verified trade assets. These records retain their sources and availability.

[Competitor comparison, feature plans and verification](../../docs/research/basketball-atlas-feature-gaps/README.md)

## Build the macOS app

```sh
npm ci
npm run build:mac
```

The bundle is at `src-tauri/target/release/bundle/macos/Basketball Atlas.app`. It includes the matching DuckDB library and frontend assets. It expects the existing warehouse file on disk.

The local bundle uses ad hoc signing without hardened runtime so macOS can load the bundled DuckDB library. Verify startup from the app directory with `swift scripts/verify-mac-launch.swift "src-tauri/target/release/bundle/macos/Basketball Atlas.app"`.

## Headless screenshots and verification

Start `npm run dev` in a terminal, then run:

```sh
cargo build --manifest-path src-tauri/Cargo.toml
npm run verify:headless
npm run verify:headless -- features
npm run verify:headless -- warehouse-research
npm run verify:headless -- stathead
npm run verify:headless -- competitions
node scripts/verify-shooting.mjs
```

The verifier runs Chromium headless and connects the frontend to the app’s real Rust queries over a debug-only local subprocess. The default checks representative NBA, BAA and ABA fixtures, source-specific shot counts, cutoff behavior, career and franchise routes, comparisons, all 66 core relations, and the seven warehouse routines used for replay and identity matching. The `features` pass checks the research entry points, finder results, saved view presets, following and spoiler controls against the local release. The `warehouse-research` pass checks multi-stat queries, player rest splits, pair and trio rankings, schedule density, pregame odds timelines and quarter statistics. The `stathead` pass checks game and player context, streaks, span qualification, grouped counts, Markdown export and cross-game events. After importing the competition archive, the `competitions` pass checks all three league routes, qualifying-game counts, WNBA streaks, spans and Versus, NCAA tournament context, box score drilldowns and export.

Screenshots are written to `~/Library/Application Support/Basketball Atlas/Development Screenshots/` by default. Use `ATLAS_SCREENSHOTS` to choose a different folder. Set `ATLAS_CHROME` if Chrome is installed in a different location.

The desktop design is based on the [warehouse research and coverage map](../../docs/research/core-visualizer.md).
