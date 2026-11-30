import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verifyEventFinder } from "./verify-event-finder.mjs";

const luka = "1629029";

export async function verifyStathead(page, open, invoke, capture) {
  const find = query => invoke({action:"feature",area:"finder",query:{league:"NBA",...query}});
  const homeWins = {mode:"streak",subject:"team",team:"1610612738",side:"home",outcome:"win",
    season_from:"2023-24",season_to:"2023-24",date_from:"2024-01-12",date_to:"2024-02-08",length:2};
  const streaks = await find(homeWins);
  assert.deepEqual(streaks.rows.map(row=>[row.first_game_id,row.last_game_id,row.games]),[
    ["0022300706","0022300729",2],["0022300659","0022300670",2],["0022300542","0022300571",2],
  ]);
  const firstStreak = await find({...homeWins,anchor:"first"});
  assert.deepEqual(firstStreak.rows.map(row=>row.first_game_id),["0022300542"]);
  const scopedHome = await find({...homeWins,date_from:"2024-02-14",date_to:"2024-02-27",metric:"margin",minimum:10});
  assert.deepEqual(scopedHome.rows[0]?.stats.map(row=>row.game_id),["0022300780","0022300836"]);

  const spanScope = {mode:"span",person:luka,date_from:"2024-01-22",date_to:"2024-01-31",length:2,
    metric:"points",conditions:[{metric:"assists",minimum:20}]};
  const spans = await find({...spanScope,span_min_matches:2,
    span_game_conditions:[{metric:"points",minimum:10},{metric:"rebounds",minimum:10}]});
  assert.deepEqual(spans.rows.map(row=>[row.first_game_id,row.last_game_id,row.value,row.condition_1,
    row.span_qualifying_games,row.span_evaluated_games]),[["0022300634","0022300651",101,24,2,2]]);
  const seasonQuery = {person:luka,season_from:"2022-23",season_to:"2023-24",minimum:2000,
    conditions:[{metric:"assists",minimum:500}]};
  const seasons = await find({...seasonQuery,mode:"season_counts"});
  assert.deepEqual(seasons.rows.map(row=>[String(row.entity_id),row.value,row.seasons]),[[luka,2,2]]);
  const totals = await find({...seasonQuery,mode:"totals"});
  assert.deepEqual(totals.rows.map(row=>[row.scope,row.value,row.condition_1]),[["2023-24",2370,686],["2022-23",2138,529]]);
  const opening = {person:luka,season_from:"2023-24",season_to:"2023-24",game_ordinal:1,game_ordinal_through:3};
  const filteredTotals = {...opening,mode:"totals",minimum:60,
    game_filter_conditions:[{metric:"triple_doubles",minimum:1}],
    conditions:[{metric:"plus_minus",minimum:10}]};
  const openingTriples = await find(filteredTotals);
  assert.deepEqual(openingTriples.rows.map(row=>[row.games,row.value,row.condition_1]),[[2,68,10]]);
  const rate = await find({...filteredTotals,calculation:"per36",minimum:30,conditions:[]});
  assert.equal(rate.metric,"Points per 36 minutes");
  assert.ok(Math.abs(rate.rows[0].value - 36 * 68 / 74) < 1e-8);
  const weightedSpan = await find({mode:"span",person:luka,date_from:"2023-10-25",date_to:"2023-10-27",length:2,
    metric:"effective_field_goal_pct",conditions:[{metric:"true_shooting_pct",minimum:70}]});
  assert.equal(weightedSpan.rows.length,1);
  assert.equal(weightedSpan.rows[0].value,70);
  assert.ok(Math.abs(weightedSpan.rows[0].condition_1 - 100 * 82 / (2 * (50 + 0.44 * 17))) < 1e-8);
  assert.deepEqual((await find({...opening,order:"recent",metric:"field_goals"})).rows.map(row=>[row.game_ordinal,row.value]),
    [[3,11],[2,16],[1,13]]);
  const wilt = {person:"76375",date_from:"1962-03-02",date_to:"1962-03-02"};
  assert.deepEqual((await find({...wilt,metric:"double_doubles"})).rows.map(row=>row.value),[1]);
  assert.deepEqual((await find({...wilt,metric:"triple_doubles"})).rows.map(row=>row.value),[null]);
  assert.equal((await find({...wilt,metric:"triple_doubles",maximum:0})).matching,0);
  assert.deepEqual((await find({...wilt,metric:"two_pointers"})).rows.map(row=>row.value),[36]);
  await assert.rejects(find({...opening,game_ordinal:4}),/chronological order/);

  const periodScope = {mode:"period",period:"any_quarter",date_from:"2024-01-26",date_to:"2024-01-26"};
  const scoringMargins = await find({...periodScope,subject:"team",team:"1610612742",metric:"margin"});
  assert.deepEqual(scoringMargins.rows.map(row=>[row.period_label,row.value]).sort(),
    [["Q1",-4],["Q2",4],["Q3",6],["Q4",-1]]);
  const madeByQuarter = await find({...periodScope,person:luka,metric:"field_goals"});
  assert.equal(madeByQuarter.rows.filter(row=>row.value != null).length,4);
  assert.equal(madeByQuarter.total,25);
  const comeback = {subject:"team",team:"1610612742",outcome:"win",date_from:"2024-01-26",date_to:"2024-01-26",through_quarter:1};
  assert.deepEqual((await find({...comeback,quarter_margin_max:-4})).rows.map(row=>[row.game_id,row.quarter_margin,row.margin]),
    [["0022300634",-4,5]]);
  assert.equal((await find({...comeback,quarter_margin_min:0})).matching,0);

  const oneDay = {mode:"counts",date_from:"2024-01-26",date_to:"2024-01-26",team:"1610612742",minimum:20,
    conditions:[{metric:"assists",minimum:3}]};
  const players = await find({...oneDay,count_by:"team_game"});
  assert.deepEqual(players.rows.map(row=>[row.game_id,String(row.team_id),row.value,row.appearances]),
    [["0022300634","1610612742",2,9]]);
  for (const count_by of ["team_season","league_season"]) {
    const games = await find({...oneDay,count_by});
    assert.deepEqual(games.rows.map(row=>[row.season_year,row.value,row.appearances]),[["2023-24",1,1]]);
  }
  for (const count_by of ["players_team_season","players_league_season"]) {
    const players = await find({...oneDay,count_by});
    assert.deepEqual(players.rows.map(row=>[row.season_year,row.value,row.appearances]),[["2023-24",2,9]]);
  }

  const ordinal = await find({person:"2544",game_ordinal:1000,ordinal_scope:"career",date_from:"2016-11-25",date_to:"2016-11-25"});
  assert.deepEqual(ordinal.rows.map(row=>[row.game_id,row.value]),[["0021600227",19]]);
  const final = await find({subject:"fixture",playoff_round:"finals",series_game_number:7,season_from:"2024-25",season_to:"2024-25"});
  assert.deepEqual(final.rows.map(row=>row.game_id),["0042400407"]);
  const seeded = await find({subject:"fixture",playoff_round:"finals",series_game_number:1,playoff_seed:2,season_from:"2025-26",season_to:"2025-26"});
  assert.deepEqual(seeded.rows.map(row=>[row.game_id,row.home_playoff_seed,row.away_playoff_seed]),[["0042500401",2,3]]);
  const missingSeed = await find({subject:"fixture",playoff_round:"finals",series_game_number:1,playoff_seed:2,season_from:"2024-25",season_to:"2024-25"});
  assert.equal(missingSeed.rows.length,0);
  const neutral = await find({subject:"fixture",venue_status:"neutral",date_from:"2025-11-01",date_to:"2025-11-01"});
  assert.deepEqual(neutral.rows.map(row=>[row.game_id,row.neutral_site]),[["0022500147",true]]);
  const champion = await find({subject:"team",mode:"totals",metric:"wins",team_season_result:"champion",season_from:"2023-24",season_to:"2023-24"});
  assert.deepEqual(champion.rows.map(row=>[String(row.entity_id),row.value]),[["1610612738",64]]);
  const missed = await find({subject:"team",team:"1610612764",mode:"totals",metric:"wins",team_season_result:"missed",season_from:"2023-24",season_to:"2023-24"});
  assert.deepEqual(missed.rows.map(row=>row.value),[15]);
  assert.equal((await find({subject:"team",team:"1610612738",mode:"totals",metric:"wins",team_season_result:"missed",season_from:"2023-24",season_to:"2023-24"})).rows.length,0);
  const draft = await find({mode:"totals",group:"career",draft_school:"Kentucky",draft_round:"1",draft_pick:"1"});
  assert.deepEqual(draft.rows.map(row=>String(row.entity_id)).sort(),["1626157","202322","203076"]);
  const starter = await find({person:luka,birthday:"on",player_role:"starter",season_from:"2023-24",season_to:"2023-24"});
  assert.deepEqual(starter.rows.map(row=>row.game_id),["0022300844"]);
  const listed = {person:luka,date_from:"2024-01-26",date_to:"2024-01-26",min_height:"79",max_height:"79"};
  assert.deepEqual((await find({...listed,bio_position:"guard"})).rows.map(row=>row.game_id),["0022300634"]);
  assert.deepEqual((await find({...listed,bio_position:"forward"})).rows.map(row=>row.game_id),["0022300634"]);
  assert.equal((await find({...listed,bio_position:"center"})).rows.length,0);

  await open("finder/season_counts?run=1&person=1629029&league=NBA&season_from=2022-23&season_to=2023-24&minimum=2000&condition_metric_1=assists&condition_minimum_1=500","Find stats");
  const ranking = page.getByRole("table",{name:"Qualifying seasons results"});
  await ranking.getByRole("link",{name:/2 qualifying seasons for Luka/}).click();
  const evidence = page.getByRole("table",{name:"Seasons & careers results"});
  await evidence.getByRole("cell",{name:"2,370",exact:true}).waitFor();
  await evidence.getByRole("cell",{name:"2,138",exact:true}).waitFor();
  await page.getByRole("button",{name:"Export results",exact:true}).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"Download Markdown",exact:true}).click();
  const markdown = await download;
  assert.match(markdown.suggestedFilename(),/\.md$/);
  const content = await readFile(await markdown.path(),"utf8");
  assert.match(content,/\| --- \|/);
  assert.match(content,/\| 2370 \|/);
  await page.getByRole("dialog",{name:"Export results"}).getByRole("button",{name:"Close",exact:true}).click();
  await open("finder/season_counts?run=1&person=1629029&league=NBA&season_from=2023-24&season_to=2023-24&minimum=60&game_ordinal=1&game_ordinal_through=3&game_filter_metric_1=triple_doubles&game_filter_minimum_1=1","Find stats");
  await page.getByRole("link",{name:/1 qualifying seasons for Luka/}).click();
  const filteredEvidence = page.getByRole("table",{name:"Seasons & careers results"});
  await filteredEvidence.getByRole("cell",{name:"68",exact:true}).waitFor();
  await page.getByLabel("Game filter 1 metric",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Game filter 1 metric",{exact:true}).inputValue(),"triple_doubles");
  console.log("Verified game context and ordinal ranges, player cohorts, streaks and spans, plus/minus and triple-double filters, and grouped counts.");
  await verifyPublishedSeasons(page,open,find,capture);
  await verifyEventFinder(page,open,invoke,capture);
}

async function verifyPublishedSeasons(page,open,find,capture) {
  const season = {mode:"published",person:"203999",season_from:"2023-24",season_to:"2023-24"};
  const advanced = await find({...season,metric:"ws",conditions:[{metric:"bpm",minimum:10},{metric:"vorp",minimum:10}]});
  assert.deepEqual(advanced.rows.map(row=>[String(row.entity_id),row.games,row.minutes,row.value,row.condition_1,row.condition_2]),
    [["203999",79,2737,17,13.2,10.6]]);
  const rate = await find({...season,metric:"pts_per_100_poss",calculation:"per75"});
  assert.ok(Math.abs(rate.rows[0].value - 28.35) < 1e-8);
  const luka = {mode:"published",person:"Luka Doncic",season_from:"2024-25",season_to:"2024-25",metric:"ws"};
  assert.deepEqual((await find(luka)).rows.map(row=>[row.games,row.value]),[[50,5.9]]);
  assert.deepEqual((await find({...luka,group:"team_season"})).rows.map(row=>[row.games,row.value]),[[28,3.4],[22,2.5]]);
  assert.deepEqual((await find({...luka,group:"career",season_from:"2023-24"})).rows.map(row=>[row.games,row.value]),[[120,17.9]]);

  await open("finder/published?run=1&person=203999&season_from=2023-24&season_to=2023-24&metric=pts_per_100_poss&calculation=per75","Find stats");
  const published = page.getByRole("table",{name:"Advanced seasons results"});
  await published.getByRole("columnheader",{name:"Points per 75 team possessions"}).waitFor();
  await published.getByRole("cell",{name:"28.35",exact:true}).waitFor();
  await published.getByRole("link",{name:"Nikola Jokić",exact:true}).waitFor();
  await capture("advanced-seasons");
  console.log("Verified published advanced season ranks, possession rates, and traded-player season and stint rows.");
}
