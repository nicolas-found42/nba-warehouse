import assert from "node:assert/strict";

const densityRequest = query => ({ action: "feature", area: "schedule_density", query });
const marketRequest = query => ({ action: "feature", area: "scoreboard", query });

const boston = "1610612738";
const milwaukee = "1610612749";
const newYork = "1610612752";
const indiana = "1610612754";
const oddsId = "0022000494";
const firstCutoff = "2021-02-14T07:43:00-05:00";
const secondCutoff = "2021-02-14T19:14:00-05:00";
const tipoff = Date.parse("2021-02-25T01:00:00Z");
const source = "archangel0x01_basketball_nba_sample__odds_spread";
const isSeries = row => row.source === source && row.book === "William Hill" && row.market === "spread";

export async function verifyScheduleMarkets(page, open, invoke) {
  await verifyScheduleDensity(page, open, invoke);
  await verifyOddsHistory(page, open, invoke);
}

async function verifyScheduleDensity(page, open, invoke) {
  const singleDay = { kind: "team", league: "NBA", year: "2023-24", team: boston, stage: "Regular",
    from: "2024-01-11", to: "2024-01-11", include_scheduled: false };
  const { rows, summary } = await invoke(densityRequest(singleDay));
  assert.equal(rows.length, 1);
  // Calendar dates in the underlying results are Jan 5/6/8/10/11 for Boston and Jan 6/8/11 for Milwaukee.
  const game = rows[0];
  assert.equal(game.game_id, "0022300528");
  assert.equal(game.game_date, "2024-01-11");
  assert.equal(String(game.opponent_id), milwaukee);
  assert.deepEqual([game.team_rest_days, game.opponent_rest_days], [0, 2]);
  assert.deepEqual([game.team_games_4d, game.opponent_games_4d], [3, 2]);
  assert.deepEqual([game.team_games_7d, game.opponent_games_7d], [5, 3]);
  assert.deepEqual([game.team_back_to_back, game.opponent_back_to_back], [true, false]);
  assert.deepEqual([game.team_three_in_four, game.opponent_three_in_four], [true, false]);
  assert.deepEqual([game.status, game.result], ["Played", "Loss"]);
  for (const pattern of ["All played games", "Back-to-back", "3+ games in 4 days"]) {
    assert.deepEqual(summary.find(row => row.pattern === pattern), { pattern, played: 1, wins: 0, losses: 1, ties: 0 });
  }

  const reverse = await invoke(densityRequest({ ...singleDay, team: milwaukee }));
  assert.deepEqual(reverse.rows.map(row => [row.game_id, String(row.opponent_id), row.team_rest_days,
    row.opponent_rest_days, row.team_games_4d, row.opponent_games_4d]),
  [[game.game_id, boston, 2, 0, 2, 3]]);

  // The Dec 16 Cup final is between New York's Dec 13 and 18 regular-season games.
  // A regular-season output filter must retain that Cup game's effect on rest and density.
  const cup = await invoke(densityRequest({ ...singleDay, year: "2025-26", team: newYork,
    from: "2025-12-18", to: "2025-12-18" }));
  assert.deepEqual(cup.rows.map(row => [row.game_id, String(row.opponent_id), row.team_rest_days,
    row.opponent_rest_days, row.team_games_4d, row.opponent_games_4d]),
  [["0022500372", indiana, 1, 3, 2, 1]]);

  const january = await invoke(densityRequest({ ...singleDay, from: "2024-01-01", to: "2024-01-31" }));
  assert.equal(new Set(january.rows.map(row => row.game_id)).size, january.rows.length);
  assert.ok(january.rows.length > 1);
  assert.deepEqual(january.rows.find(row => row.game_id === game.game_id), game);

  const easternDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "America/New_York" });
  const today = Date.now();
  const board = await invoke(marketRequest({ kind: "board", league: "NBA", date: easternDate.format(today),
    end: easternDate.format(today + 7 * 86_400_000) }));
  const upcoming = board.games.find(row => row.warehouse_status === "scheduled" && row.fixture_observed_at &&
    /^002\d{7}$/.test(row.game_id) && Date.parse(row.tipoff_at) > today + 60_000);
  if (upcoming) {
    const scheduledDate = upcoming.game_date;
    const start = Number(scheduledDate.slice(0, 4)) - (scheduledDate.slice(5, 7) < "07" ? 1 : 0);
    const proposed = { ...singleDay, year: `${start}-${String(start + 1).slice(-2)}`,
      team: String(upcoming.home_team_id), from: scheduledDate, to: scheduledDate };
    const playedOnly = await invoke(densityRequest(proposed));
    const withSchedule = await invoke(densityRequest({ ...proposed, include_scheduled: true }));
    assert.ok(!playedOnly.rows.some(row => row.game_id === upcoming.game_id));
    const projected = withSchedule.rows.filter(row => row.game_id === upcoming.game_id);
    assert.deepEqual(projected.map(row => [row.game_date, row.status, row.result, Date.parse(row.schedule_observed_at)]),
      [[scheduledDate, "Scheduled", null, Date.parse(upcoming.fixture_observed_at)]]);
    assert.deepEqual(withSchedule.summary, playedOnly.summary);
    console.log("Verified a still-upcoming published fixture appears only with scheduled dates enabled and contributes no result.");
  }

  await open("seasons?league=NBA&year=2023-24", "Explore seasons");
  const entry = page.getByRole("link", { name: "Schedule density", exact: true });
  await entry.click();
  await page.waitForURL(/view=density/);
  await page.getByRole("heading", { name: "Schedule density", exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Team", exact: true }).selectOption(boston);
  await page.getByRole("combobox", { name: "Stage", exact: true }).selectOption("Regular");
  await page.getByLabel("From date", { exact: true }).fill(singleDay.from);
  await page.getByLabel("Through date", { exact: true }).fill(singleDay.to);
  await page.getByRole("checkbox", { name: "Include scheduled fixtures", exact: true }).uncheck();
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await page.waitForURL(/from=2024-01-11.*to=2024-01-11/);
  const matchups = page.getByRole("table", { name: "Schedule density matchups", exact: true });
  await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Schedule density matchups"] tbody tr').length === 1);
  await matchups.getByRole("link", { name: /Milwaukee Bucks/ }).waitFor();
  assert.equal(await matchups.locator("tbody tr").count(), 1);
  await page.getByRole("table", { name: "Results by rest pattern", exact: true }).getByText("Back-to-back", { exact: true }).waitFor();
  console.log("Verified schedule density for Boston and Milwaukee, inclusive 4/7-day windows, and cross-stage rest before New York at Indiana.");
}

async function verifyOddsHistory(page, open, invoke) {
  const history = cutoff => invoke(marketRequest({ kind: "odds_history", id: oddsId, cutoff }));
  const early = await history(firstCutoff);
  assert.equal(early.unavailable, false);
  assert.ok(early.rows.length > 0);
  // William Hill's first and second quotations are timestamped prematch quotes, and the second is at the cutoff.
  assert.deepEqual(early.rows.filter(isSeries).map(row => [new Date(row.observed_at).toISOString(), row.handicap,
    row.decimal_home_or_over, row.decimal_away_or_under, row.phase]), [
    ["2021-02-13T20:16:00.000Z", -4, 1.91, 1.91, "prematch"],
    ["2021-02-14T12:43:00.000Z", -4.5, 1.91, 1.91, "prematch"],
  ]);
  assert.ok(early.rows.every(row => Date.parse(row.observed_at) <= Date.parse(firstCutoff)));
  assert.deepEqual((await history("2021-02-14T12:43:00Z")).rows, early.rows);
  await assert.rejects(history("2021-02-14T12:43:00"), /explicit timezone offset/i);

  const later = await history(secondCutoff);
  const sameSeries = later.rows.filter(isSeries);
  assert.ok(sameSeries.length > 2);
  assert.ok(later.rows.every(row => Date.parse(row.observed_at) <= Date.parse(secondCutoff)));
  assert.ok(later.rows.every((row, index) => index === 0 || Date.parse(row.observed_at) >= Date.parse(later.rows[index - 1].observed_at)));
  const at = time => sameSeries.filter(row => Date.parse(row.observed_at) === Date.parse(time));
  // Simultaneous distinct lines are valid. Two different prices for the same -7.5 line at 00:14 are ambiguous.
  assert.deepEqual(at("2021-02-15T00:12:00Z").map(row => row.handicap).sort((a, b) => a - b), [-6.5, -5.5, -5]);
  assert.ok(!at("2021-02-15T00:14:00Z").some(row => row.handicap === -7.5));

  const afterTip = await history("2021-02-25T07:00:00Z");
  assert.ok(afterTip.rows.length > later.rows.length);
  assert.ok(afterTip.rows.every(row => Number.isFinite(Date.parse(row.observed_at)) && Date.parse(row.observed_at) < tipoff));
  assert.ok(afterTip.rows.every(row => row.phase === "prematch" || row.phase === "intraday"));
  assert.deepEqual((await history("2021-01-01T00:00:00Z")).rows, []);

  const cutoff = new URLSearchParams({ cutoff: firstCutoff, compare: secondCutoff });
  await open(`replay/${oddsId}?${cutoff}`, "Before Tip");
  await page.getByRole("columnheader", { name: "Comparison cutoff", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Pregame odds timeline", exact: true }).waitFor();
  const series = page.getByRole("combobox", { name: "Odds series", exact: true });
  await series.selectOption({ label: `Spread · William Hill · ${source}` });
  const observations = page.getByRole("table", { name: "Pregame odds observations", exact: true });
  await observations.waitFor();
  assert.equal(await observations.locator("tbody tr").count(), 2);
  const spreadPlot = page.getByRole("img", { name: "Home spread by quote time", exact: true });
  assert.equal(await spreadPlot.locator("circle").count(), 2);
  await page.getByRole("combobox", { name: "Price chart points line", exact: true }).selectOption("-4");
  assert.equal(await page.getByRole("img", { name: "Decimal prices by quote time", exact: true }).locator("circle").count(), 2);
  const compare = page.getByRole("combobox", { name: "Timeline cutoff", exact: true });
  await compare.selectOption({ label: "Comparison cutoff" });
  await observations.locator("tbody tr").nth(2).waitFor();
  assert.doesNotMatch(await observations.innerText(), /book open/i);
  console.log(`Verified odds timeline cutoff equivalence, full pre-tip bounds (${afterTip.rows.length} observations), simultaneous lines, conflict exclusion and browser cutoff comparison.`);
}
