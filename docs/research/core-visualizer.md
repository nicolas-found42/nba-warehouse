# An app for the NBA warehouse

Research snapshot dated November 25, 2026. Repository revision `adab899`, DuckDB 2.0.0. The latest completed NBA games in the file were played on November 24.

**Build Basketball Atlas, a local browser app with a season and game explorer, player and franchise timelines, and an analysis workbench.** Give the Game Lab the strongest visual treatment, with one game route that opens from a season, a calendar date, a player log, or search. Build the data catalog into that experience so a user can inspect the records behind a chart and reach details with no natural chart of their own.

## App concepts

| Concept | What a user would do | Role in the app |
| --- | --- | --- |
| **Basketball Atlas** | Start in any league or season, see the standings and calendar, then open a game, team, venue, or person. Follow a player across league boundaries and back to individual games. | Primary navigation. It gives the oldest BAA and ABA records the same addressability as a current NBA matchup. |
| **Game Lab** | Select a stretch of a game and see the score, plays, court and player intervals for that selection. Step through linked events with the keyboard, or switch to period bars and box scores for a game with sparse records. | The signature interaction inside the Atlas, with one game header and repeatable controls across eras. |
| **Front Office Timeline** | Follow a player from draft and combine through observed playing history, reported moves, salary, All-Star selection, and awards. Click a trade to see the parties and both clubs' source records. Follow a franchise across changes in name, city and league. | The organizing view for career and franchise facts. Role-based transactions and dated labels carry detail that disappears in a season-only stats table. |
| **Research Workbench** | Compare two defined cohorts, click a data point to inspect the rows behind it, or rewind a scheduled game to a specified cutoff. Use a catalog for source rows and less common details. | Covers analytical and pregame questions, including season-level tracking, estimated ratings, and offense–defense comparisons. |

Use a universal search with a league and season rail, plus clear entry points for today's schedule, all seasons, and saved local selections. On a season page, standings and the result calendar are the anchors. On a game page, keep the result and coverage in view while the user navigates between recap, play detail, lineups, pregame, and source records. On a person page, use a common season axis for teams, games, transactions, reported salary and awards, with separate tracks for each type of evidence.

**Game Lab.** Start with the final score, then a score-margin strip when reported scores support it. Selection on the strip filters the event list and court by period, team, player and time. Let users pin two stretches for a same-scale shot comparison with each selection's counts. A direct shot-to-play jump requires an accepted event link. On playoff fixture `0042500221`, both views can share a filter while individual marks open their own observations. On `0022600294`, all 448 event rows lack at least one running score, so use period endpoints and an event list. On `0032500011`, show the 32–32 regulation boundary, then step through 13 overtime events in sequence, all with displayed clock zero, to 37–35. Fu and Stasko tested a related linked-view prototype with five sportswriters. Participants found the views helpful for retrieving details, and each missed at least one interaction. Give the selection an explicit label, provide clear reset and keyboard controls, and keep a usable event table on narrow screens. [Fu and Stasko, CHI 2022, sections 4.1, 5.2 and 6.1](https://faculty.cc.gatech.edu/~john.stasko/papers/chi22-hoops.pdf) · [NBA 2026 All-Star Game rules](https://cdn.nba.com/manage/2026/02/2026-NBA-All-Star-Game-Rules.pdf)

**Career and franchise paths.** Open Erving's ABA seasons through his box appearances, then follow Philadelphia through the same player ID. On a separate path, trace Shai Gilgeous-Alexander from combine to Charlotte's draft pick, his first games for the Clippers, and his move to Oklahoma City. The grouped 2019 movement lists him as a party while its header names Paul George. Give team-name changes their own franchise timeline entry. Show transfers with parties, roles, and a source record underneath. Two admitted rows describe the July 31, 1973 Erving transaction from reciprocal perspectives, and the Nets timeline dates it to August 1. A confirmed grouping can display one transfer while preserving each source date and row. The NBA's season archive, the Nets timeline, and the league trade tracker demonstrate linked season stories and team-by-team transaction details. [NBA season archive](https://www.nba.com/news/history-season-recaps-index) · [Nets history timeline](https://www.nba.com/nets/news/feature/2019/09/10/nets-history-timeline-from-1967-to-today) · [NBA trade tracker](https://www.nba.com/news/2025-26-nba-trade-tracker)

**Comparison and replay.** Use a cohort scatter plot and accompanying result table for one season and measure family at a time. Results should show season type, covered games or opportunities when the provider reports them, and which denominator is selected. For 2025–26 regular-season passing rows with at least 25 games and 500 passes, the potential-assist rate is 16.71% when weighted by passes and 15.72% when averaging player rows equally. Show both methods where they answer different questions. In the directional matchup table, 16 pairs recorded at least 30 FGA. Display FGA beside percentages and leave any recomputed percentage undefined at zero attempts. Give pregame replay its own cutoff control to compare published schedule, available roster and team injury report at two times. Keep the comparison to eventual participation in the recap. [NBA Stats glossary](https://www.nba.com/stats/help/glossary) · [Vega-Lite linked selection example](https://vega.github.io/vega-lite/examples/interactive_crossfilter.html) · [Time of record and time of event](https://martinfowler.com/articles/bitemporal-history.html)

## What the warehouse supports

The live `core` catalog contains **50 tables, 16 views, and 7 macros**. The views and tables expose **729 column definitions**, including nested tracking payloads. Counts below come from the local database with a read-only connection. Views can overlap their inputs, so their counts describe individual interfaces.

| Data | Observed in the snapshot | Implication for an app |
| --- | --- | --- |
| Completed games | 79,678, comprising 945 BAA, 74,584 NBA and 4,149 ABA | One game index across leagues. Use the competition and historically appropriate team labels on every result. |
| NBA/BAA periods and boxes | Period scores in 75,347 of 75,529 games. Team boxes in all 75,529. Player boxes for both sides in 75,521, one side in 3, and neither in 5. | Every game can open with a final. Periods and boxes each have their own observed availability. |
| ABA boxes | All 4,149 games have team and player box rows. In 16 of 8,298 team-box rows, points disagree with the corresponding canonical final. | Use the result for the scoreboard. Keep box fields and discrepancies visible in the game record. |
| Plays and shots | 19,229,274 play events across 40,191 games. Of 6,756,906 attempt observations, 5,917,811 have reported normalized geometry. | Synchronize the event list and court where the link is accepted. Serve unlocated attempts in the list and distinguish observation sources. |
| Pregame evidence | 76,534 fixture rows including 1,005 without a `dim_game` match, and 3,083,198 injury-report snapshot rows. | Keep fixtures awaiting a final separate from completed games. A report timeline can include team notices and names without a resolved person. |
| Advanced data | 139,098 tracking and hustle records in season aggregates. Estimated ratings go back to 1996–97. The 147,303 directional matchup rows all use provider season ID `22025`, for 2025–26. | Use metric-specific season panels and make the selected cohort explicit. Attach matchup summaries to the season comparison. |
| Player and franchise history | 12,314 people, 145 team IDs, 33,309 transactions, and 18,771 salary rows ending in 1985–2027. | Search by label and navigate by canonical ID. Use transaction roles, team versions, and salary source and season when presenting a career. |

The title, code and schema contracts are tracked in `README.md`, `warehouse/` and `docs/research/`. The warehouse, rendered status page and history JSON under `data/status/`, and the `reference/nbadb-main` checkout are local-only. The status page already gives the user a maintenance view. The reference checkout has a schema and lineage catalog, bounded catalog-query routes, and individual analysis notebooks. The new interface can draw on those patterns and work against this warehouse's own contracts. [Warehouse layout](../../README.md#layout-of-the-database) · [Status generation](../../warehouse/status_page.py#L175) · [Historical research](nba-warehouse-cleanup.md)

### How the records connect

| Starting point | Join path and grain |
| --- | --- |
| Game | Keep `game_id` as the fixture key. Join NBA/BAA side labels on `(game_id, side)`, team boxes on `(game_id, team_id)`, player boxes on `(game_id, person_id)` with the team side in context, and period scores on `(game_id, team_id, period_number)`. Select the ABA native box relations for an ABA fixture and retain their native participation and box source fields. |
| Play and shot | PBP is keyed by `(game_id, action_number)`. Shot charts have binary `shot_key`; accepted links connect a chart row to a game/action pair. Match same-clock actions by key. Attempt source must stay in scope when aggregating. |
| Person and franchise | Start with stable IDs. Resolve historical NBA labels on starting-year team versions and historical provider aliases on `(source_system, source_key, league, season_end_year)`. Keep player-team-season membership, player/spell intervals, and transaction/position parties as separate one-to-many records. `dim_arena` can have its own index because game rows carry venue text and lack a stable arena foreign key. |
| Season and metric | Use season plus team for standings. Retain the snapshot date for current standings. Tracking observations add kind, season type, entity, and measure, with nullable person ID for team observations. Estimated season rows use person and team. Matchups use provider season, offensive person, defensive person, and matchup type. Use explicit year conversions for external ending-year labels. |
| Availability | Seed the selected fixture through `pregame_fixture_at(game_id, known_at)`. Call `roster_at` and `injury_report_at` with the same timezone-bearing cutoff. Keep report rows by source/document evidence and team, with player identity optional. Join postgame comparison separately for recap. |

[Warehouse schema](../../warehouse/schema.sql) · [Team-side labels](../../warehouse/build.sql#L152) · [Cross-league projections](../../warehouse/promote_new_sources.py#L619) · [Advanced grain](../../warehouse/promote_domains.py#L419) · [Pregame sources](../../warehouse/pregame_sources.sql#L20)

## Findings that change the design

- **An attempt row is a source observation.** On game `0022600294`, team boxes report 179 FGA. The view returns 179 NBA chart rows and 179 ESPN rows, for 358 combined. The sources overlap in 257 games, and neither source individually matches the team FGA totals throughout that cohort. For game summaries use team box totals, or an explicitly reconciled attempt cohort. The court can show source-specific observations with a label. For linking shots to plays, use `shot_event_link`. The `shot_event_status` diagnostic disagrees with 301 accepted archive links in this snapshot. [Attempt view construction](../../warehouse/promote_new_sources.py#L607) · [Attempt admission](../../warehouse/pbp_attempts.sql)
- **Game clocks and evidence vary by era and tournament.** The first BAA game (`0024600001`, November 1, 1946) has a 68–66 final. A modern playoff game (`0042500221`) has 571 plays, 170 attempt observations, 167 with reported coordinates, 69 rotation rows, 10 starters, and four officials. Fixture `0032500011` has a timed 720-second regulation phase and an untimed target-score overtime. Keep regulation, overtime, event order, and null coordinates separate. Show recorded in/out intervals as partial evidence. Across three tested games, median per-player duration discrepancies versus box minutes were 5.53–5.80 minutes. Across the table, 786 intervals have zero duration and `pts`, `pts_diff`, and `usg_pct` are entirely null. [Special-period projections](../../warehouse/recover_event_periods.py#L125) · [Rotation projection](../../warehouse/promote_domains.py#L263)
- **A team ID, a name, and a roster are different facts.** The Nets share an ID across ABA and NBA names. `game_team_labels` lacks a version for 2,136 NBA/BAA game sides, and franchise summary rows overlap. Use effective-dated labels and show when the directory name is a fallback. Julius Erving has 457 ABA box rows and no published ABA roster spell. Across ABA, 941 of 980 distinct played person–team pairs lack a spell. Show dated playing observations alongside published roster spells and label their basis. [Game labels](../../warehouse/build.sql#L152) · [Roster spell construction](../../warehouse/promote_new_sources.py#L552)
- **Long-tail records need first-class empty and unresolved states.** There are 664 exact display-name collision groups. Award ballots have no populated league field and 24 have no canonical person link. Historical draft rows include zero or null overall pick values. Transactions include events with no typed party and parties with a source label but no link. Provide identity and source details on the relevant page, render missing draft rank as unranked, and retain unknown ballot league. Show salary by reported team and season, with its source. [Identity crosswalk](../../warehouse/promote_new_sources.py#L42) · [Draft, votes and awards](../../warehouse/promote_domains.py#L119) · [Transaction roles](../../warehouse/promote_new_sources.py#L174) · [Salary publication](../../warehouse/promote_new_sources.py#L314)
- **As-of and postgame have different clocks.** Game `0022600267` returns a published 21:30 ET tip at the 16:00 ET cutoff on November 18. The injury macro applies the completed fixture's earlier 20:00 ET cutoff as an eligibility cap. Show schedule time, report time, and roster availability. Explain the eligibility policy in pregame and show its actual-time value only in retrospective provenance. Fixture `0022600056` illustrates both a schedule-only game and an injury report with roster context. Suppress later score, inactive comparison, and actual participation in the replay payload. Label a fixture with no timestamped schedule publication as a fallback. [Schedule and roster macros](../../warehouse/pregame_sources.sql#L20) · [Injury cutoff and final comparison](../../warehouse/injury_reports.sql#L209)
- **Observed facts and the coverage ledger have different refresh cadences.** The ledger covers eight NBA/BAA game domains and omitted three new November 24 finals during this read. Its open-gap view was empty while the underlying ledger still had unavailable and untracked games. Compute visibility for the current game from the queried fact, attach the applicable coverage reason when one exists, and display separate completed-results, pregame, and coverage timestamps. [Coverage contract](../../warehouse/coverage.py#L23) · [Gap views](../../warehouse/coverage.py#L86) · [Daily refresh](../../warehouse/daily_refresh.py#L187)
- **Score traces need observed scores or verified boundaries.** All 260 current-season games with play data lack a row with both reported running scores in `core`. The release query conditionally publishes reported scores according to their source and retains other score values separately in audit lineage. Use verified period endpoints and event order in the initial app. Deriving a new current-season score trace would require separate validation and labeling. [Current play and score projection](../../warehouse/current_season_publish.sql#L49)

## Serving the warehouse locally

Use a local browser frontend and a thin Python API backed by native DuckDB 2.0.0. Let DuckDB join and aggregate on the computer that owns the file. Return a game bundle, a filtered cohort, a chart aggregate, or one page of records. Keep the table catalog and SQL recipes structured by dimension, measure, and row grain. Use explicit filters, record drill-through and linked chart selections for common questions. Keep query state in the URL so navigation or a bookmark restores a useful view with the local dataset. [Warehouse runtime](../../README.md#building-it) · [Vega-Lite linked selection example](https://vega.github.io/vega-lite/examples/interactive_crossfilter.html)

For development, test short-lived read-only queries against the live path. For an interactive release, benchmark a separate read-only generation of the warehouse on the same volume. Publish the generation only from a coordinated, checkpointed source and retain the previous generation while active requests finish. In disposable two-process tests, a long-lived reader blocked an in-place writer, a database-file-only clone missed a committed row that was still in the WAL, and the original process continued to see the old generation after atomic replacement until it closed all the handles. The warehouse uses both in-place and atomic-replacement updates. An app should attach to its own generation, display its release time, and invalidate cached results when the generation changes. Measure copy-on-write storage growth when retaining generations. [DuckDB 2.0 concurrency](https://duckdb.org/docs/2.0/connect/concurrency) · [Apple APFS clone behavior](https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/APFS_Guide/ToolsandAPIs/ToolsandAPIs.html) · [Warehouse connection and writer lock](../../warehouse/build_warehouse.py#L51) · [Daily merge](../../warehouse/daily_refresh.py#L165) · [In-place gap promotion](../../warehouse/chase_gaps.py#L134)

Start with the full-file snapshot if it can be refreshed within the local storage and latency budget. A smaller app-specific projection is a later option. Six `core` views and all three table macros have direct `raw` or `audit` dependencies. For example, a copy that materializes `pregame_fixture` but drops versioned schedule and roster sources can answer today's fixture lookup and fail the historical cutoff. Verify projection equivalence for selected dates, fallback modes, team notices and source rows before using a narrower file. Keep other schemas out of user-facing table browsing. Keep warehouse data and query results on the user's machine under the repository's data-use boundary. [Local data use and terms](../../README.md#sources-and-terms) · [Pregame sources](../../warehouse/pregame_sources.sql#L1) · [Injury view and macro dependencies](../../warehouse/injury_reports.sql#L192)

A browser-only DuckDB-Wasm build is worth considering for a small local projection or demo. Its documented memory and threading limits, along with the need to coordinate a fresh copy with the writer, favor the native service for this 42.4 GiB warehouse. [DuckDB-Wasm limits](https://duckdb.org/docs/2.0/clients/wasm/troubleshoot)

One local read after connection open took roughly 0.1 seconds for the six filtered game slices of `0042500221`. Exact counts over the injury snapshot and latest-pregame view each took roughly six seconds in the catalog pass. Another worker measured roughly 1.8 seconds for a fresh connection and query in a different harness. These measurements describe local SQL probes. Before choosing a serving mode, measure cold and warm game-page and league-wide queries, a cutoff query, concurrent chart/filter requests, and a writer-to-reader generation rollover. [Warehouse catalog reproduction](#reproducing-the-inventory)

## What counts as using all of `core`

Assign every table and view a meaningful feature and a path to its rows. The record drawer should show all fields, including source labels, unresolved IDs, structured tracking payloads, and null values. Some objects supply game labels, identity, or evidence for a visualization. Include the additional fields of those inputs in record inspection. All three table macros should power the cutoff interface, with the four scalar helpers exercised through report resolution and covered by fixture tests.

Maintain a registry of each object, row grain, stable ordering, relation to a feature, query or macro recipe, and coverage semantics. Compare registry names against `information_schema.tables` and `duckdb_functions()`, and field definitions against `information_schema.columns`. Verify that a record can be inspected from its domain page or the catalog, and that a filtered visualization can lead back to its supporting records. Use a known logical key for cursor pagination when available. For sources without stable keys, use deterministic snapshot-local row IDs or preserve multiplicities when grouping identical records, and pin the cursor to the generation. Carry game IDs and precision-sensitive integers as strings, make BLOB identifiers safely inspectable, preserve timestamp offsets, and expand JSON values in record detail. Use server-side paging for large relations.

An initial release can use a few representative routes to prove the interaction. The full-coverage release passes only after all 66 relations and all seven routines are accounted for and the key cases below pass end to end.

| Acceptance fixture | What to assert |
| --- | --- |
| First BAA game `0024600001` and ABA game `0826700001` | Canonical finals and era labels are correct. Absent features and null box fields stay missing. |
| 2026 playoff game `0042500221` | Time and team filters synchronize the charts, with keyboard access to the event list. Attempt detail never invents an event link. Unplaced attempts and incomplete rotation spans remain visible. |
| Overlap fixture `0022600294` and target-score fixture `0032500011` | Chart plus ESPN observations do not double count FGA. Untimed overtime preserves event mode and the regulation boundary. |
| Erving `76681` and Nets `1610612751` | ABA and NBA appearances link to the appropriate labels and career sections. Missing spells, source summaries and distinct names stay identifiable. |
| Shai Gilgeous-Alexander `1628983` | Combine, draft, salary, moves, All-Star and tracking are reachable from a single career page with their source and time scope. |
| Replay fixtures `0022600267` and `0022600056` | A changed schedule, known-at boundary, later tip eligibility cap, and unresolved roster identity remain distinguishable. Postgame outcomes are isolated from replay. |
| Snapshot swap and catalog verification | Active requests finish with a consistent generation. The next generation has separate cache state. Every registered object and all published field definitions are reachable or exercised through their designated feature. |

## Build order

1. **Prove three game paths and the reader.** Build a single game detail route for a rich playoff game, the first BAA game, and an ABA fixture. Put the result, period evidence, sources, and unavailable states under the same navigation. Time game bundles and test a reader generation switch with the warehouse writer active. A source choice and a team/period selection should survive a deep link.
2. **Add the Atlas and career navigation.** Build the calendar, season standings and all-league search. Connect game, person and franchise routes. Add the multi-track career timeline, draft/awards detail and transaction parties. Validate the Erving and Gilgeous-Alexander paths, along with same-name search and historically effective team names.
3. **Finish advanced measures, cutoff replay, and the catalog.** Add the season workbench, pregame filter and data coverage detail. Pass cutoff, rollover, complete-object and complete-field checks before calling the app full-coverage.

Browser usability, full-size snapshot allocation, refresh overhead and end-to-end query latency remain to be measured in the first build.

## `core` coverage map

The proposed destinations below account for every live `core` object. Table and view rows are exact counts for the research snapshot. Macros return values for supplied inputs.

### Games, seasons and leagues

| Core object | Type | Rows | Intended use |
| --- | --- | ---: | --- |
| `dim_season` | Table | 81 | Season navigator and labels for historical seasons and current standings |
| `dim_game` | Table | 75,529 | NBA/BAA game detail with competition, stage, sides, status, attendance and venue |
| `fact_game` | View | 75,529 | Completed NBA/BAA search result card and score header |
| `fact_game_result` | Table | 75,529 | NBA/BAA canonical final, winner and reported overtime |
| `bridge_game_team` | Table | 151,058 | Game side and team scope for period and box queries |
| `game_team_labels` | View | 151,058 | Historical side labels and visible fallback status |
| `fact_regular_standings` | Table | 1,753 | NBA/BAA standings, including snapshot kind and date |
| `game_all_leagues` | View | 79,678 | Shared BAA/NBA/ABA search and calendar |
| `game_result_all_leagues` | View | 79,678 | Canonical result on cross-league game cards |
| `regular_standings_all_leagues` | View | 1,847 | Cross-league standings selector |
| `fact_game_period_score` | Table | 612,552 | Team period cells with a cumulative score option |
| `game_overtime` | View | 75,529 | Observed last period and overtime versus reported overtime |
| `fact_team_game_stats` | Table | 151,058 | Team box and verified totals for attempt reconciliation |
| `fact_player_game_stats` | Table | 1,710,676 | Player game logs, box values and participation |
| `dim_arena` | Table | 110 | Venue reference search and city/country facet with uncertain link kept separate |
| `dim_event_edition` | Table | 2 | Event format and edition landing page with evidence link |
| `bridge_event_fixture` | Table | 10 | Edition schedule grouped by component and stage |
| `event_period_format` | View | 7 | Special regulation and overtime rules on score displays and scrubbing |
| `event_period_score` | View | 16 | Observed period score with regulation or overtime mode |
| `aba_game` | Table | 4,149 | ABA era game details and schedule |
| `aba_game_result` | Table | 4,149 | ABA canonical final and winner |
| `aba_game_key` | Table | 4,149 | ABA source game identity in evidence drawer |
| `aba_regular_standings` | Table | 94 | ABA season standings |
| `aba_team_game_stats` | Table | 8,298 | ABA team box and source-specific field completeness |
| `aba_player_game_stats` | Table | 77,052 | ABA player box, career game log and observed team participation |

### Play, shots and courtside context

| Core object | Type | Rows | Intended use |
| --- | --- | ---: | --- |
| `fact_play_event` | Table | 19,229,274 | Event list, observed score trace and actor links |
| `fact_shot` | Table | 6,690,788 | Shot-chart layer with geometry state and source zone labels |
| `fact_pbp_field_goal_attempt` | Table | 20,128 | Verified PBP supplement in attempt source drawer |
| `field_goal_attempt` | View | 6,756,906 | Source-filtered attempt stream with a list for unplaced attempts |
| `bridge_shot_event` | Table | 5,704,630 | Normal event-to-shot source evidence |
| `bridge_shot_event_source_v20` | Table | 301 | Archived link evidence and match path |
| `shot_event_link` | View | 5,704,931 | One accepted linkage surface for cursor and court selection |
| `shot_event_status` | View | 6,690,788 | Link diagnostic visible with an archive-aware caveat |
| `dim_official` | Table | 279 | Officials directory and individual crew assignment history |
| `fact_game_official` | Table | 121,428 | Game crew and its recorded source |
| `fact_starting_lineup` | Table | 403,220 | First five and provenance where observed, with partial states |
| `fact_inactive_player` | Table | 110,183 | Official inactive evidence in postgame context |
| `fact_rotation_stint` | Table | 336,772 | Player in/out lanes where covered, with unavailable metrics retained in records |

### Players, teams and careers

| Core object | Type | Rows | Intended use |
| --- | --- | ---: | --- |
| `dim_person` | Table | 12,314 | Person search, career page and stable link |
| `person_source_id` | Table | 28,374 | Provider ID chips and identity drawer |
| `synthetic_person` | Table | 609 | Warehouse-assigned identity explanation and disambiguation |
| `dim_team` | Table | 145 | Team directory and stable franchise links |
| `dim_team_version` | Table | 113 | Effective-dated names, locations, arena, division and conference |
| `team_source_id` | Table | 1,818 | Source and season identity browser with league scope |
| `synthetic_team` | Table | 22 | Warehouse-assigned team identity and origin |
| `fact_franchise_history` | Table | 72 | Franchise era summaries with overlapping aggregates labelled |
| `bridge_player_team_season` | Table | 27,835 | Season roster and jersey/position context where published |
| `fact_roster_spell` | Table | 16,262 | Career team intervals with explicit date basis |
| `fact_transaction` | Table | 33,309 | Event timeline with reported date, description and source |
| `bridge_transaction_party` | Table | 66,098 | Movement roles and links to teams, people and coach records |
| `fact_coach_season` | Table | 1,973 | Season coaching changes, stint records and team context |
| `fact_draft_pick` | Table | 8,649 | Draft board with unranked historical picks and origin organization |
| `fact_draft_combine` | Table | 1,633 | Combine measurements and test-family record detail |
| `fact_award_vote` | Table | 3,464 | Voting comparison with ballots, placement and unresolved person/league labels |
| `fact_player_honor` | Table | 2,034 | Honors timeline and award source context |
| `fact_all_star_selection` | Table | 1,850 | Selection, squad and replacement history |
| `fact_player_award` | Table | 7,238 | Weekly, monthly and season award records with source period and subtype |
| `fact_player_salary` | Table | 18,771 | Reported nominal salary by season and team with source agreement |

### Availability and schedule

| Core object | Type | Rows | Intended use |
| --- | --- | ---: | --- |
| `nba_schedule_fixture` | View | 5,064 | Schedule capture history with observed timestamp and source |
| `pregame_fixture` | View | 76,534 | Current fixture list including fixtures awaiting the results release |
| `injury_report_snapshot` | View | 3,083,198 | Document and status history with team notices and unresolved names |
| `injury_report_final_pregame` | View | 96,778 | Last eligible injury report beside later participation, on recap only |
| `injury_report_team_name` | View | 173 | Alias provenance in report and identity evidence |
| `pregame_fixture_at` | Table macro | — | Replay of the known schedule with explicit fallback indicators |
| `roster_at` | Table macro | — | Published roster at cutoff, including unresolved identities and availability timestamp |
| `injury_report_at` | Table macro | — | Whole team injury snapshot at cutoff and identity/source detail |
| `injury_name_key` | Scalar macro | — | Roster name normalization used by the injury resolver |
| `injury_printed_name_key` | Scalar macro | — | Printed name normalization used by the injury resolver |
| `injury_team_code` | Scalar macro | — | Provider abbreviation normalization used by fixture matching |
| `injury_team_id` | Scalar macro | — | Fixture-context team resolver used in report evidence |

### Season analysis

| Core object | Type | Rows | Intended use |
| --- | --- | ---: | --- |
| `fact_tracking_season` | Table | 139,098 | Season/team/player metric browser with metric-family and JSON payload |
| `fact_player_season_estimated` | Table | 16,485 | Estimated season rates with their team, season and attribution context |
| `fact_season_matchup` | Table | 147,303 | Directional offense–defense matchup comparison within the observed season |

## Reproducing the inventory

Run the queries below with DuckDB 2.0.0 against `data/nba-warehouse.duckdb`, opened read-only. For row counts, iterate over the relation names returned by the first statement and execute `SELECT count(*) FROM core."<table_name>"` using the quoted catalog identifier. Run within one read transaction to keep a consistent denominator. The view counts intentionally overlap their inputs. [Warehouse runtime](../../README.md#building-it)

```sql
SELECT table_type, table_name
FROM information_schema.tables
WHERE table_schema = 'core'
ORDER BY table_type, table_name;

SELECT count(*) AS published_columns
FROM information_schema.columns
WHERE table_schema = 'core';

SELECT function_type, function_name, parameters
FROM duckdb_functions()
WHERE schema_name = 'core' AND NOT internal
ORDER BY function_type, function_name;

SELECT league, count(*) AS games, min(game_date), max(game_date)
FROM core.game_all_leagues
GROUP BY league
ORDER BY league;

WITH current_plays AS (
  SELECT p.game_id, count(*) AS events,
         count_if(p.reported_home_score IS NOT NULL AND
                  p.reported_away_score IS NOT NULL) AS paired_scores
  FROM core.fact_play_event p
  JOIN core.dim_game g USING (game_id)
  WHERE g.season_year = '2026-27'
  GROUP BY p.game_id
)
SELECT count(*) AS games, sum(events) AS events, sum(paired_scores) AS paired_scores
FROM current_plays;

SELECT attempt_source, geometry_status, count(*) AS observations
FROM core.field_goal_attempt
WHERE game_id = '0022600294'
GROUP BY attempt_source, geometry_status
ORDER BY attempt_source, geometry_status;

SELECT sum(fga) AS box_fga
FROM core.fact_team_game_stats
WHERE game_id = '0022600294';

SELECT count(*) AS played_pairs,
       count(*) FILTER (WHERE spell.person_id IS NULL) AS pairs_without_spell
FROM (
  SELECT DISTINCT person_id, team_id
  FROM core.aba_player_game_stats
  WHERE participation_status = 'played'
) played
LEFT JOIN (
  SELECT DISTINCT person_id, team_id
  FROM core.fact_roster_spell
) spell USING (person_id, team_id);

SELECT game_id
FROM core.dim_game
ANTI JOIN audit.game_coverage USING (game_id)
ORDER BY game_id;

SELECT game_id, tipoff_at::VARCHAR, fixture_source, fixture_observed_at::VARCHAR
FROM core.pregame_fixture_at('0022600267', TIMESTAMPTZ '2026-11-18 16:00:00-05:00');
```

## Research record

The database team returned four of four assignments covering games and events, careers and franchise history, pregame and advanced stats, and release operations. The app research team returned four of four assignments covering Game Lab, the Atlas and career experience, analysis and replay, and serving architecture. Both teams had zero failed or pending assignments. Peer checks included cross-era identity, replay timing and cache isolation. The research used local read-only SQL and disposable files for the concurrency and clone tests.

TinyFish surfaced 214 distinct public candidate URLs across the app workers and independent checks. The cited design precedents use inspected first-party materials. The ACM landing page blocked retrieval, with the same paper available in the authors' copy. A PBP Stats live page returned a proxy error, with documentation available. An older NBA matchup article and an optional Hoop Savant page were unavailable through the fetch route. The live warehouse was outside the public search boundary.
