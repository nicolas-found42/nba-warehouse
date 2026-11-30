import assert from "node:assert/strict";

const gameId = "0022300634";
const date = "2024-01-26";
const season = "2023-24";
const luka = "1629029";
const dallas = "1610612742";
const atlanta = "1610612737";

export async function verifyEventFinder(page, open, invoke, capture) {
  const find = query => invoke({ action: "feature", area: "event_finder", query });
  const gameScope = { season_from: season, season_to: season, date_from: date, date_to: date, team: dallas, opponent: atlanta };
  const late = { ...gameScope, player: luka, period: "4", clock_max: 120 };
  const events = await find(late);
  assert.deepEqual(events.rows.map(row => [row.game_id, row.action_number, row.seconds_remaining, row.action_kind]), [
    [gameId, 651, 99, "foul"], [gameId, 663, 58, "field_goal"], [gameId, 668, 58, "free_throw"],
  ]);
  assert.deepEqual([events.matching, events.attributed, events.coverage.fixtures, events.coverage.games_with_events], [3, 3, 1, 1]);
  assert.deepEqual(events.rows.map(row => [String(row.person_id), String(row.team_id), String(row.opponent_id)]),
    Array(3).fill([luka, dallas, atlanta]));
  const atBoundary = await find({ ...late, kind: "made_field_goal", clock_min: 58, clock_max: 58 });
  assert.deepEqual(atBoundary.rows.map(row => row.action_number), [663]);
  for (const [seconds, day, player, game, action] of [
    [180, "2000-03-12", "1915", "0029900897", 448],
    [360, "2019-11-09", "1629741", "0021900130", 435],
  ]) {
    const exact = { kind: "made_field_goal", player, date_from: day, date_to: day, clock_min: seconds, clock_max: seconds };
    const middle = await find({ ...exact, clock_bucket: "three_to_six" });
    assert.deepEqual(middle.rows.map(row => [row.game_id, row.action_number, row.seconds_remaining]), [[game, action, seconds]]);
    for (const clock_bucket of ["under_3", "over_6"]) {
      assert.equal((await find({ ...exact, clock_bucket })).matching, 0, `${seconds}s must be outside ${clock_bucket}`);
    }
  }
  const ahead = { ...late, clock_bucket: "under_3", score_after: "ahead", margin_after: "six_to_ten" };
  const margins = await find(ahead);
  assert.deepEqual(margins.rows.map(row => [row.action_number, row.score_margin_before, row.score_margin_after]), [[663, 4, 6], [668, 6, 7]]);
  assert.deepEqual(margins.rows.map(row => [row.score_home_after, row.score_away_after]), [[136, 142], [136, 143]]);
  assert.equal((await find({ ...ahead, clock_bucket: "three_to_six" })).matching, 0);
  assert.equal((await find({ ...ahead, score_after: "behind" })).matching, 0);
  const assist = await find({ ...late, kind: "assist" });
  assert.deepEqual(assist.rows.map(row => [row.action_number, String(row.person_id), String(row.source_person_id)]), [[659, luka, "203957"]]);
  const reverse = await find({ ...late, team: atlanta, opponent: dallas });
  assert.equal(reverse.matching, 0);
  assert.equal(reverse.coverage.games_with_events, 1);
  const missing = await find({ date_from: "1946-11-01", date_to: "1946-11-01" });
  assert.deepEqual([missing.matching, missing.coverage.fixtures, missing.coverage.games_with_events], [0, 1, 0]);

  const counts = await find({ ...late, kind: "field_goal", mode: "players" });
  assert.deepEqual(counts.rows.map(row => [row.rank, String(row.person_id), row.events, row.games]), [[1, luka, 1, 1]]);
  const first = await find(gameScope);
  const second = await find({ ...gameScope, offset: first.limit });
  assert.equal(first.rows.length, 40);
  assert.equal(second.rows.length, 40);
  assert.equal(first.more, true);
  assert.equal(first.matching, second.matching);
  const keys = [...first.rows, ...second.rows].map(row => row.game_id + "/" + row.action_number);
  assert.equal(new Set(keys).size, keys.length);
  const pastEnd = await find({ ...gameScope, offset: first.matching });
  assert.deepEqual(pastEnd.rows, []);
  assert.equal(pastEnd.matching, first.matching);
  assert.equal(pastEnd.more, false);

  // Each option binds and executes on the real warehouse, even without a
  // matching play in this particular team game.
  const eventCounts = {
    field_goal: 85, made_field_goal: 51, missed_field_goal: 34,
    two_point_attempt: 50, made_two_pointer: 32, missed_two_pointer: 18,
    three_point_attempt: 35, made_three_pointer: 19, missed_three_pointer: 16,
    free_throw: 32, made_free_throw: 27, missed_free_throw: 5,
    rebound: 45, offensive_rebound: 12, defensive_rebound: 33,
    assist: 28, credited_steal: 3, credited_block: 5, turnover: 13,
    offensive_foul: 4, bad_pass: 7, lost_ball: 2, traveling: 0, palming: 0, double_dribble: 0,
    and_one_opportunity: 3, and_one_converted: 3, and_one_opportunity_3: 3, and_one_converted_3: 3,
    and_one_opportunity_4: 0, and_one_converted_4: 0,
  };
  for (const [kind, count] of Object.entries(eventCounts)) {
    assert.equal((await find({ ...gameScope, kind })).matching, count, kind);
  }
  for (const [kind, day, game, action] of [
    ["traveling", "2024-01-20", "0022300592", 114],
    ["double_dribble", "2024-01-22", "0022300608", 91],
    ["palming", "2024-01-26", "0022300640", 400],
  ]) {
    const matches = await find({ kind, date_from: day, date_to: day });
    assert.ok(matches.rows.some(row => row.game_id === game && row.action_number === action), kind);
  }
  const fourPoint = { kind: "and_one_opportunity_4", team: "1610612755", stage: "Regular",
    season_from: "2024-25", season_to: "2024-25" };
  const opportunities = await find(fourPoint);
  assert.deepEqual(opportunities.rows.map(row => [row.game_date, row.display_name]), [
    ["2025-04-03", "Quentin Grimes"], ["2025-03-29", "Quentin Grimes"], ["2025-01-15", "Paul George"],
  ]);
  const george = await find({ ...fourPoint, kind: "and_one_converted_4", player: "202331" });
  assert.deepEqual(george.rows.map(row => [row.action_kind, row.action_number, row.score_margin_after]), [["free_throw", 69, -5]]);
  for (const [kind, player, team, opponent, action] of [
    ["assist", "201142", "1610612745", "1610612746", 9],
    ["credited_steal", "1627884", "1610612746", "1610612745", 36],
    ["credited_block", "1642949", "1610612746", "1610612745", 97],
  ]) {
    const matches = await find({ kind, player, team, opponent, date_from: "2026-11-23", date_to: "2026-11-23" });
    assert.ok(matches.rows.some(row => row.game_id === "0022600294" && row.action_number === action
      && String(row.person_id) === player && String(row.team_id) === team && String(row.opponent_id) === opponent), kind);
  }

  await open("research", "Research");
  await page.getByRole("link", { name: "Open event finder", exact: true }).click();
  await page.getByRole("heading", { name: "Event finder", exact: true }).waitFor();
  await page.getByRole("textbox", { name: "Player", exact: true }).fill(luka);
  await page.getByRole("textbox", { name: "Event team", exact: true }).fill(dallas);
  await page.getByRole("textbox", { name: "Opponent", exact: true }).fill(atlanta);
  await page.getByLabel("From date", { exact: true }).fill(date);
  await page.getByLabel("Through date", { exact: true }).fill(date);
  await page.getByRole("combobox", { name: "Period", exact: true }).selectOption("4");
  await page.getByText("Exact clock range", { exact: true }).click();
  await page.getByRole("spinbutton", { name: "Maximum seconds remaining", exact: true }).fill("120");
  await page.getByRole("combobox", { name: "Time remaining", exact: true }).selectOption("under_3");
  await page.getByRole("combobox", { name: "Score after play", exact: true }).selectOption("ahead");
  await page.getByRole("combobox", { name: "Margin after play", exact: true }).selectOption("six_to_ten");
  await page.getByRole("combobox", { name: "Event type", exact: true }).selectOption("made_field_goal");
  await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("players");
  await page.getByRole("button", { name: "Find events", exact: true }).click();

  const totals = page.getByRole("table", { name: "Event finder player totals", exact: true });
  await totals.getByRole("link", { name: /^Luka Don[cč]i[cć]$/ }).waitFor();
  await totals.getByRole("link", { name: "1", exact: true }).click();
  const rows = page.getByRole("table", { name: "Event finder results", exact: true });
  await rows.getByRole("cell", { name: "0:58", exact: true }).waitFor();
  await rows.getByRole("cell", { name: "+6", exact: true }).waitFor();
  assert.equal(await rows.getByRole("row").count(), 2);
  await capture?.("event-finder-filters");
  await rows.getByRole("button", { name: "Details for row 1", exact: true }).click();
  await page.getByRole("heading", { name: "Full details", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await rows.getByRole("link", { name: "Dallas Mavericks at Atlanta Hawks, event 663", exact: true }).click();
  await page.waitForURL(/game\/0022300634\?.*action=663/);
  await page.getByRole("button", { name: "Event detail", exact: true }).waitFor();
  console.log("Verified all 31 Event Finder types, clock and score filters, credited players, four-point opportunities, and cross-game play drilldown.");
}
