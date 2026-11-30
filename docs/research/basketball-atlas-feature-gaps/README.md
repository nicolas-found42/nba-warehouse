# Basketball Atlas competitive feature research

The [November 29 follow-up](#november-29-follow-up) compares the current app with public basketball products and open-source projects. The feature plans below document the earlier implementation pass.

Research date November 27, 2026. This report compares publicly documented basketball workflows against the local Basketball Atlas checkout. The existing app reads the local NBA warehouse and already covers cross-league seasons, box scores, linked plays and shots, player and franchise history, cohort analysis, pregame replay, and local bookmarks. [Atlas README](../../../apps/basketball-atlas/README.md) · [Local coverage study](../core-visualizer.md)

Each linked plan records the competitor evidence, Atlas baseline, implementation and a reproducible check. A feature that depends on live, contractual, optical or licensed inputs also needs an explicit data contract and a visible availability state.

## Comparison findings

| Workflow | What established products add |
| --- | --- |
| Historical research | Stathead combines league, seasons, opponent, stage and stat conditions, then ranks games, seasons, streaks and fixed spans. StatMuse starts from a plain-language question and returns the rows behind the answer. [Stathead basketball](https://www.sports-reference.com/stathead/sport/basketball) · [StatMuse example](https://www.statmuse.com/nba/ask/stephen-curry-last-10-games) |
| Game and lineup analysis | NBA Stats publishes advanced boxes and event video, ESPN provides probability and game-flow charts, and PBP Stats and Cleaning the Glass build on possessions and multi-player units. Atlas has the strongest immediate path for advanced box measures. Accurate possession and lineup analysis depends on reconciled event ordering and coverage. [NBA advanced boxes](https://www.nba.com/news/inside-the-box-score-2021-nba-finals-game-2) · [ESPN Gamecast](https://www.espn.com/nba/game/_/gameId/401859967/knicks-spurs) · [PBP Stats OpenAPI](https://api.pbpstats.com/openapi.json) |
| Shooting and tracking | BallR and Dunks & Threes offer multi-game shot maps, zone splits and baselines. NBA CourtOptix adds optical measurements. The warehouse has 5,917,811 chart observations marked with reported geometry, with coordinate validation still required, and season tracking aggregates. Ball trajectories and detailed defender inputs require additional data. [BallR](https://github.com/toddwschneider/ballr) · [Dunks & Threes](https://dunksandthrees.com/games/22600041) · [NBA CourtOptix](https://www.nba.com/news/nba-courtoptix) |
| Postseason and records | RealGM and Basketball Reference connect brackets, series results, franchises and player paths. NBA Stats adds qualified leaderboards. Local round labels cover 3,574 of 4,552 NBA playoff games in the research read, so an historical bracket needs explicit format evidence or an unresolved round. [RealGM bracket](https://basketball.realgm.com/nba/playoffs/brackets/1986) · [NBA qualifying minimums](https://www.nba.com/stats/help/statminimums) |
| Team operations | Spotrac shows cap components and contract obligations. Fanspo supports multi-team scenarios with individual rule explanations, and the NBA publishes dated transactions and trade assets. Atlas can use existing reported salaries immediately. Cap hits, guarantees and complete trade legality require sourced, date-effective inputs. [Spotrac cap sheet](https://www.spotrac.com/nba/los-angeles-lakers/cap/_/year/2026) · [Fanspo trade rules](https://fanspo.com/nba/trade-machine/rules) · [NBA transactions](https://www.nba.com/players/transactions?Month=11) |
| Daily scores and pregame | NBA and Sofascore combine date-based games, personal following, reminders, score hiding and watch availability. Atlas can support archived finals, published schedules and as-of odds locally. Live scores and broadcast claims depend on separate timestamped evidence. [Sofascore NBA](https://www.sofascore.com/basketball/tournament/usa/nba/132) · [NBA App features](https://pr.nba.com/nba-brings-fans-closer-to-live-games-with-new-digital-experiences-for-2026-27-season) · [Warehouse odds](../../../README.md#pregame-queries) |
| Reproducible analysis | Sports Reference exposes export and share actions. Synergy Basketball offers named filters and configurable columns. Atlas bookmarks route hashes, leaving some selections transient. [Sports Reference sharing](https://www.sports-reference.com/sharing.html) · [Synergy quick filters](https://support.synergysports.com/support/solutions/articles/77000565433-team-site-for-basketball-getting-started) |

## Feature plans

### Statistical search

| Feature | Status |
| --- | --- |
| [Game finder](game-finder.md) | Implemented |
| [Season and career finder](season-career-finder.md) | Implemented |
| [Streak finder](streak-finder.md) | Implemented |
| [Fixed-game span finder](span-finder.md) | Implemented |
| [Quarter and half finder](quarter-finder.md) | Implemented |
| [Plain-language stat search](plain-language-stat-search.md) | Implemented |
| [League and franchise leaderboards](stat-leaderboards.md) | Implemented |
| [Single-game records board](single-game-records.md) | Implemented |

### Game Lab

| Feature | Status |
| --- | --- |
| [Advanced box scores and Four Factors](advanced-box-score.md) | Implemented |
| [Scoring runs and lead changes](scoring-runs.md) | Implemented |
| [In-game win, cover and leverage estimates](game-probability.md) | Implemented |
| [Official video and highlight links](official-video-links.md) | Implemented |
| [Game-level tracking and matchup tables](game-tracking.md) | Implemented · source input required |

### Lineup and possession analysis

| Feature | Status |
| --- | --- |
| [Five-player lineup explorer](lineup-explorer.md) | Implemented |
| [On/off and with-or-without analysis](on-off-analysis.md) | Implemented |
| [Possession finder](possession-finder.md) | Implemented |
| [Possession context and late-game splits](possession-context.md) | Implemented |
| [Transition, half-court and putback efficiency](play-context-efficiency.md) | Implemented |

### Shot analysis

| Feature | Status |
| --- | --- |
| [Multi-game shooting explorer](shooting-explorer.md) | Implemented |
| [Shot density and efficiency maps](shot-density-map.md) | Implemented |
| [Zone splits and shot profiles](shot-zone-profiles.md) | Implemented |
| [Contextual shooting splits](shot-context-splits.md) | Implemented · extended by source inputs |
| [Expected shooting from historical location](expected-shooting.md) | Implemented |
| [Shooting context and optical tracking](tracking-context.md) | Implemented · source input required |

### Historical comparisons

| Feature | Status |
| --- | --- |
| [Player and team versus comparison](versus-comparison.md) | Implemented |
| [Postseason brackets](postseason-brackets.md) | Implemented |
| [Player postseason history](player-postseason-history.md) | Implemented |
| [Franchise postseason history](franchise-postseason-history.md) | Implemented |

### Team operations

| Feature | Status |
| --- | --- |
| [Transaction finder](transaction-finder.md) | Implemented |
| [Structured trade assets and directions](trade-assets.md) | Implemented · extended by source inputs |
| [Roster acquisition history](roster-acquisitions.md) | Implemented |
| [Team payroll and cap sheets](payroll-explorer.md) | Implemented · extended by source inputs |
| [Multi-year contract outlook](contract-outlook.md) | Implemented · extended by source inputs |
| [Free-agent and option tracker](free-agent-tracker.md) | Implemented · source input required |
| [Trade and roster scenarios](trade-scenarios.md) | Implemented · extended by source inputs |

### Daily scores and pregame

| Feature | Status |
| --- | --- |
| [Date-based scoreboard](daily-scoreboard.md) | Implemented |
| [Following teams, players and games](following.md) | Implemented |
| [Game and availability alerts](score-alerts.md) | Implemented |
| [Hide scores](spoiler-control.md) | Implemented |
| [Calendar export](schedule-calendar-export.md) | Implemented |
| [Live score and clock feed](live-score-feed.md) | Implemented · source input required |
| [Broadcast and streaming lookup](broadcast-lookup.md) | Implemented · extended by source inputs |
| [Point-in-time pregame odds](pregame-odds.md) | Implemented |

### Exports and saved research

| Feature | Status |
| --- | --- |
| [CSV export](csv-export.md) | Implemented |
| [Excel export](excel-export.md) | Implemented |
| [Shareable evidence tables](html-evidence-export.md) | Implemented |
| [Portable analysis views](portable-views.md) | Implemented |
| [Saved filters and research presets](saved-presets.md) | Implemented |
| [Custom table columns](custom-table-columns.md) | Implemented |

## Implementation and verification

Atlas runs the new queries through its typed request bridge on a read-only warehouse generation. The implementation shares canonical game, person and team identifiers. It validates ordinary UI entry points against the local warehouse and uses deterministic fixtures for edge cases and imported data.

| Workflow | Implementation | Representative verification |
| --- | --- | --- |
| Statistical search | [Finder view](../../../apps/basketball-atlas/src/finder.tsx) · [typed queries](../../../apps/basketball-atlas/src-tauri/src/finder.rs) | All eight views ran through Chromium and local DuckDB. The 2023–24 playoff finder returned 635 points in 22 appearances for Luka Dončić. The checks covered streak boundaries, incomplete spans, stable pagination, weighted percentages, BAA coverage, and the 100-point NBA game. |
| Game Lab | [Game view](../../../apps/basketball-atlas/src/game.tsx) · [advanced analysis](../../../apps/basketball-atlas/src/game-analysis.tsx) · [probability model](../../../apps/basketball-atlas/src-tauri/src/game_analysis.rs) | Game `0022301000` returned a 553-event probability curve and 20 ranked leverage possessions. Game `0042000402` returned a 562-event curve using a verified pre-tip spread. The checks covered overtime, official event video links, advanced NBA and ABA boxes, score runs and the game tracking import. |
| Lineups and possessions | [Analysis view](../../../apps/basketball-atlas/src/lineups.tsx) · [possession reconstruction](../../../apps/basketball-atlas/src-tauri/src/lineups/ledger.rs) | Double-overtime game `0022500005` produced 243 audited possessions and 58 verified minutes. Chromium verified lineup and on/off drilldowns, possession filters, and play-context import. Target-score phases and unresolved periods have explicit coverage states. |
| Shooting and tracking | [Shooting view](../../../apps/basketball-atlas/src/shooting.tsx) · [queries](../../../apps/basketball-atlas/src-tauri/src/shooting.rs) · [browser verifier](../../../apps/basketball-atlas/scripts/verify-shooting.mjs) | NBA and ESPN each returned 179 observations for `0022600294`, with 175 and zero valid coordinates respectively. The checks covered count conservation, score-context filters and prior-only expected values. Imported fixtures exercised optical playback, game metrics and directional matchups. |
| Historical comparisons | [Postseason view](../../../apps/basketball-atlas/src/postseason.tsx) · [series analysis](../../../apps/basketball-atlas/src-tauri/src/postseason.rs) | Browser and warehouse checks verified all postseason routes, 89 champion seasons, 1954 round-robin pools, the 2024 bracket, Tatum’s title path, and seven opposed LeBron–Curry Finals appearances. Cases distinguish recorded DNP from missing box evidence. |
| Team operations | [Front office view](../../../apps/basketball-atlas/src/front-office.tsx) · [scenario rules](../../../apps/basketball-atlas/src-tauri/src/front_office.rs) | Chromium verified all seven routes, including a five-team trade, Boston’s reported payroll, local cap and option evidence, and a three-team scenario. Rules return an unknown status for insufficient evidence. |
| Scoreboard and pregame | [Scoreboard view](../../../apps/basketball-atlas/src/scoreboard.tsx) · [browser verifier](../../../apps/basketball-atlas/scripts/verify-scoreboard.mjs) | Real-data checks verified date filters, favorite teams and appearances, deduplication, odds cutoffs and spoiler reveal. Recorded live sequences exercised stale and terminal states. |
| Exports and saved research | [Output controls](../../../apps/basketball-atlas/src/research-output.tsx) · [format writers](../../../apps/basketball-atlas/src/output-formats.ts) · [native output](../../../apps/basketball-atlas/src-tauri/src/native_output.rs) | Independent parsers checked 52 exported records, row order, workbook types and source metadata. Chromium opened a frozen HTML report offline and reopened Game pins, Workbench selections and an exact Before Tip cutoff in fresh contexts. Preset defaults, keyboard column ordering, release notices and invalid imports were tested. |

### Data availability

Optical trajectories, detailed provider shot context, game-level tracking and complete contract and cap evidence use validated local imports. The Sportradar adapter requires an entitled account and verified game ID mappings. Provider responses and replay behavior were verified with fixtures. Notification submissions retain an in-app copy, and banners depend on macOS notification settings.

### Application verification

The release build and its local code signature verified successfully. All 28 Rust tests passed. Chromium passed the baseline check of all 66 warehouse relations and seven routines, the integrated feature check, and the dedicated shooting and scoreboard checks. The report index was checked for one unique file per feature and valid local links. [Atlas build and verification commands](../../../apps/basketball-atlas/README.md)

## Research coverage

Eight workers compared historical finders, game analysis, lineup and possession analysis, shot and tracking analysis, historical comparisons, team operations, daily scores, and research outputs. The plans cite publisher documentation or product behavior and a local implementation reference. Some publisher pages returned limited content or blocked retrieval. The research used the publisher’s API contract for PBP Stats, official NBA sources for game detail and transactions, and the public web fallback for inaccessible Stathead, Sofascore, Synergy and RealGM pages. Provider observation counts include unavailable pages, while this index admits features supported by readable primary evidence.

Atlas already implements a season calendar, basic standings, result and roster archives, individual game logs, a game-scoped linked court and play list, cohort scatters, franchises and moves, bookmarks, and pregame schedule/roster/injury replay. The comparison concerns additional workflows within Atlas’s basketball data scope. A pure media or account service and its proprietary content are outside the research comparison.

## November 29 follow-up

The strongest differences are in the questions competitors let users ask, the analysis they update during a game, and the data they have available by default. Atlas already has finders, shot maps, lineup and possession analysis, a date scoreboard, pregame odds snapshots, and a multi-team trade checker. This pass uses the local Atlas source in `apps/basketball-atlas/` as the baseline. The app source and release bundle are checkout-local. [Atlas README](../../../apps/basketball-atlas/README.md) · [App navigation](../../../apps/basketball-atlas/src/app.tsx#L22)

### Historical search

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **StatMuse** ranks players by the number of games satisfying several conditions at once, such as at least 30 points and 10 assists. | The structured finder applies a min/max to one metric. The question parser also chooses one metric and expects a named subject for these question forms. | [StatMuse example](https://www.statmuse.com/nba/ask/most-games-with-at-least-30-points-and-10-assists-in-nba-history) · [Finder form](../../../apps/basketball-atlas/src/finder.tsx#L113) · [Question parser](../../../apps/basketball-atlas/src-tauri/src/finder.rs#L782) |
| **Stathead** filters by a player's career game number, a team's season game number, playoff round and series game number. Its season finder can combine career results with draft round, pick, team and college. Its streak finder can look for consecutive home wins by a minimum margin. | Atlas exposes game stage and first, last or rolling spans. The finder has no series or draft predicates, and streak queries omit home/away and result predicates. | [Stathead tips](https://faq.sports-reference.com/portal/en/kb/articles/stathead-basketball-tips-and-tricks) · [Stathead sample searches](https://faq.sports-reference.com/portal/en/kb/articles/sample-searches-basketball) · [Finder request](../../../apps/basketball-atlas/src-tauri/src/finder.rs#L12) · [Streak validation](../../../apps/basketball-atlas/src-tauri/src/finder.rs#L880) |
| **Stathead Quarter Finder** ranks player points, rebounds, assists and other stats by period, and counts qualifying periods such as 20-point quarters. | Atlas’s quarter and half finder offers team points and player three-pointers made. The available local play and box evidence determines which additional metrics can be reconstructed. | [Stathead Quarter Finder examples](https://faq.sports-reference.com/portal/en/kb/articles/sample-searches-basketball) · [Atlas period metrics](../../../apps/basketball-atlas/src/finder.tsx#L53) · [Period query](../../../apps/basketball-atlas/src-tauri/src/finder.rs#L623) |
| **Basketball Reference** puts days of rest, starter/reserve and before/after All-Star splits in a player's season splits table. | Atlas has player game logs and career splits by competition stage. The player page has no equivalent situational splits table. | [Curry 2023–24 splits](https://www.basketball-reference.com/players/c/curryst01/splits/2024) · [Atlas player views](../../../apps/basketball-atlas/src/people.tsx#L78) |

### Possessions, lineups and player impact

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **PBP Stats** searches across games by leverage, a specific player and event role, or the previous possession’s shooter, defensive rebounder, turnover player or stealer. | Atlas filters by clock, margin, start, outcome, clutch and any event actor. Game Lab ranks leverage swings within a game. The cross-game finder does not expose leverage or the more specific actor predicates. | [PBP Stats possession API](https://api.pbpstats.com/openapi.json) · [Atlas possession filters](../../../apps/basketball-atlas/src-tauri/src/lineups.rs#L369) · [Game Lab leverage](../../../apps/basketball-atlas/src/game-analysis.tsx#L321) |
| **PBP Stats** enumerates and ranks smaller units from a selected five and shows individual stat lines while a specified lineup plays. | Atlas takes manually chosen with-or-without groups, with drilldowns to full units and opposing fives. Unit results give team-level points, time and ratings. | [PBP Stats lineup subunit and player-stat API](https://api.pbpstats.com/openapi.json) · [Atlas lineup tools](../../../apps/basketball-atlas/src/lineups.tsx#L373) · [Atlas unit metrics](../../../apps/basketball-atlas/src-tauri/src/lineups.rs#L339) |
| **Cleaning the Glass** uses competitive possessions by default, accounts for later comebacks when classifying garbage time, and contextualizes on/off with offensive and defensive Four Factors, league percentiles and expected-win equivalents. | Atlas has optional garbage-time and heave exclusion. Its classifier evaluates conditions at each possession start, and its on/off comparison reports efficiency. | [CTG garbage time](https://cleaningtheglass.com/stats/guide/garbage_time) · [CTG player on/off](https://cleaningtheglass.com/stats/guide/player_onoff) · [Atlas classification](../../../apps/basketball-atlas/src-tauri/src/lineups/ledger.rs#L270) · [Atlas on/off](../../../apps/basketball-atlas/src/lineups.tsx#L381) |
| **Dunks & Threes** publishes daily, date-specific offensive and defensive player impact estimates adjusted for teammates and opponents, with next-game predictions. | Atlas’s estimated ratings read published season aggregates. Its on/off analysis describes observed possessions. | [Expected EPM methodology](https://dunksandthrees.com/about/epm) · [Atlas ratings query](../../../apps/basketball-atlas/src-tauri/src/workbench.rs#L110) |
| **DARKO** automatically finds same-age historical player comparables and shows each comparable’s next five observed seasons, alongside separate player stat projections. | Atlas offers recorded careers and manually selected comparisons. It has no automatic same-age matching workflow. | [DARKO Jokić profile](https://www.darko.app/player/203999) · [Atlas career view](../../../apps/basketball-atlas/src/people.tsx#L78) · [Atlas versus view](../../../apps/basketball-atlas/src/postseason.tsx) |

### Film and optical tracking

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **Synergy** opens a playable clip set from a stat, lineup or play-type result, and opens the exact possession from its game flow chart. | Atlas links a verified individual NBA event to the official site. A stat or lineup result does not open a clip queue. | [Synergy Game Stats](https://support.synergysports.com/support/solutions/articles/39000033826-game-stats) · [Atlas game event controls](../../../apps/basketball-atlas/src/game.tsx#L345) |
| **Hudl Instat/Sportscode** imports video playlists and attached events to a synchronized timeline for tagging and drawing on film. **Synergy Editor** supports trimming, exporting and collaboratively editing playlists. | Atlas pins shot selections and saves research views. Its tracking import supplies events and coordinates, with no clip asset or video offset. | [Hudl basketball workflow](https://www.hudl.com/blog/hudl-instat-basketball-custom-workflows) · [Synergy custom edits](https://support.synergysports.com/support/solutions/articles/39000033876-creating-a-custom-edit) · [Synergy collaboration](https://support.synergysports.com/support/solutions/articles/39000033860-edit-sharing-and-collaboration) · [Atlas tracking format](../../../apps/basketball-atlas/src-tauri/src/shooting/import.rs#L9) |
| **NBA Inside the Game** detects zone/man on half-court possessions and compares usage and efficiency by scheme. **NBA CourtOptix** quantifies double-team frequency, duration and outcome. | Atlas accepts transition, half-court and putback labels. It can display supplied tracking metrics, but has no built-in scheme or double-team computation. | [NBA zone defense detection](https://www.nba.com/news/detecting-zone-defense-measuring-impact) · [CourtOptix double teams](https://www.nba.com/news/nba-courtoptix) · [Atlas context labels](../../../apps/basketball-atlas/src-tauri/src/lineups.rs#L421) · [Atlas tracking import](tracking-context.md) |
| **NBA Inside the Game** estimates how difficult each individual shot was using shooter orientation, balance and defensive contest from 3D body tracking. | Atlas estimates expected shooting by historical shot zone and point value. Its opt-in player position stream carries XY coordinates. | [NBA expected FG%](https://www.nba.com/news/intro-to-expected-field-goal-percentage) · [Atlas expected shooting](../../../apps/basketball-atlas/src-tauri/src/shooting.rs#L309) · [Atlas positions](../../../apps/basketball-atlas/src-tauri/src/shooting/import.rs#L33) |

### Team operations

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **Fanspo** seeds a trade with current rosters and picks and recalculates after roster moves such as signing into an exception, waiving or stretching a contract, extending a player or renouncing rights. | Atlas checks two-to-five-team scenarios with manually entered or imported values. The editor has no sequence of roster moves around a trade. | [Fanspo trade and cap manager](https://fanspo.com/nba/trade-machine) · [Atlas scenario editor](../../../apps/basketball-atlas/src/front-office.tsx#L317) |
| **Fanspo** surfaces salary-match tiers and recent signing or acquisition restrictions. **Spotrac** lists eligibility dates. **SalarySwish** tracks dated first- and second-apron triggers by team. | Atlas takes an input eligibility flag, covers selected matching and apron rules in a limited 2026–27 date window, and leaves newly triggered hard caps for additional review. | [Fanspo example check](https://fanspo.com/communities/nba/trades/jckzOFxSX0mTwb/clippers-commite-to-the-rebuild-and-warriors-move-kristaps) · [Spotrac restrictions](https://www.spotrac.com/nba/transactions/trade-restrictions) · [SalarySwish hard caps](https://www.salaryswish.com/hard-cap-tracker) · [Atlas rule engine](../../../apps/basketball-atlas/src-tauri/src/front_office.rs#L821) |
| **RealGM** shows a future pick ledger by franchise and year, tracing ownership, swap priority, protection fallbacks and originating trades. | Atlas shows the assets attached to individual transactions. Its scenario engine needs conditional ownership inputs for protected picks and swaps. | [RealGM detailed future draft picks](https://basketball.realgm.com/nba/draft/future_drafts/detailed) · [Atlas asset view](../../../apps/basketball-atlas/src/front-office.tsx#L224) · [Atlas pick rules](../../../apps/basketball-atlas/src-tauri/src/front_office.rs#L988) |
| **Spotrac** itemizes player cap hits, incentives, rights and qualifying-offer holds, exception origins and projected luxury tax. | Atlas shows reported salaries and league thresholds, with imports for dated team cap aggregates and some contract or exception evidence. The cap sheet does not reconcile those detailed components to an estimated tax bill. | [Spotrac cap table](https://www.spotrac.com/nba/boston-celtics/cap/_/year/2026) · [Spotrac tax table](https://www.spotrac.com/nba/boston-celtics/tax) · [Atlas cap import](../../../apps/basketball-atlas/src-tauri/src/front_office.rs#L59) · [Atlas payroll query](../../../apps/basketball-atlas/src-tauri/src/front_office.rs#L596) |

### Live game experience

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **NBA App Game Pulse** adds a live court, shot charts, quarter-by-quarter player stats, milestones, highlights and key-moment summaries. The **Lakers app** shows live boxes, play-by-play and lock-screen scores. | Atlas’s optional live payload carries score, clock, period, status and broadcast labels. Nonfinal NBA cards open Before Tip. Existing warehouse game detail has no live event stream. | [NBA Game Pulse](https://www.nba.com/news/nba-digital-experiences-2026-27) · [Lakers mobile app](https://www.nba.com/lakers/mobile-app) · [Atlas live response](../../../apps/basketball-atlas/src-tauri/src/score_feed.rs#L83) · [Atlas score cards](../../../apps/basketball-atlas/src/scoreboard.tsx#L168) |
| **Real Sports** offers live close-game alerts, player scoring bursts and milestones. **ESPN StreamCenter** synchronizes phone stats and alerts to the TV stream. | Atlas follows players, teams and games and can send local alerts for tip, published final and availability while the desktop app is open. It has no play-triggered alerts or video synchronization. | [Real Sports notification types](https://docs.realapp.link/basics/notifications) · [ESPN StreamCenter](https://espnpressroom.com/press-release/espn-launches-new-direct-to-consumer-service-enhanced-espn-app/) · [Atlas alert types](../../../apps/basketball-atlas/src/score-alerts.tsx#L22) |
| **NBA League Pass** plays up to four supported live games at once and offers condensed replays. Its Tap to Watch hands off to the relevant service by region. | Atlas can show the network and opens the official game or highlight page. It has no playback, replay catalog or regional service resolution. | [League Pass multiview](https://support.watch.nba.com/hc/en-us/articles/26849702436247-Multiview) · [Condensed replays](https://support.watch.nba.com/hc/en-us/articles/360011802673-Full-Game-Replays-and-Condensed-Game-Availability) · [Tap to Watch](https://support.watch.nba.com/hc/en-us/articles/45190697886743-How-Can-I-Watch-Tonight-s-NBA-Games) · [Atlas watch lookup](../../../apps/basketball-atlas/src/scoreboard.tsx#L211) |

### Public-source visualizations and research tools

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **BallR** offers smooth density, hexbin volume and efficiency, and individual-shot scatter for a multi-game selection. It downloads chart images. | Atlas’s multi-game map uses square cells with selectable attempt, accuracy and relative layers. Its individual-shot scatter is game-scoped. Research exports cover CSV, Excel, HTML and portable view settings. | [BallR chart types](https://github.com/toddwschneider/ballr#screenshot) · [BallR PNG download](https://github.com/toddwschneider/ballr/blob/f673c7932f1a1bd7c2c88b70bbdcff9b2e07ef14/www/ballr.js#L2-L10) · [Atlas multi-game map](../../../apps/basketball-atlas/src/shooting.tsx#L314) · [Atlas game scatter](../../../apps/basketball-atlas/src/game.tsx#L330) · [Atlas exports](../../../apps/basketball-atlas/src/research-output.tsx#L300) |
| **Syracuse True Shot Charts** models continuous court value from shots and resulting free throws, including shooting fouls and and-ones, and shows how it differs from field-goal-only value. The research implementation estimates missing shooting-foul locations. | Atlas models expected field-goal value by zone and point value. A comparable total-value model needs reliable shot-to-foul and free-throw links plus a policy for missing locations. | [Syracuse research implementation](https://github.com/Syracuse-University-Sport-Analytics/continous_shot_selection) · [Atlas aggregation](../../../apps/basketball-atlas/src-tauri/src/shooting.rs#L233) · [Atlas expectation model](../../../apps/basketball-atlas/src-tauri/src/shooting.rs#L309) |
| **NBA Game Density App** compares a team’s rolling schedule density and rest with its opponent’s, and estimates road routes and time-zone travel. | Atlas has calendars, results and team game logs. Its season and team views have no opponent-relative schedule-load or travel analysis. | [NBA Game Density App workflow](https://github.com/josedv82/NBA-Game-Density-App#app-workflow) · [Atlas season calendar](../../../apps/basketball-atlas/src/seasons.tsx#L73) |
| **NBA Graph** finds the shortest chain between two players through shared team relationships and gives the chain a shareable URL. | Atlas links people, teams and seasons and compares selected players. It does not expose a relationship-path search. | [NBA Graph path search source](https://github.com/TGOlson/nba-graph/blob/761d578c6ddabb7bf587c0547ddd078e36b8a92f/src/app/components/PathSearch.tsx#L65-L126) · [Atlas routes](../../../apps/basketball-atlas/src/app.tsx#L148) |

### Scouting, draft and league coverage

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **CerebroHoops** builds prospective player shortlists across youth, college and professional competitions using role, skill and competition-relative scores. **RealGM** filters international player seasons by league, prospect and position and links records to the same player across leagues. | Atlas career rows combine NBA, BAA and ABA. Its comparison workbench uses published tracking, estimated ratings and matchup data from the existing warehouse. | [CerebroHoops Global Search](https://www.cerebrosports.com/pro-teams) · [RealGM international stats](https://basketball.realgm.com/international/stats) · [Atlas career query](../../../apps/basketball-atlas/src-tauri/src/people.rs#L59) · [Atlas metric modes](../../../apps/basketball-atlas/src-tauri/src/workbench.rs#L21) |
| **Stathead** adds WNBA and men's and women's college finders. **WNBA Stats** has advanced lineup reports, **NBA G League Stats** has tournament and situational player splits, and **FIBA** has tournament phase leaderboards. **Sofascore** covers live games in competitions such as EuroLeague and men's and women's NCAA basketball. | Atlas’s archive selector offers NBA, BAA and historical ABA, with an optional NBA live feed. Each additional competition needs a data source and coverage specific to its schedule and format. | [Stathead Basketball](https://www.sports-reference.com/stathead/sport/basketball) · [WNBA lineup stats](https://stats.wnba.com/lineups/advanced/) · [G League example player](https://stats.gleague.nba.com/player/1630241/advanced/) · [FIBA U19 Women’s World Cup stats](https://www.fiba.basketball/en/events/fiba-u19-womens-basketball-world-cup-2025/stats) · [Sofascore basketball](https://www.sofascore.com/basketball) · [Atlas league selector](../../../apps/basketball-atlas/src/seasons.tsx#L46) |
| **NBADraft.net** publishes upcoming mock drafts with projected pick, measurements, position, school and class, plus an edition selector. | Atlas shows recorded draft picks and combine measurements. The draft view has no forward-looking mock board. | [NBADraft.net mock drafts](https://www.nbadraft.net/nba-mock-drafts/) · [Atlas draft and combine](../../../apps/basketball-atlas/src/people.tsx#L100) |

### Forecasts and market history

| Competitor workflow | Atlas today | Evidence |
| --- | --- | --- |
| **Basketball Reference** simulates the rest of the schedule and the play-in to publish seed distributions. **TeamRankings** publishes projected records and playoff and title probabilities. | Atlas shows observed standings and estimates single-game win, cover and leverage from historical play states. It has no remaining-season simulation. | [Basketball Reference playoff probabilities](https://www.basketball-reference.com/friv/playoff_prob.html) · [TeamRankings projections](https://www.teamrankings.com/nba/projections/standings/) · [Atlas standings](../../../apps/basketball-atlas/src/seasons.tsx#L95) · [Atlas game model](../../../apps/basketball-atlas/src-tauri/src/game_analysis.rs#L277) |
| **TeamRankings** charts a game's spread history with opening, high, low and last values and finds historical games with similar line movement. | Atlas can compare two selected pregame cutoffs. Its warehouse retains eligible quotes and reported openings and closings, so a timeline can use those records where captured. | [TeamRankings spread history example](https://www.teamrankings.com/nba/matchup/spurs-kings-2026-11-23/spread-movement) · [Atlas cutoff comparison](../../../apps/basketball-atlas/src/replay.tsx#L138) · [Warehouse quote views](../../../warehouse/betting_features.sql#L72) |
| **BetIQ** filters historical games by spread, home/away, rest and other conditions, then reports outright, spread and total results alongside the matching game rows. | Atlas’s pregame odds query starts from one fixture. Game Lab separately offers held-out calibration of its game probability model. | [BetIQ Custom NBA Betting Trends](https://betiq.teamrankings.com/nba/betting-trends/custom-trend-tool/) · [Atlas odds query](../../../apps/basketball-atlas/src-tauri/src/scoreboard.rs#L357) · [Atlas calibration](../../../apps/basketball-atlas/src/game-analysis.tsx#L314) |
| **Outlier** joins player prop quotes with recent, season and opponent-specific historical hit rates. | Atlas can query past player performances. Its warehouse odds contract covers full-game moneylines, spreads and totals. Quoted player markets need another feed or source contract. | [Outlier Prop Finder](https://help.outlier.bet/en/articles/6711738-research-player-propositions-with-outlier-s-prop-finder) · [Warehouse odds contract](../../../README.md#pregame-queries) |

### What the existing warehouse can support

Compound box-score predicates, player rest splits, lineup subunits, schedule density and a timeline of the odds observations already captured are the clearest places to extend the existing workflows. More period statistics, schedule-travel estimates and outcome cohorts still need coverage and validation by season. Live event detail, optical models, playable film, comprehensive cap accounting, new leagues and player-prop quotes depend on inputs Atlas does not currently ingest or fully cover. Public documentation establishes that the comparison products offer these workflows. It does not establish access to their underlying video, data or models.

### Evidence and access

All eight research workers returned their findings. The comparison uses publisher guides, representative public outputs and exact current Atlas code paths. The workers used TinyFish for public discovery and retrieval, direct repository reads for Atlas and public project source where available. The built-in web search recovered official Stathead support articles and RealGM pages after TinyFish blocked or failed to load them. The Stathead Event Finder form and hosted NBA Game Density demo could not be verified directly. The comparison cites the Game Density source and omits claims about current Event Finder filter details. Subscription workflows were checked against first-party documentation. This follow-up used static inspection for Atlas and did not rerun the earlier release verification.

## Stathead follow-up

REA opened the public Stathead Basketball landing page in an isolated browser. The captured page identifies Game, Season and Career, Streak, Span, Versus, Shot, Quarter, and college Game and Season finders. A separate capture of the sample-search route reached a security verification page. The detailed examples below come from Sports Reference’s public help articles and readable example results. REA evidence for the public product index is `ev_35a787fc50479c0af9d3762a3f8679668cd249caa8cba1ccdd270ef3707860f2`. The sample-route observation is `ev_40f17bc656b884306e895a0675385baff8e9fd21920d6fa056e50610721c08f9`. [Stathead Basketball](https://www.sports-reference.com/stathead/sport/basketball) · [Public sample searches](https://faq.sports-reference.com/portal/en/kb/articles/sample-searches-basketball) · [Public tips](https://info.sports-reference.com/migration/knowledge/basketball-tips-and-tricks)

| Workflow | Atlas implementation and coverage |
| --- | --- |
| Game numbers, rounds and series games | Game Finder supports observed career and season game numbers, published playoff context, recorded neutral sites and overtime. Ordinal ranges also work in season and career reports. Atlas numbers games before applying date, opponent or stat filters. A filter on scoring margin through a quarter can be combined with the final game result to find comebacks and blown leads. The current schedule contributes 170 team-game seed observations for 2025–26 playoffs. Historical seed filters require a recorded seed. [Public comeback example](https://www.sports-reference.com/stathead/tiny/zGq8w) · [Game context query](../../../apps/basketball-atlas/src-tauri/src/finder/game_context.rs) |
| Player profile and game context | Player search can use the same recorded pick’s year, round, overall pick, school and drafting team. Age and birthday depend on recorded birth dates. Listed height and position use the player’s published biography. Starter and reserve questions depend on verified lineup coverage. [Player context query](../../../apps/basketball-atlas/src-tauri/src/finder/player_context.rs) |
| Streaks, spans and season rankings | Side and opponent define the sequence. Losses and other failed per-game criteria break a streak for wins. Spans and season totals accept several aggregate thresholds. A span can count games meeting several per-game thresholds, and game counts support player-season, team-season, league-season and team-game reporting, including distinct qualifying players. Team-season filters use recorded playoff appearances or a verified final and champion. Missing the playoffs requires eight verified first-round series and a verified champion in a covered NBA season. [Finder query](../../../apps/basketball-atlas/src-tauri/src/finder.rs) |
| Combined game stats and rate leaderboards | Season and career reports can apply several per-game filters before aggregation and several separate thresholds afterward. The statistical catalog adds plus/minus, double-doubles, triple-doubles, shooting makes and attempts, and split rebounds. Shooting percentages are weighted by attempts, and player rates use recorded minutes for the selected games. **Advanced seasons** ranks published NBA regular-season Win Shares, BPM, VORP, PER, and rates per 75 or 100 team possessions. Combined seasons use selected additive stats. [Public Season Finder form](https://www.sports-reference.com/stathead/tiny/dFlww) · [Public advanced stats example](https://www.sports-reference.com/stathead/tiny/HDwSb) · [Finder query](../../../apps/basketball-atlas/src-tauri/src/finder.rs) · [Published season query](../../../apps/basketball-atlas/src-tauri/src/finder/published.rs) |
| Quarter Finder | Player points, rebounds, assists and shooting counts use reconciled event and box evidence. Team scoring margin requires a verified score for both sides. The count report exposes verified and candidate periods. For example, Luka Dončić’s four periods from January 26, 2024 reconcile to 73 points, 10 rebounds, 7 assists, 25 made field goals and 16 free-throw attempts. Klay Thompson’s 37-point quarter has points and three-pointer evidence, with incomplete recorded assist attribution. [Public Quarter example](https://stathead.com/tiny/5A37h) · [Quarter query](../../../apps/basketball-atlas/src-tauri/src/finder/period_stats.rs) |
| Shot and Event finders | Shooting extends its single-source observations to situational filters and player rankings. Event Finder uses canonical plays and recorded player credits. The follow-up below verifies the current form and maps its full filter list to Atlas. [Public Shot example](https://sports-reference.com/stathead/tiny/DVo8W) · [Event Finder filter audit](#event-finder-filter-audit) |
| Versus, export and sharing | Atlas supports player, team and player-versus-team comparisons, head-to-head histories, exports of selected and filtered rows, and portable view links. Markdown is now available alongside CSV, Excel and HTML. Hosted short links and live embeds require a publishing destination. [Atlas comparisons](../../../apps/basketball-atlas/src/postseason.tsx) · [Research export](../../../apps/basketball-atlas/src/research-output.tsx) · [Sports Reference sharing](https://www.sports-reference.com/sharing.html) |
| WNBA and NCAA | Player and team Game, Season and Career Finders use a separate local archive with 7,020 WNBA games from 1997–2026, 143,133 men’s Division I games from 2001–02, and 139,288 women’s Division I games from 2000–01. College coverage extends into the in-progress 2026–27 season and includes games against schools outside Division I. The archive gives both seeds for all 1,570 recorded men’s and 1,435 recorded women’s NCAA tournament games. The view includes conference, tournament outcome, round, region, seeds, AP rank, venue and overtime where available. [Atlas importer](../../../apps/basketball-atlas/scripts/import-competitions.py) · [Public Stathead coverage](https://www.sports-reference.com/stathead/basketball/) |

SportsDataverse declares CC BY 4.0 for its released data. The local importer records each public release URL and keeps those data in their own file. For college scores, it prefers uniquely matched final ESPN fixtures using a published contest crosswalk or exact date, both teams and both scores. This corrected two reversed UConn outcomes in the NCAA play-by-play schedule, restoring the official 2023–24 men’s record of 37–3 and 3,256 points. When the derived team box points disagree with the selected score, the remaining counting stats are withheld. [SportsDataverse data license](https://github.com/sportsdataverse/sportsdataverse-data/blob/main/CLAUDE.md) · [Men’s schedules](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/espn_mens_college_basketball_schedules) · [Women’s schedules](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/espn_womens_college_basketball_schedules) · [Official UConn cumulative statistics](https://uconnhuskies.com/sports/mens-basketball/stats/2023-24)

The WNBA finder also searches player and team streaks and spans with recorded plus/minus, and compares two to six subjects or exactly two opponents head to head. Atlas reproduced A’ja Wilson’s regular-season five-game streak at +20 or better, Elena Delle Donne’s +176 across ten games, and Toronto’s four-game span with 401 opponent points. The 2024 Clark–Ionescu comparison returned four opposed appearances each. All three competition finders can count qualifying player or team games per season and count qualifying players in a team game. [WNBA Streak example](https://www.sports-reference.com/stathead/tiny/1tSSQ) · [WNBA Span example](https://www.sports-reference.com/stathead/tiny/3mKU2) · [WNBA plus/minus examples](https://www.sports-reference.com/blog/2023/06/plus-minus-added-to-stathead-basketball-player-game-streak-and-span-finders/) · [WNBA Versus announcement](https://www.sports-reference.com/blog/2021/08/wnba-player-game-finder-and-player-comparison-finder-added-to-basketball-stathead/)

College career reports combine verified player identities across seasons and transfers. Qualifying reports rank seasons per player, players per league or school season, and career players per school. Game counts distinguish player appearances from distinct team games. Browser checks found Clark’s 3,951 college points, Dickinson’s 161 games across Michigan and Kansas, and the two Oakland qualifiers in a single 2024 NCAA tournament game. [Stathead college season examples](https://stathead.com/stathead/basketball-sample-searches.html#all_college-season-finder) · [Stathead college game examples](https://stathead.com/stathead/basketball-sample-searches.html#all_college-game-finder)

The importer reads dated AP polls from both NCAA record books. The local archive reports at least one known team rank for 110,505 men’s and 107,765 women’s games. A team is marked unranked only when the poll roster can be fully linked. Poll release days without a known publication time leave the game-time ranks unknown. Atlas reproduced unranked Oakland’s 2024 upset of AP No. 12 Kentucky, with NCAA seeds 14 and 3. [College AP-rank example](https://stathead.com/tiny/MVeYO) · [Men’s brackets](https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/m_final4/Brackets.pdf) · [Women’s tournament field](https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/w_final_four_records_book/Brackets.pdf) · [Men’s record book](https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/m_basketball_RB/D1.pdf) · [Women’s record book](https://s3.amazonaws.com/fs.ncaa.org/Docs/stats/w_basketball_RB/D1.pdf)

The November 29 build passed 42 Rust tests and Chromium checks using the warehouse and installed competition archive. Checks verified the new report entry points, pagination and exports, the distinction between Dončić’s combined season and team stints, and Jokić’s 28.35 points per 75 team possessions from his published 37.8 per 100. The build’s local code signature verified. [NBA finder checks](../../../apps/basketball-atlas/scripts/verify-stathead.mjs) · [Competition checks](../../../apps/basketball-atlas/scripts/verify-competitions.mjs)

All publicly documented finder families were checked. Coverage gaps include earlier and incomplete college boxes, conference tournament seeds, advanced statistics outside the warehouse’s published NBA regular seasons, historical NBA playoff seeds, and play-by-play stats that cannot be reconciled in Atlas. Atlas has portable links and local exports. Hosted short links and live embeds require a publishing destination. [Stathead college season coverage](https://www.sports-reference.com/cbb/players/school-seasons-coverage-summary.html) · [Stathead college game coverage](https://www.sports-reference.com/cbb/players/school-games-coverage-summary.html)

## Event Finder filter audit

REA reached the Event Finder controls on the public Philadelphia four-point-play example. The canonical route returned HTTP 403 in a separate direct request. TinyFish returned the public example’s form HTML, and the Wembanyama blocks example independently showed the same controls. REA evidence `ev_a3c6d9fd14bf2418e48a63d19af840f424bf77bc2fa66bcf2b3b5f2a04bf3511`. [Philadelphia example](https://stathead.com/tiny/ZxQLL) · [Wembanyama example](https://stathead.com/tiny/vslK5)

| Verified filter | Atlas behavior |
| --- | --- |
| Season range, player, team, opponent, quarters 1–4 and overtime | Available in the existing form. |
| Regular season, playoffs, or either | Added a combined regular-season and playoffs option. The existing all-stages option also covers recorded special events. |
| Time remaining | Added bands above six minutes, from 3:00 through 6:00 inclusive, and below three minutes. Atlas can intersect a band with exact clock bounds. |
| Score and absolute margin after the play | Added ahead, behind, and tied, plus margins of 0–5, 6–10, and over 10 points. Score context uses the credited team. Missing paired scores remain unknown until a reliable update. |
| Field goals, 9 choices | Search makes, misses or all attempts, across all shots or for two- or three-point attempts only. |
| And-one plays, 6 choices | Search opportunities and conversions for all and-ones, three-point plays, or four-point plays. Opportunities link to the made basket. Conversions link to the bonus free throw. |
| Free throws, 3 choices | Search makes, misses or all attempts. |
| Rebounds, 3 choices | Search offensive, defensive or total rebounds. |
| Other statistical events, 4 choices | Search assists, steals, blocks and turnovers. Player filters use the credited assist, steal or block player. |
| Turnover subtypes, 6 choices | Search offensive fouls, bad passes, lost balls, traveling, palming and double dribbles. |

Atlas uses recorded secondary actor IDs when they can be linked to the canonical play and box score. It uses the event type or a qualifying preceding miss to determine rebound direction. Bonus attempts require evidence tying the same player’s single free throw to the made field goal. An out-of-order shot requires a same-clock shooting foul and consistent score updates. The raw evidence available varies by game and provider. [Atlas filters](../../../apps/basketball-atlas/src/event-finder.tsx) · [Event classifications](../../../apps/basketball-atlas/src-tauri/src/event_finder/event_type.rs) · [Score reconstruction](../../../apps/basketball-atlas/src-tauri/src/event_finder/score.rs)

The warehouse checks execute all 31 event types and reproduce the three Philadelphia four-point opportunities in Stathead’s example. The browser test applies the clock, score and margin filters, opens the ranked player’s underlying plays, and drills into the exact event in Game Lab. [Replay checks](../../../apps/basketball-atlas/scripts/verify-event-finder.mjs) · [Stathead four-point-play example](https://stathead.com/tiny/ZxQLL)

### Clock boundaries

Both exact clocks belong to the middle band. This result comes from reconciling Stathead’s indexed public breakdowns with every recorded regular-season made field goal for each player. The total and quarter counts matched in all three searches. Direct filtered requests returned HTTP 403, so the evidence establishes membership from the published breakdowns.

| Player | Warehouse count by clock, in order | Stathead counts below 3:00, middle, above 6:00 |
| --- | --- | --- |
| Evan Eschmeyer | 44 below 3:00, 1 at 3:00, 30 strictly between, 0 at 6:00, 83 above 6:00 | 44, 31, 83 |
| Marko Gudurić | 34 below 3:00, 0 at 3:00, 14 strictly between, 1 at 6:00, 13 above 6:00 | 34, 15, 13 |
| Keyon Dooling | 542 below 3:00, 4 at 3:00, 375 strictly between, 1 at 6:00, 888 above 6:00 | 542, 380, 888 |

The regression test checks each exact play against all three Atlas bands. [Eschmeyer results](https://www.sports-reference.com/stathead/basketball/event_finder.cgi?player_id=eschmev01) · [Gudurić results](https://www.sports-reference.com/stathead/basketball/event_finder.cgi?player_id=gudurma01) · [Dooling results](https://www.sports-reference.com/stathead/basketball/event_finder.cgi?player_id=doolike01)
