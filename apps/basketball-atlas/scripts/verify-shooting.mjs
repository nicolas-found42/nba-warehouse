import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const temp = await mkdtemp(join(tmpdir(), "atlas-shooting-"));
const backend = spawn(join(root,"src-tauri/target/debug/basketball-atlas"), ["--headless-api"], {
  env: {...process.env, ATLAS_TEST_CACHE: temp, DYLD_LIBRARY_PATH: join(root,"src-tauri/vendor")},
  stdio: ["pipe","pipe","inherit"],
});
const responses = createInterface({input:backend.stdout});
const pending = [];
responses.on("line",line=>{
  const { Ok, Err } = JSON.parse(line);
  const call = pending.shift();
  assert(call);
  if(Err)call.reject(new Error(Err));
  else call.resolve(Ok);
});
backend.on("error",error=>pending.splice(0).forEach(call=>call.reject(error)));
const exited = new Promise(resolve=>backend.on("exit",code=>{
  pending.splice(0).forEach(call=>call.reject(new Error(`Atlas API exited (${code})`)));
  resolve();
}));
const api = input => new Promise((resolve,reject)=>{
  pending.push({resolve,reject});
  backend.stdin.write(JSON.stringify(input)+"\n");
});
const shots = query => api({action:"feature",area:"shooting",query});
const add = (rows, field) => rows.reduce((total,row)=>total+row[field],0);
const scoped = { source: "nba_shot_chart", league: "NBA", season: "2026-27", game_id: "0022600294" };
const dataFile = (name,data) => ({name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
let browser;
try {
  await api({action:"release",refresh:false});
  const nba = await shots({...scoped,operation:"summary"});
  const espn = await shots({...scoped,operation:"summary",source:"espn_pbp"});
  assert.equal(nba.overview.attempts,179);
  assert.equal(espn.overview.attempts,179);
  assert.equal(nba.overview.located,175);
  assert.equal(espn.overview.located,0);
  assert.equal(add(nba.cells,"attempts"),nba.overview.plotted);
  assert.equal(add(nba.zones,"attempts"),nba.overview.attempts);
  assert.equal(add(nba.distances,"attempts"),nba.overview.attempts);
  const midDistance = await shots({...scoped,operation:"evidence",distance_band:3});
  assert(midDistance.rows.length > 0 && midDistance.rows.every(row=>row.distance_band===3));
  assert.equal(add(nba.zones,"makes"),87);
  assert.equal(nba.zones.find(row=>row.zone==="unlocated").attempts,4);
  const cell = nba.cells[0];
  const sample = await shots({...scoped,operation:"evidence",cell_x:cell.cell_x,cell_y:cell.cell_y});
  assert.equal(sample.rows.length,cell.attempts);
  sample.rows.forEach(row=>{
    assert.equal(row.game_id,scoped.game_id);
    assert.equal(Math.min(19,Math.floor((row.x_tenths_of_foot+250)/25)),cell.cell_x);
    assert.equal(Math.floor((row.y_tenths_of_foot+51)/25),cell.cell_y);
  });
  const dunks = await shots({...scoped,operation:"evidence",action_text:"dunk"});
  assert(dunks.rows.length>0&&dunks.rows.every(row=>/dunk/i.test(row.source_action)));
  const corners = await shots({...scoped,operation:"evidence",zone:"left_corner_three"});
  assert(corners.rows.length>0);
  assert(corners.rows.every(row=>row.shot_value===3&&row.x_tenths_of_foot<=-220&&row.y_tenths_of_foot<=89));
  const teams = await shots({operation:"tracking",game_id:scoped.game_id});
  const profile = await shots({...scoped,operation:"summary",team_id:Number(teams.game.home_team_id),baseline:"opponent"});
  assert.equal(profile.overview.attempts + profile.baseline.overview.attempts,179);
  const context = await shots({...scoped,season:"2025-26",game_id:"0022500001",operation:"evidence",score_context:true});
  assert.equal(context.rows.length,29);
  assert(context.rows.every(row=>row.made&&row.prior_home!=null&&row.prior_away!=null));
  assert(context.rows.some(row=>row.prior_home===row.prior_away));
  const clutch = {...scoped,season:"2025-26",game_id:"0022500001",score_mode:"attempt",late_periods:true,margin_max:-1};
  const opportunities = await shots({...clutch,operation:"evidence"});
  assert.equal(opportunities.rows.length,18);
  assert(opportunities.rows.every(row=>row.period>=4&&row.prior_margin<0&&row.prior_margin>=-row.shot_value));
  assert.equal(opportunities.rows.filter(row=>row.period>4).length,12);
  assert(opportunities.rows.some(row=>!row.made&&row.prior_home===row.after_home&&row.prior_away===row.after_away));
  const rankedAll = await shots({...clutch,operation:"rankings"});
  assert.equal(add(rankedAll.rows,"attempts"),opportunities.rows.length);
  const ranked = await shots({...clutch,operation:"rankings",ranking_order:"efg",minimum_attempts:2});
  assert.equal(rankedAll.rows.length,8);
  assert.deepEqual(ranked.rows.map(row=>row.rank),[1,1,1,4,5]);
  assert(ranked.rows.every((row,index)=>row.attempts>=2&&(!index||row.efg<=ranked.rows[index-1].efg)));
  const curry = {source:"nba_shot_chart",league:"NBA",person_id:201939,operation:"summary"};
  const [firstSeason,lastSeason,bothSeasons] = await Promise.all([
    shots({...curry,season:"2023-24"}),shots({...curry,season:"2024-25"}),
    shots({...curry,season:"2023-24",season_end:"2024-25"}),
  ]);
  assert.deepEqual([firstSeason.overview.attempts,lastSeason.overview.attempts],[1521,1468]);
  assert.equal(bothSeasons.overview.attempts,firstSeason.overview.attempts+lastSeason.overview.attempts);
  const expected = await shots({...scoped,operation:"expected",stage:"Regular"});
  assert.equal(expected.first_year,2023);
  assert.equal(expected.last_year,2025);
  assert.equal(add(expected.rows,"attempts"),179);
  assert(expected.rows.every(row=>row.training_attempts>=expected.minimum));
  const split = await shots({operation:"tracking_splits",season:"2025-26",stage:"Regular",entity:"team",measure:"CatchShoot"});
  assert.equal(split.length,30);
  assert(split.every(row=>row.attempts>=row.makes&&row.makes>=row.threes));

  const game = await api({action:"game",id:scoped.game_id});
  const {action_number,period,seconds_remaining} = game.events[0];
  const home = teams.players.find(row=>row.team_id===teams.game.home_team_id).person_id;
  const away = teams.players.find(row=>row.team_id===teams.game.away_team_id).person_id;
  const event = {id:"first",t_ms:0,period,seconds_remaining,action_number,label:"First tracked event"};
  const tracking = {version:1,source:"Synthetic verification fixture",game_id:scoped.game_id,events:[event],frames:[
    {t_ms:0,period,seconds_remaining,event_id:event.id,positions:[{person_id:home,x:24,y:15},{person_id:away,x:27,y:16}],ball:{x:24,y:15,z:7}},
    {t_ms:200,period,seconds_remaining,positions:[{person_id:home,x:22,y:16}],ball:{x:26,y:15}},
    {t_ms:3000,period,seconds_remaining,positions:[{person_id:away,x:21,y:18}]},
  ],metrics:[{group:"Hustle",person_id:home,name:"Deflections",value:4},{group:"Matchups",person_id:home,opponent_id:away,name:"FGA",value:3},
    {group:"Matchups",person_id:away,opponent_id:home,name:"FGA",value:2}]};
  await assert.rejects(shots({operation:"validate_tracking",game_id:"0022500001",data:tracking}),/selected game ID/);
  const environment = process.env.ATLAS_DEV_URL || "http://127.0.0.1:1455";
  browser = await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROME||"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
  const page = await browser.newPage({viewport:{width:1390,height:980}});
  const errors = [];
  page.on("pageerror", error=>errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.exposeFunction("__atlasHeadless",api);
  await page.goto(`${environment}/#shooting/${scoped.game_id}`);
  await page.getByRole("heading",{name:"Zone profile"}).waitFor();
  await page.getByText("175",{exact:true}).first().waitFor();
  const evidence = page.getByRole("table",{name:"Source-scoped shot attempts"});
  await evidence.waitFor();
  assert.equal(await evidence.locator("tbody tr").count(),40);
  await page.getByText("Cell evidence table",{exact:true}).click();
  await page.getByRole("table",{name:"Court cell evidence"}).getByRole("button",{name:/Cell /}).first().click();
  await page.getByRole("heading",{name:"Selected cell"}).waitFor();
  await page.getByRole("button",{name:"Show all attempts"}).click();
  await page.getByLabel("Group attempts by",{exact:true}).selectOption("distance");
  await page.getByRole("table",{name:"Shooting by distance band"}).getByRole("button",{name:"15–19 ft"}).click();
  await page.getByRole("button",{name:"Show all attempts"}).waitFor();
  await page.getByLabel("Source",{exact:true}).selectOption("espn_pbp");
  await page.getByRole("button",{name:"Apply filters"}).click();
  await page.getByText("None of these attempts have valid half-court coordinates.").waitFor();
  await page.getByRole("link",{name:"Expected shooting",exact:true}).click();
  await page.getByRole("heading",{name:"Atlas location baseline v1"}).waitFor();
  const optionalScreenshot=process.env.ATLAS_SHOOTING_SCREENSHOT;
  if(optionalScreenshot) {
    await page.getByLabel("Source",{exact:true}).selectOption("nba_shot_chart");
    await page.getByRole("button",{name:"Apply filters"}).click();
    await page.getByText("179 / 179",{exact:true}).waitFor();
    await page.screenshot({path:optionalScreenshot,fullPage:true});
  }
  await page.getByRole("link",{name:"Context splits",exact:true}).click();
  await page.getByLabel("NBA season",{exact:true}).selectOption("2025-26");
  await page.getByRole("table",{name:"NBA season shooting context"}).waitFor();
  const shotContext = {version:1,source:"Synthetic verification fixture",rows:[
    {season:"2025-26",stage:"Regular",person_id:home,dimension:"defender",bucket:"4–6 ft",makes:4,attempts:10,threes:1},
    {season:"2025-26",stage:"Regular",person_id:away,dimension:"defender",makes:0,attempts:0},
  ]};
  await page.getByLabel("Import shot context JSON",{exact:true}).setInputFiles(dataFile("shot-context.json",shotContext));
  await page.getByRole("table",{name:"Imported shooting context"}).getByText("4–6 ft").waitFor();
  await page.getByRole("table",{name:"Imported shooting context"}).getByText("Unreported").waitFor();
  await page.getByLabel("Breakdown",{exact:true}).selectOption("shot_clock");
  await page.getByText("The imported file has no rows for this season, stage and breakdown.").waitFor();
  await page.getByRole("link",{name:"Optical tracking",exact:true}).click();
  await page.getByText("No tracking source has been imported for this game.").waitFor();
  const picker = page.getByLabel("Import game tracking JSON",{exact:true});
  await picker.setInputFiles(dataFile("bad.json",{...tracking,version:2}));
  await page.getByRole("alert").getByText(/version 1/).waitFor();
  await picker.setInputFiles(dataFile("good.json",tracking));
  await page.getByRole("heading",{name:"Court playback"}).waitFor();
  await page.getByRole("button",{name:"Play",exact:true}).click();
  await page.getByRole("heading",{name:"Tracking gap"}).waitFor();
  await page.getByRole("button",{name:"Pause",exact:true}).click();
  await page.getByText("Provider event timeline").click();
  await page.getByRole("button",{name:"First tracked event",exact:true}).click();
  await page.getByRole("link",{name:`Action ${action_number}`,exact:true}).waitFor();
  await page.getByLabel("Group",{exact:true}).selectOption("Matchups");
  assert.equal(await page.getByRole("table",{name:"Imported game tracking metrics"}).locator("tbody tr").count(),2);
  await page.reload();
  await page.getByRole("heading",{name:"Court playback"}).waitFor();
  await page.goto(`${environment}/#game/${scoped.game_id}?tab=Game%20tracking`);
  await page.getByRole("heading",{name:"Court playback"}).waitFor();
  await page.goto(`${environment}/#shooting/0022500001?tab=tracking`);
  await page.getByText("No tracking source has been imported for this game.").waitFor();
  await page.getByRole("link",{name:"Player shot rankings",exact:true}).click();
  await page.getByText("Dates and shot context",{exact:true}).click();
  await page.getByLabel("Period",{exact:true}).selectOption("late");
  await page.getByLabel("Score situation",{exact:true}).selectOption("attempt");
  await page.getByLabel("Maximum pre-shot margin",{exact:true}).fill("-1");
  await page.getByLabel("Minimum attempts",{exact:true}).fill("2");
  await page.getByLabel("Rank by",{exact:true}).selectOption("efg");
  await page.getByRole("button",{name:"Apply filters"}).click();
  await page.getByText("The fourth-quarter and overtime filter uses standard game formats.",{exact:true}).waitFor();
  const leaders = page.getByRole("table",{name:"Player shooting rankings"});
  await leaders.waitFor();
  assert.equal(await leaders.locator("tbody tr").count(),ranked.rows.length);
  await leaders.getByRole("link",{name:"View attempts",exact:true}).first().click();
  await page.getByRole("columnheader",{name:"Pre-shot margin",exact:true}).waitFor();
  await page.goto(`${environment}/#shooting?tab=rankings&season=2023-24&person_id=201939`);
  await page.getByLabel("Through season",{exact:true}).selectOption("2024-25");
  await page.getByRole("button",{name:"Apply filters"}).click();
  await leaders.getByRole("cell",{name:"2,989",exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("Verified source overlap, geometry and zone totals, evidence filters, late-game score context, multi-season totals, player rankings, expected shooting, season context and local tracking playback.");
} finally {
  if (browser) await browser.close();
  backend.stdin.end();
  await exited;
  await rm(temp,{recursive:true,force:true});
}
