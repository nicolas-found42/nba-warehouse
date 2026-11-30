import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function verifyCompetitions(page, open, invoke, capture) {
  const find = query => invoke({ action: "feature", area: "competition_finder", query });
  const coverage = await find({ mode: "coverage" });
  assert.ok(coverage.installed, "Run uv run scripts/import-competitions.py to install competition data.");
  for (const [league, first, last] of [["WNBA", 1997, 2026], ["NCAAM", 2002, 2027], ["NCAAW", 2001, 2027]]) {
    const seasons = coverage.seasons.filter(row => row.league === league);
    assert.equal(seasons.at(0).season, first);
    assert.ok(seasons.at(-1).season >= last);
  }

  const clark = { league: "WNBA", mode: "player_games", name: "Caitlin Clark", season_from: 2024, season_to: 2024,
    thresholds: [{ stat: "pts", min: 25 }, { stat: "ast", min: 8 }] };
  const wnba = await find(clark);
  assert.equal(wnba.matching, 8);
  assert.deepEqual(wnba.rows.map(row => row.entity_id), Array(8).fill("1642286"));
  assert.ok(wnba.rows.every(row => row.pts >= 25 && row.ast >= 8));
  assert.deepEqual([wnba.rows[0].game_id, wnba.rows[0].pts, wnba.rows[0].ast], ["1022400224", 35, 8]);
  assert.deepEqual((await find({ ...clark, mode: "player_counts" })).rows.map(row => [row.entity_id, row.games]), [["1642286", 8]]);
  const early = await find({ league: "WNBA", mode: "team_games", season_from: 1997, season_to: 1997, date_from: "1997-06-21", date_to: "1997-06-21" });
  assert.ok(early.rows.some(row => row.team_name === "New York Liberty" && row.pts === 67 && row.opponent_pts === 57));
  const streak = await find({ league: "WNBA", mode: "player_streaks", name: "A'ja Wilson", stage: "Regular season",
    season_from: 2023, season_to: 2023, length: 5, thresholds: [{ stat: "plus_minus", min: 20 }] });
  assert.deepEqual(streak.rows.map(row => [row.first_date, row.last_date, row.games, row.plus_minus]),
    [["2023-07-09", "2023-07-22", 5, 125]]);
  const span = await find({ league: "WNBA", mode: "team_spans", team: "Toronto", stage: "Regular season",
    season_from: 2026, season_to: 2026, date_from: "2026-09-18", date_to: "2026-09-24", length: 4,
    thresholds: [{ stat: "opponent_pts", min: 393 }] });
  assert.deepEqual(span.rows.map(row => [row.display_name, row.games, row.opponent_pts]), [["Toronto Tempo", 4, 401]]);
  const comparison = { league: "WNBA", mode: "player_versus", season_from: 2024, season_to: 2024,
    compare: ["Caitlin Clark", "Sabrina Ionescu"], head_to_head: true };
  assert.deepEqual((await find(comparison)).rows.map(row => [row.display_name, row.games, row.wins, row.losses, row.pts]),
    [["Sabrina Ionescu", 4, 3, 1, 64], ["Caitlin Clark", 4, 1, 3, 53]]);
  const contested = await find({ ...comparison, show_games: true });
  assert.equal(contested.matching, 8);
  assert.equal(new Set(contested.rows.map(row => row.game_id)).size, 4);
  const archive = await find({ league: "WNBA", mode: "player_games", season_from: 2024, season_to: 2024 });
  const next = await find({ league: "WNBA", mode: "player_games", season_from: 2024, season_to: 2024, offset: archive.limit, revision: archive.revision });
  assert.equal(next.matching, archive.matching);
  assert.notEqual(next.rows[0].game_id + next.rows[0].entity_id, archive.rows[0].game_id + archive.rows[0].entity_id);
  await assert.rejects(find({ ...clark, revision: "expired revision" }), /data changed/i);

  const school = { league: "NCAAM", mode: "team_seasons", team: "UConn", season_from: 2024, season_to: 2024 };
  const uconn = await find(school);
  assert.deepEqual(uconn.rows.map(row => [row.games, row.wins, row.losses, row.pts]), [[40, 37, 3, 3256]]);
  const conference = await find({ ...school, mode: "team_games", stage: "Conference tournament", opponent: "St. John" });
  assert.deepEqual(conference.rows.map(row => [row.game_id, row.pts, row.opponent_pts, row.won]), [["5252379", 95, 90, true]]);
  const upset = { league: "NCAAM", mode: "team_games", season_from: 2024, season_to: 2024,
    stage: "NCAA Tournament", round: "1st Round", seed_min: 14, opponent_seed_max: 3, result: "win", venue: "neutral" };
  const ncaa = await find(upset);
  assert.deepEqual(ncaa.rows.map(row => [row.game_id, row.display_name, row.seed, row.opponent_seed, row.pts, row.opponent_pts]),
    [["5254087", "Oakland", 14, 3, 80, 76]]);
  const qualifier = { ...upset, mode: "team_player_counts", team: "Oakland", opponent: "Kentucky",
    thresholds: [{ stat: "pts", min: 10 }, { stat: "reb", min: 4 }] };
  assert.deepEqual((await find(qualifier)).rows.map(row => [row.game_id, row.display_name, row.games]), [["5254087", "Oakland", 2]]);
  assert.equal((await find({ ...qualifier, minimum_games: 3 })).matching, 0);
  await assert.rejects(find({ ...upset, seed_max: 5 }), /ordered NCAA tournament seeds/);
  const college = await find({ league: "NCAAW", mode: "player_seasons", name: "Caitlin Clark", season_from: 2024, season_to: 2024,
    minimum_games: 20, thresholds: [{ stat: "pts", min: 1000 }, { stat: "ast", min: 300 }] });
  assert.deepEqual(college.rows.map(row => [row.games, row.pts, row.ast]), [[39, 1234, 346]]);
  const final = await find({ league: "NCAAW", mode: "box", game_id: "5254219" });
  assert.deepEqual([final.game.home_name, final.game.away_name, final.game.home_points, final.game.away_points, final.game.tournament_round],
    ["South Carolina", "Iowa", 87, 75, "National Championship"]);
  assert.ok(final.rows.some(row => row.scope === "player" && row.display_name === "Caitlin Clark" && row.pts === 30));
  const incomplete = await find({ league: "NCAAW", mode: "box", game_id: "1343531" });
  assert.ok(incomplete.rows.some(row => row.scope === "team" && row.side === "home" && row.pts === 105 && row.reb === null));
  const firstArchive = await find({ league: "NCAAW", mode: "box", game_id: "espn:223192561" });
  assert.deepEqual([firstArchive.game.game_date, firstArchive.game.home_name, firstArchive.game.away_name,
    firstArchive.game.home_points, firstArchive.game.away_points], ["2002-11-15", "Siena Saints", "Syracuse Orange", 83, 66]);
  assert.ok(firstArchive.rows.every(row => row.scope === "team" && row.reb === null));
  const earlyTitle = await find({ league: "NCAAM", mode: "team_games", team: "Maryland", opponent: "Indiana",
    season_from: 2002, season_to: 2002, round: "National Championship" });
  assert.deepEqual(earlyTitle.rows.map(row => [row.pts, row.opponent_pts, row.seed, row.opponent_seed]), [[64, 52, 1, 5]]);
  const oldSeeds = await find({ league: "NCAAW", mode: "team_games", team: "UConn", opponent: "Southern",
    season_from: 2010, season_to: 2010, round: "Round of 64", seed_max: 1, opponent_seed_min: 16 });
  assert.deepEqual(oldSeeds.rows.map(row => [row.seed, row.opponent_seed]), [[1, 16]]);

  const pollGame = await find({ ...upset, team: "Oakland", ap: "unranked", opponent_ap_min: 12, opponent_ap_max: 12 });
  assert.deepEqual(pollGame.rows.map(row => [row.game_id, row.ap_rank, row.opponent_ap_rank, row.ap_poll_date]),
    [["5254087", 0, 12, "2024-03-18"]]);
  assert.deepEqual([final.game.home_ap_rank, final.game.away_ap_rank, final.game.ap_poll_date], [1, 2, "2024-03-18"]);
  const sameDay = await find({ league: "NCAAM", mode: "box", game_id: "3953848" });
  assert.equal(sameDay.game.game_date, "2023-12-04");
  assert.equal(sameDay.game.ap_poll_date, null);
  assert.equal(sameDay.game.home_ap_rank, null);
  const absent = { league: "NCAAM", mode: "team_seasons", team: "Michigan", season_from: 2024, season_to: 2024, tournament_finish: "missed" };
  assert.deepEqual((await find(absent)).rows.map(row => [row.display_name, row.wins, row.losses]), [["Michigan", 8, 24]]);
  assert.equal((await find({ ...absent, season_from: 2020, season_to: 2020 })).matching, 0);
  assert.deepEqual((await find({ ...school, tournament_finish: "champion" })).rows.map(row => row.wins), [37]);

  const career = await find({ league: "NCAAW", mode: "player_careers", name: "Caitlin Clark" });
  assert.deepEqual(career.rows.map(row => [row.entity_id, row.seasons, row.games, row.pts, row.reb, row.ast]),
    [["4433403", 4, 139, 3951, 990, 1142]]);
  assert.deepEqual(career.coverage.career_linkage, { candidate_boxes: 139, linked_boxes: 139 });
  const transferred = await find({ league: "NCAAM", mode: "player_careers", name: "Hunter Dickinson" });
  assert.deepEqual(transferred.rows.map(row => [row.entity_id, row.schools, row.games, row.pts]),
    [["4432180", "Kansas, Michigan", 161, 2800]]);
  const names = await find({ league: "NCAAM", mode: "player_careers", name: "Jordan Williams", season_from: 2023, season_to: 2026 });
  assert.deepEqual(names.rows.map(row => [row.entity_id, row.games, row.pts]), [["5105561", 49, 78], ["4898112", 10, 2]]);
  const careerCounts = await find({ league: "NCAAW", mode: "player_career_counts", name: "Caitlin Clark",
    thresholds: [{ stat: "pts", min: 30 }] });
  assert.deepEqual(careerCounts.rows.map(row => [row.entity_id, row.games]), [["4433403", 59]]);
  const club = await find({ league: "NCAAM", mode: "team_careers", team: "UConn", season_from: 2024, season_to: 2025 });
  assert.deepEqual(club.rows.map(row => [row.seasons, row.games, row.wins]), [[2, 75, 61]]);

  const clarkSeasonScope = { league: "NCAAW", mode: "player_seasons", name: "Caitlin Clark",
    season_from: 2021, season_to: 2024, thresholds: [{ stat: "pts", min: 1000 }] };
  const byPlayer = await find({ ...clarkSeasonScope, group_by: "player" });
  assert.deepEqual(byPlayer.rows.map(row => [row.entity_id, row.first_season, row.last_season, row.qualifying]),
    [["4433403", 2023, 2024, 2]]);
  const bySeason = await find({ ...clarkSeasonScope, group_by: "season" });
  assert.deepEqual(bySeason.rows.map(row => [row.season, row.qualifying]), [[2024, 1], [2023, 1]]);
  const byTeam = await find({ ...clarkSeasonScope, group_by: "team_season" });
  assert.deepEqual(byTeam.rows.map(row => [row.display_name, row.season, row.qualifying]), [["Iowa", 2024, 1], ["Iowa", 2023, 1]]);
  const careerBySchool = { league: "NCAAM", mode: "player_careers", name: "Hunter Dickinson", group_by: "team" };
  assert.deepEqual((await find({ ...careerBySchool, thresholds: [{ stat: "pts", min: 1000 }] })).rows
    .map(row => [row.display_name, row.first_season, row.last_season, row.qualifying]).sort(),
    [["Kansas", 2024, 2025, 1], ["Michigan", 2021, 2023, 1]]);
  assert.equal((await find({ ...careerBySchool, thresholds: [{ stat: "pts", min: 2000 }] })).matching, 0);
  const groupedGames = { ...qualifier, mode: "player_counts" };
  assert.deepEqual((await find({ ...groupedGames, group_by: "team_season" })).rows
    .map(row => [row.display_name, row.season, row.qualifying]), [["Oakland", 2024, 1]]);
  assert.deepEqual((await find({ ...groupedGames, group_by: "team_season_appearances" })).rows
    .map(row => [row.display_name, row.season, row.qualifying]), [["Oakland", 2024, 2]]);
  assert.deepEqual((await find({ ...groupedGames, group_by: "season" })).rows
    .map(row => [row.season, row.qualifying]), [[2024, 2]]);
  assert.deepEqual((await find({ ...school, mode: "team_counts", group_by: "season", minimum_games: 40 })).rows
    .map(row => [row.season, row.qualifying]), [[2024, 40]]);
  await assert.rejects(find({ ...school, group_by: "player" }), /grouping supported/);

  await open("research", "Research");
  await page.getByRole("link", { name: "Open WNBA & college finders" }).click();
  await page.getByLabel("Player", { exact: true }).fill("Caitlin Clark");
  await page.getByLabel("From season", { exact: true }).fill("2024");
  await page.getByLabel("Through season", { exact: true }).fill("2024");
  await page.getByRole("button", { name: "Add stat condition" }).click();
  await page.getByLabel("Stat 1", { exact: true }).selectOption("ast");
  await page.getByLabel("Minimum 1", { exact: true }).fill("8");
  await page.getByRole("button", { name: "Add stat condition" }).click();
  await page.getByLabel("Stat 2", { exact: true }).selectOption("pts");
  await page.getByLabel("Minimum 2", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Find games", exact: true }).click();
  const games = page.getByRole("table", { name: "WNBA player games" });
  await games.waitFor();
  assert.equal(await games.locator("tbody tr").count(), 8);
  await capture("competition-wnba");

  await open("competition-finder?league=WNBA&mode=player_counts&name=Caitlin+Clark&season_from=2024&season_to=2024&stat0=pts&min0=25&stat1=ast&min1=8&run=1", "WNBA & college finders");
  await page.getByRole("table", { name: "WNBA player game counts" }).getByRole("link", { name: "8 source games" }).click();
  await page.getByRole("table", { name: "WNBA player games" }).waitFor();
  assert.equal(await page.getByRole("table", { name: "WNBA player games" }).locator("tbody tr").count(), 8);

  await open("competition-finder?league=WNBA&mode=player_streaks&name=A%27ja+Wilson&stage=Regular+season&season_from=2023&season_to=2023&length=5&stat0=plus_minus&min0=20&run=1", "WNBA & college finders");
  const streaks = page.getByRole("table", { name: "WNBA player streaks" });
  await streaks.getByRole("cell", { name: "125", exact: true }).waitFor();
  await streaks.getByRole("link", { name: "5 source games", exact: true }).click();
  const streakGames = page.getByRole("table", { name: "WNBA player games" });
  await streakGames.waitFor();
  assert.equal(await streakGames.locator("tbody tr").count(), 5);

  await open("postseason/versus", "Versus comparison");
  await page.getByRole("link", { name: "WNBA versus", exact: true }).click();
  await page.getByLabel("Full player name 1", { exact: true }).fill("Caitlin Clark");
  await page.getByLabel("Full player name 2", { exact: true }).fill("Sabrina Ionescu");
  await page.getByLabel("From season", { exact: true }).fill("2024");
  await page.getByLabel("Through season", { exact: true }).fill("2024");
  await page.getByRole("checkbox", { name: /Head-to-head games only/ }).check();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const versus = page.getByRole("table", { name: "WNBA player versus" });
  await versus.getByRole("row").filter({ hasText: "Caitlin Clark" }).getByRole("cell", { name: "53", exact: true }).waitFor();
  await capture("competition-wnba-versus");
  await versus.getByRole("row").filter({ hasText: "Sabrina Ionescu" }).getByRole("link", { name: "4 source games", exact: true }).click();
  await page.waitForURL(/show_games=on/);
  await versus.getByRole("columnheader", { name: "Box score", exact: true }).waitFor();
  assert.equal(await versus.locator("tbody tr").count(), 8);

  await open("competition-finder?league=NCAAM&mode=team_games&season_from=2024&season_to=2024&stage=NCAA+Tournament&round=1st+Round&seed_min=14&opponent_seed_max=3&result=win&venue=neutral&run=1", "WNBA & college finders");
  const bracket = page.getByRole("table", { name: "Men’s Division I team games" });
  await bracket.getByRole("cell", { name: "Oakland", exact: true }).waitFor();
  await bracket.getByRole("columnheader", { name: "Team seed", exact: true }).waitFor();
  await page.getByLabel("Team AP rank", { exact: true }).selectOption("unranked");
  await page.getByLabel("Opponent AP rank", { exact: true }).selectOption("ranked");
  await page.getByLabel("Opponent AP rank through").fill("12");
  await page.getByRole("button", { name: "Find games", exact: true }).click();
  await bracket.getByRole("columnheader", { name: "Opponent AP rank", exact: true }).waitFor();
  await bracket.getByRole("cell", { name: "No. 12", exact: true }).waitFor();
  await capture("competition-college-ap");

  await open("competition-finder?league=NCAAM&mode=player_careers&name=Hunter+Dickinson&run=1", "WNBA & college finders");
  const careerTable = page.getByRole("table", { name: "Men’s Division I player careers" });
  await careerTable.getByRole("cell", { name: "Kansas, Michigan", exact: true }).waitFor();
  await careerTable.getByRole("link", { name: "161 source games", exact: true }).click();
  await page.waitForURL(/career_id=4432180/);
  await page.getByRole("table", { name: "Men’s Division I player games" }).waitFor();

  await open("competition-finder?league=NCAAW&mode=player_seasons&name=Caitlin+Clark&season_from=2024&season_to=2024&run=1", "WNBA & college finders");
  const seasons = page.getByRole("table", { name: "Women’s Division I player seasons" });
  await seasons.getByRole("cell", { name: "1234", exact: true }).waitFor();
  await page.getByRole("button", { name: "Export results", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown", exact: true }).click();
  const markdown = await readFile(await (await download).path(), "utf8");
  assert.match(markdown, /\| Caitlin Clark \| 2024 \| 39 \| 34 \| 5 \| 1234 \|/);
  assert.match(markdown, /\*\*Source\*\* SportsDataverse/);
  await page.getByRole("dialog", { name: "Export results" }).getByRole("button", { name: "Close", exact: true }).click();
  await seasons.getByRole("link", { name: "39 source games" }).click();
  await page.getByRole("table", { name: "Women’s Division I player games" }).getByRole("cell", { name: "Caitlin Clark", exact: true }).first().waitFor();
  await page.getByRole("link", { name: /South Carolina box score on 2024-04-07/ }).click();
  await page.getByRole("heading", { name: "Iowa at South Carolina", exact: true }).waitFor();
  await page.getByRole("table", { name: "Iowa box score" }).getByRole("cell", { name: "Caitlin Clark", exact: true }).waitFor();
  await capture("competition-college-box");
  await page.getByRole("button", { name: "Hide scores", exact: true }).click();
  assert.equal(await page.getByRole("columnheader", { name: "PTS", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Hide scores", exact: true }).click();

  await open("competition-finder?league=NCAAW&mode=player_seasons&name=Caitlin+Clark&stat0=pts&min0=1000&run=1", "WNBA & college finders");
  await page.getByLabel("Group results").selectOption("player");
  await page.getByRole("button", { name: "Find seasons", exact: true }).click();
  const qualifierSeasons = page.getByRole("table", { name: "Women’s Division I qualifying seasons per player" });
  const twoSeasons = qualifierSeasons.getByRole("link", { name: "2 qualifying seasons", exact: true });
  await twoSeasons.waitFor();
  await page.getByRole("button", { name: "Export results", exact: true }).click();
  const qualifierDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown", exact: true }).click();
  const qualifierMarkdown = await readFile(await (await qualifierDownload).path(), "utf8");
  assert.match(qualifierMarkdown, /\| Caitlin Clark \| 2022–23 to 2023–24 \| 2 \|/);
  await page.getByRole("dialog", { name: "Export results" }).getByRole("button", { name: "Close", exact: true }).click();
  await capture("competition-college-qualifiers");
  await twoSeasons.click();
  await seasons.getByRole("cell", { name: "1234", exact: true }).waitFor();
  assert.equal(await seasons.locator("tbody tr").count(), 2);
  console.log("Verified all three competition finders, WNBA sequences and Versus, historical college boxes, linked careers, grouped qualifiers, NCAA tournament context and AP polls, and export.");
}
