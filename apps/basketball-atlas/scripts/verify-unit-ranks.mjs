import assert from "node:assert/strict";

const doubleOvertime = "0022500005";
const partialFloor = "0022301000";
const targetScore = "0032500011";
const countingFields = ["off", "def", "points_for", "points_against"];

const add = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const key = players => [...players].sort().join(",");
const near = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} vs. ${expected}`);
};

function subsets(players, size) {
  const groups = [];
  for (let first = 0; first < players.length; first += 1) {
    for (let second = first + 1; second < players.length; second += 1) {
      if (size === 2) groups.push([players[first], players[second]]);
      else {
        for (let third = second + 1; third < players.length; third += 1) {
          groups.push([players[first], players[second], players[third]]);
        }
      }
    }
  }
  return groups;
}

function verifyRows(rows, fives, size, { selectedFive, minimum = 0 } = {}) {
  // Compute expected groups by containment against existing full-unit aggregates.
  const groups = new Map();
  for (const lineup of selectedFive ? [{players: selectedFive}] : fives) {
    for (const players of subsets(lineup.players, size)) groups.set(key(players), players);
  }
  const expected = new Map();
  for (const [name, players] of groups) {
    const containing = fives.filter(row => players.every(id => row.players.includes(id)));
    const possessions = add(containing, "off") + add(containing, "def");
    if (possessions >= minimum) expected.set(name, { containing, possessions });
  }
  const actualKeys = rows.map(row => key(row.players));
  assert.deepEqual([...actualKeys].sort(), [...expected.keys()].sort());
  rows.forEach((row, index) => {
    assert.equal(new Set(row.players).size, size);
    const { containing, possessions } = expected.get(actualKeys[index]);
    countingFields.forEach(field => assert.equal(row[field], add(containing, field), field));
    near(row.minutes, add(containing, "minutes"), "Minutes across matching fives");
    assert.equal(row.possessions, possessions);
    const gameIds = new Set(containing.flatMap(five => five.games.map(game => game.game_id)));
    assert.equal(row.game_count, gameIds.size);
    assert.deepEqual(row.games.map(game => game.game_id).sort(), [...gameIds].sort());
    for (const [sample, points, rating] of [["off", "points_for", "off_rating"], ["def", "points_against", "def_rating"]]) {
      if (row[sample]) near(row[rating], 100 * row[points] / row[sample], rating);
      else assert.equal(row[rating], null, rating);
    }
    if (row.off && row.def) near(row.net_rating, row.off_rating - row.def_rating, "Net rating");
    else assert.equal(row.net_rating, null);
  });
}

export async function verifyUnitRanks(page, open, invoke) {
  const lineups = query => invoke({action: "feature", area: "lineups", query});
  const all = {game: doubleOvertime, min_possessions: 0};
  const baseline = await lineups(all);
  assert.equal(baseline.games.length, 1);
  assert.deepEqual(baseline.games[0].periods.map(period => Math.round(period.lineup_seconds)), [720, 720, 720, 720, 300, 300]);
  assert.equal(baseline.lineup_possessions, 243);
  assert.equal(add(baseline.units, "off"), 121);
  assert.equal(add(baseline.units, "def"), 122);
  near(add(baseline.units, "minutes"), 58, "Audited minutes for the double-overtime game");

  for (const size of [2, 3]) {
    const ranking = await lineups({...all, subunit_size: size});
    verifyRows(ranking.subunits, baseline.units, size);
    // Each complete five contains ten distinct pairs and ten distinct trios.
    near(add(ranking.subunits, "minutes"), 580, `All ${size}-player minutes`);
    assert.equal(add(ranking.subunits, "possessions"), 2430);
    assert.equal(add(ranking.subunits, "off"), 1210);
    assert.equal(add(ranking.subunits, "def"), 1220);
    assert.deepEqual(ranking.subunits.map(row => row.possessions), ranking.subunits.map(row => row.possessions).sort((a, b) => b - a));

    const five = baseline.units[0];
    const drilldown = await lineups({...all, subunit_size: size, unit: five.players});
    verifyRows(drilldown.subunits, baseline.units, size, {selectedFive: five.players});
    assert.equal(drilldown.subunits.length, 10);
    assert.ok(drilldown.subunits.some(row => row.minutes > five.minutes + 1e-9), "Drilldown includes other full units containing the subgroup");

    const example = drilldown.subunits[0];
    const onOff = await lineups({...all, included: example.players});
    countingFields.forEach(field => assert.equal(onOff.matching[field], example[field], `On/off parity for ${field}`));
    near(onOff.matching.minutes, example.minutes, "On/off minutes parity");

    const minimum = 30;
    const filtered = await lineups({...all, subunit_size: size, min_possessions: minimum, side: "offense"});
    const offensiveFives = await lineups({...all, side: "offense"});
    verifyRows(filtered.subunits, offensiveFives.units, size, {minimum});
    assert.ok(filtered.subunits.length > 0 && filtered.subunits.length < ranking.subunits.length);
    assert.ok(filtered.subunits.every(row => row.def === 0 && row.def_rating === null));
    console.log(`Verified ${ranking.subunits.length} distinct ${size}-player groups against full units, 580 minutes, 2,430 possessions, drilldown, on/off, and filtered offense`);
  }

  const pacers = {season: "2025-26", team: "1610612754", stage: "Regular", from: "2025-10-23", to: "2025-10-29"};
  const season = await lineups({...pacers, subunit_size: 2});
  assert.ok(season.games.length > 1 && season.subunits.some(row => row.game_count > 1));
  assert.ok(season.games.every(game => game.game_date >= pacers.from && game.game_date <= pacers.to));
  verifyRows(season.subunits, season.units, 2);
  console.log(`Verified pair counts and distinct game evidence across ${season.games.length} regular-season games`);

  const partial = await lineups({game: partialFloor, subunit_size: 3});
  assert.equal(partial.total, 151);
  assert.equal(partial.lineup_possessions, 52);
  assert.ok(partial.games[0].periods.some(period => period.lineup_reason === "No verified opening lineup"));
  verifyRows(partial.subunits, partial.units, 3);
  near(add(partial.subunits, "minutes"), 120, "Known trio minutes with a partial lineup ledger");
  assert.equal(add(partial.subunits, "possessions"), 520);
  console.log("Verified that 99 possessions without an audited floor are excluded from trio metrics");

  const unresolved = await lineups({game: targetScore, subunit_size: 2, min_possessions: 1});
  assert.equal(unresolved.games.length, 1);
  assert.equal(unresolved.games[0].complete, false);
  assert.ok(unresolved.games[0].periods.some(period => period.reason === "Untimed game format"));
  near(unresolved.games[0].lineup_minutes, 12, "Known minutes from the incomplete game");
  assert.equal(unresolved.lineup_possessions, 0);
  assert.deepEqual(unresolved.subunits, []);
  console.log("Verified incomplete target-score coverage leaves possession-based rankings empty");

  await open(`lineups?game=${doubleOvertime}`, "Lineup analysis");
  await page.getByRole("link", {name: "Pairs & trios", exact: true}).click();
  const pairs = page.getByRole("table", {name: "Pair", exact: true});
  await pairs.getByRole("row").nth(1).waitFor();
  await page.getByRole("combobox", {name: /^Players per unit/}).selectOption({label: "Trios"});
  const trios = page.getByRole("table", {name: "Trio", exact: true});
  await trios.getByRole("row").nth(1).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("size"), "3");
  await page.getByRole("link", {name: "Lineups", exact: true}).click();
  await page.getByRole("button", {name: baseline.units[0].label, exact: true}).click();
  await page.getByRole("link", {name: "Rank its pairs and trios", exact: true}).click();
  await trios.getByRole("row").nth(10).waitFor();
  assert.equal(await trios.getByRole("row").count(), 11);
  await page.getByRole("link", {name: "Show all trios", exact: true}).click();
  await trios.getByRole("row").nth(11).waitFor();
  console.log("Verified the pair and trio tabs, selection of a five, its ten trios, and return to the full rankings in Chromium");

  await open("research", "Research");
  await page.getByRole("link", {name: "Open lineups and possessions", exact: true}).click();
  await page.getByRole("link", {name: "Pairs & trios", exact: true}).click();
  await page.getByRole("combobox", {name: /^Season/}).selectOption(pacers.season);
  await page.getByRole("combobox", {name: /^Team/}).selectOption(pacers.team);
  await page.getByRole("combobox", {name: /^Stage/}).selectOption(pacers.stage);
  await page.getByLabel("From", {exact: true}).fill(pacers.from);
  await page.getByLabel("Through", {exact: true}).fill(pacers.to);
  await page.getByRole("button", {name: "Apply", exact: true}).click();
  await pairs.getByRole("row").nth(season.subunits.length).waitFor();
  assert.equal(await pairs.getByRole("row").count(), season.subunits.length + 1);
  console.log("Verified season-scoped pair rankings through the Research entry point in Chromium");
}
