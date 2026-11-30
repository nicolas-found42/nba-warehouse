import assert from "node:assert/strict";

const season = "2023-24";
const player = "1629029";
const compound = {
  league: "NBA", stage: "Regular", subject: "player", season_from: season, season_to: season,
  metric: "points", minimum: 30, conditions: [{metric: "assists", minimum: 10}],
};

export async function verifyQueryGaps(page, open, invoke) {
  await verifyCompoundFinder(page, open, invoke);
  await verifyRestSplits(page, open, invoke);
  await verifyPeriodFinder(page, open, invoke);
}

async function verifyCompoundFinder(page, open, invoke) {
  const find = query => invoke({action: "feature", area: "finder", query: {...compound, ...query}});

  // Independently counted distinct player/game pairs in 2023–24 NBA regular-season boxes.
  const counts = await find({mode: "counts"});
  assert.equal(counts.matching, 32);
  assert.deepEqual(counts.rows.slice(0, 3).map(row => [String(row.entity_id), row.value, row.appearances, row.evaluated_games]), [
    [player, 27, 70, 70], ["1629027", 15, 54, 54], ["203999", 12, 79, 79],
  ]);
  const next = await find({mode: "counts", offset: counts.limit});
  const ranked = [...counts.rows, ...next.rows];
  assert.equal(new Set(ranked.map(row => String(row.entity_id))).size, 32);
  assert.equal(ranked.reduce((sum, row) => sum + row.value, 0), 135);

  const games = await find({mode: "games", person: player, maximum: 40, conditions: [{metric: "assists", minimum: 10, maximum: 12}]});
  assert.equal(games.matching, 18);
  assert.equal(new Set(games.rows.map(row => row.game_id)).size, 18);
  assert.ok(games.rows.every(row => row.points >= 30 && row.points <= 40 && row.assists >= 10 && row.assists <= 12));

  const missing = await find({mode: "games", league: "BAA", person: "76764", season_from: "1946-47", season_to: "1946-47",
    minimum: 0, conditions: [{metric: "steals", minimum: 0}]});
  assert.equal(missing.matching, 0, "An unrecorded BAA steal count must not satisfy a zero threshold");

  await open("research", "Research");
  await page.getByRole("link", {name: "Open find stats", exact: true}).click();
  await page.getByRole("link", {name: "Qualifying game counts", exact: true}).click();
  await page.getByRole("heading", {name: "Qualifying game counts", exact: true}).waitFor();
  await page.getByRole("combobox", {name: "League", exact: true}).selectOption("NBA");
  await page.getByRole("textbox", {name: "From season", exact: true}).fill(season);
  await page.getByRole("textbox", {name: "Through season", exact: true}).fill(season);
  await page.getByRole("spinbutton", {name: "Minimum value", exact: true}).fill("30");
  await page.getByRole("button", {name: "Add stat condition", exact: true}).click();
  await page.getByRole("combobox", {name: "Condition 1 metric", exact: true}).selectOption("assists");
  const secondaryMinimum = page.getByRole("spinbutton", {name: "Condition 1 minimum", exact: true});
  await secondaryMinimum.fill("10");
  await page.getByRole("button", {name: "Find", exact: true}).click();
  const table = page.getByRole("table", {name: "Qualifying game counts results", exact: true});
  await table.waitFor();
  const top = table.getByRole("row").nth(1);
  await top.getByRole("link", {name: /^Luka Don[cč]i[cć]$/}).waitFor();
  const countLink = top.getByRole("link", {name: /27 qualifying games for Luka Don[cč]i[cć]/});
  await countLink.waitFor();
  const pages = page.getByRole("navigation", {name: "Finder result pages"});
  await pages.getByRole("link", {name: "Next", exact: true}).click();
  await page.waitForURL(/offset=30/);
  await table.getByRole("row").nth(1).waitFor();
  assert.equal(await secondaryMinimum.inputValue(), "10");
  await pages.getByRole("link", {name: "Previous", exact: true}).click();
  await countLink.click();
  const matchingGames = page.getByRole("table", {name: "Game finder results", exact: true});
  await matchingGames.getByRole("columnheader", {name: "Assists", exact: true}).waitFor();
  assert.equal(await matchingGames.getByRole("row").count(), 28, "Count drilldown lists all 27 qualifying games");

  await page.getByRole("link", {name: "Ask a question", exact: true}).click();
  await page.getByRole("textbox", {name: "Basketball question", exact: true}).fill("Most games with 30+ points and 10+ assists in 2023-24");
  await page.getByRole("button", {name: "Ask", exact: true}).click();
  const answer = page.getByRole("table", {name: "Ask a question results", exact: true}).getByRole("row").nth(1);
  await answer.getByRole("link", {name: /^Luka Don[cč]i[cć]$/}).waitFor();
  await answer.getByRole("link", {name: /27 qualifying games for Luka Don[cč]i[cć]/}).waitFor();
  console.log("Verified compound Finder filters, ranked counts, pagination, missing values and Ask against 2023–24 boxes");
}

async function verifyRestSplits(page, open, invoke) {
  const rest = query => invoke({action: "player_rest", id: player, league: "NBA", year: season, ...query});
  const distribution = result => Object.fromEntries(result.splits.map(row => [row.bucket, row.games]));

  // Rest buckets count full idle dates between distinct played dates in the same season.
  const regular = await rest({stage: "Regular", bucket: "unknown"});
  assert.deepEqual(distribution(regular), {"0": 9, "1": 40, "2": 11, "3": 5, "4+": 4, unknown: 1});
  assert.equal(regular.games.length, 1);
  assert.deepEqual(regular.games.map(row => [row.game_date, row.prior_date, row.days_rest]), [["2023-10-25", null, null]]);
  const backToBack = regular.splits.find(row => row.bucket === "0");
  assert.deepEqual([backToBack.points_covered, backToBack.rebounds_covered, backToBack.assists_covered], [9, 9, 9]);
  assert.ok(Math.abs(backToBack.ppg - 263 / 9) < 1e-8);

  const playoffs = await rest({stage: "Playoffs", bucket: "4+"});
  assert.deepEqual(distribution(playoffs), {"1": 12, "2": 6, "3": 2, "4+": 2});
  const opener = playoffs.games.find(row => row.game_id === "0042300171");
  assert.ok(opener, "First playoff game should be included in the four-plus-day bucket");
  assert.deepEqual([opener.game_date, opener.prior_date, opener.days_rest], ["2024-04-21", "2024-04-10", 10]);

  const dnp = await rest({id: "2544", stage: "Regular", bucket: "2"});
  const afterAbsence = dnp.games.find(row => row.game_id === "0022300331");
  assert.ok(afterAbsence, "A DNP on December 13 must not reset LeBron James’s rest");
  assert.deepEqual([afterAbsence.game_date, afterAbsence.prior_date, afterAbsence.days_rest], ["2023-12-15", "2023-12-12", 2]);

  const first = await rest({stage: "Regular", bucket: "1"});
  assert.equal(first.more, true);
  assert.equal(first.games.length, 30);
  const last = await rest({stage: "Regular", bucket: "1", offset: 30});
  assert.equal(last.more, false);
  assert.equal(last.games.length, 10);
  assert.equal(new Set([...first.games, ...last.games].map(row => row.game_id)).size, 40);

  await open("directory", "People & teams");
  await page.getByRole("link", {name: /^Luka Don[cč]i[cć]/}).click();
  await page.getByRole("link", {name: "Rest splits", exact: true}).click();
  await page.getByRole("combobox", {name: "League", exact: true}).selectOption("NBA");
  await page.waitForURL(/league=NBA/);
  await page.getByRole("combobox", {name: "Season", exact: true}).selectOption(season);
  const table = page.getByRole("table", {name: "Player rest splits", exact: true});
  const firstGame = table.getByRole("row").filter({hasText: "No prior recorded appearance"});
  await firstGame.getByRole("cell", {name: "33", exact: true}).waitFor();
  await firstGame.getByRole("link", {name: "No prior recorded appearance", exact: true}).click();
  const evidence = page.getByRole("table", {name: "Rest split game evidence", exact: true});
  await evidence.getByRole("link", {name: "2023-10-25", exact: true}).waitFor();

  await page.getByRole("combobox", {name: "Stage", exact: true}).selectOption("Playoffs");
  await table.getByRole("link", {name: "4+ days", exact: true}).and(page.locator('a[href*="stage=Playoffs"]')).click();
  const playoffGame = evidence.getByRole("row").filter({
    has: page.getByRole("link", {name: "2024-04-21", exact: true}),
  });
  await playoffGame.getByRole("cell", {name: "2024-04-10", exact: true}).waitFor();
  await playoffGame.getByRole("cell", {name: "10", exact: true}).waitFor();
  console.log("Verified player rest filters, DNP exclusion, prior-stage appearance dates and evidence pagination");
}

async function verifyPeriodFinder(page, open, invoke) {
  const day = "2024-01-26";
  const selection = {mode: "period", subject: "player", league: "NBA",
    person: player, date_from: day, date_to: day, period: "any_quarter"};
  const find = query => invoke({action: "feature", area: "finder", query: {...selection, ...query}});
  for (const [metric, expected] of [
    ["points", [18, 23, 16, 16]],
    ["rebounds", [2, 3, 3, 2]],
    ["assists", [1, 3, 1, 2]],
    ["free_throw_attempts", [0, 4, 6, 6]],
  ]) {
    const {rows} = await find({metric});
    assert.deepEqual(rows.toSorted((a, b) => a.first_period - b.first_period).map(row => row.value), expected);
    assert.ok(rows.every(row => row.game_id === "0022300634"));
  }

  const klay = {person: "202691", date_from: "2015-01-23", date_to: "2015-01-23", period: "q3"};
  assert.deepEqual((await find({...klay, metric: "points"})).rows.map(row => row.value), [37]);
  assert.deepEqual((await find({...klay, metric: "threes"})).rows.map(row => row.value), [9]);
  assert.deepEqual((await find({...klay, metric: "assists"})).rows.map(row => row.value), [null]);
  assert.deepEqual((await find({...klay, person: "", team: "1610612744", subject: "team", metric: "points"}))
    .rows.map(row => row.value), [41]);

  const counts = await find({metric: "points", period_report: "counts", minimum: 18});
  assert.deepEqual(counts.rows.map(row => [row.period_scope, row.value, row.verified_periods, row.candidate_periods]),
    [[season, 2, 4, 4]]);

  await open("finder/period?subject=player", "Find stats");
  await page.getByRole("combobox", {name: "League", exact: true}).selectOption("NBA");
  await page.getByRole("combobox", {name: "Metric", exact: true}).selectOption("points");
  await page.getByRole("combobox", {name: "Period", exact: true}).selectOption("any_quarter");
  await page.getByRole("combobox", {name: "Report", exact: true}).selectOption("counts");
  await page.getByRole("textbox", {name: "Player", exact: true}).fill(player);
  await page.getByLabel("From date", {exact: true}).fill(day);
  await page.getByLabel("Through date", {exact: true}).fill(day);
  await page.getByRole("spinbutton", {name: "Minimum value", exact: true}).fill("18");
  await page.getByRole("button", {name: "Find", exact: true}).click();
  const table = page.getByRole("table", {name: "Quarters & halves results", exact: true});
  await table.getByRole("link", {name: /2 qualifying periods for Luka Don[cč]i[cć]/}).click();
  await table.getByRole("cell", {name: "Q2", exact: true}).waitFor();
  assert.equal(await table.getByRole("row").count(), 3);
  console.log("Verified attributed quarter stats, absent historical assist coverage, period counts and qualifying-period drilldown");
}
