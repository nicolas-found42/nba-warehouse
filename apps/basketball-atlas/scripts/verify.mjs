import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const photos = process.env.ATLAS_SCREENSHOTS || join(homedir(), "Library/Application Support/Basketball Atlas/Development Screenshots");
const binary = join(root,"src-tauri/target/debug/basketball-atlas");
const target = process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
const library = join(root,"src-tauri/target/duckdb-download",target,"v2.0.0");
const base = process.env.ATLAS_DEV_URL || "http://127.0.0.1:1455";
const stage = process.argv[2] ?? "all";
const cache = join(photos,"..","Verify caches");
await mkdir(photos,{recursive:true});
const backend = spawn(binary,["--headless-api"], {
  env:{...process.env,DYLD_LIBRARY_PATH:library,ATLAS_TEST_CACHE:cache},
  stdio:["pipe","pipe","inherit"],
});
const pending = [];
const lines = createInterface({input:backend.stdout});
lines.on("line", line => {
  const response = JSON.parse(line);
  const call = pending.shift();
  if (!call) throw Error("Unexpected Rust response");
  if ("Err" in response) call.reject(new Error(response.Err));
  else call.resolve(response.Ok);
});
function fail(error) {
  for (const call of pending.splice(0)) call.reject(error);
}
backend.on("error",fail);
backend.on("exit", code => fail(new Error("Rust verifier exited with code " + code)));
function invoke(request) {
  return new Promise((resolve,reject) => {
    pending.push({resolve,reject});
    backend.stdin.write(JSON.stringify(request)+"\n");
  });
}

let browser;
try {
  const release = await invoke({action:"release",refresh:false});
  assert.match(release.generation,/^[a-f\d-]+$/);
  const game = await invoke({action:"game",id:"0042500221"});
  assert.equal(game.events.length,571);
  assert.equal(game.attempts.length,170);
  assert.equal(game.attempts.filter(row=>row.linked_action!=null).length,0);
  if (stage === "all" || stage === "coverage") await verifyData(release);
  browser = await chromium.launch({
    executablePath: process.env.ATLAS_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  const page = await browser.newPage({viewport:{width:1400,height:930},deviceScaleFactor:1});
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on("pageerror",error=>errors.push(error.message));
  await page.exposeFunction("__atlasHeadless",invoke);
  const open = async (route, heading) => {
    await page.goto(base+"/#"+route,{waitUntil:"domcontentloaded"});
    if (heading) await page.getByRole("heading",{name:heading,exact:true}).waitFor();
  };
  const capture = async name => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:join(photos,name+".png"),animations:"disabled"});
    console.log("Captured " + name);
  };
  const warehouseChecks = {
    "query-gaps": async () => (await import("./verify-query-gaps.mjs")).verifyQueryGaps,
    "unit-ranks": async () => (await import("./verify-unit-ranks.mjs")).verifyUnitRanks,
    "schedule-markets": async () => (await import("./verify-schedule-markets.mjs")).verifyScheduleMarkets,
  };
  if (stage === "warehouse-research" || Object.hasOwn(warehouseChecks,stage)) {
    const checks = stage === "warehouse-research" ? Object.values(warehouseChecks) : [warehouseChecks[stage]];
    for (const load of checks) {
      const verify = await load();
      await verify(page,open,invoke);
    }
  } else if (stage === "stathead") {
    const {verifyStathead} = await import("./verify-stathead.mjs");
    await verifyStathead(page,open,invoke,capture);
  } else if (stage === "competitions") {
    const {verifyCompetitions} = await import("./verify-competitions.mjs");
    await verifyCompetitions(page,open,invoke,capture);
  } else if (stage === "features") {
    await verifyFeatureRoutes(page,open,capture);
  } else {
    await open("seasons","Explore seasons");
    await page.getByRole("table",{name:"Regular season standings"}).waitFor();
    await capture("02-seasons");
    if(stage!=="game") {
      await page.getByRole("combobox",{name:"Month"}).selectOption("2026-11");
      await page.getByRole("button",{name:/November 24, 2026, 3 games/}).click();
      await page.getByText("1–3",{exact:true}).waitFor();
      await capture("02b-calendar");
    }
    await open("game/0042500221","Shot chart");
    await page.getByText(/Reported event scores|Verified period checkpoints/).waitFor();
    await capture("03-game-lab");
    await page.getByRole("heading",{name:"Shot chart"}).evaluate(el=>el.scrollIntoView({block:"center"}));
    await capture("03b-court-and-plays");
    const known = game.attempts.find(shot=>shot.geometry_status==="reported" && Math.abs(shot.x_tenths_of_foot)<200 && shot.y_tenths_of_foot>=10 && shot.y_tenths_of_foot<280);
    assert.ok(known);
    const court=page.locator(".court-canvas").first();
    const box=await court.boundingBox();
    await court.click({position:{x:(Number(known.x_tenths_of_foot)+250)*box.width/500,y:(Number(known.y_tenths_of_foot)+51)*box.height/368}});
    await page.getByText("No accepted play link",{exact:true}).waitFor();
    await page.getByRole("combobox",{name:"Phase"}).selectOption("2");
    await page.getByRole("button",{name:"Pin selection"}).click();
    await page.getByRole("heading",{name:"Pinned stretches"}).waitFor();
    await page.getByRole("button",{name:/show \d+ attempts/i}).click();
    await page.getByRole("button",{name:"Details for row 1",exact:true}).first().click();
    await page.getByRole("heading",{name:"Full details"}).waitFor();
    await page.getByRole("button",{name:"Close",exact:true}).click();
    if (stage !== "game") {
      await open("game/0024600001","Score progression");
      assert.equal(await page.getByRole("heading",{name:"Play-by-play"}).count(),0);
      await page.getByRole("link",{name:"Open box score"}).click();
      await page.getByRole("table",{name:"Toronto Huskies player box score"}).waitFor();
      await capture("04-first-baa");
      await open("game/0826700001","Score progression");
      await page.getByRole("link",{name:"Open box score"}).click();
      await page.getByRole("heading",{name:"Team totals"}).waitFor();
      await capture("05-aba");
      await open("replay/0022600267?cutoff=2026-11-18T16%3A00%3A00-05%3A00","Before Tip");
      await page.getByText(/9:30 PM EST/).waitFor();
      await page.getByLabel("Known at (Eastern time)",{exact:true}).fill("2026-11-18T16:00");
      await page.getByLabel("Compare with (optional)",{exact:true}).fill("2026-11-18T14:00");
      await page.getByRole("button",{name:"Rewind",exact:true}).click();
      await page.getByRole("heading",{name:"Golden State Warriors at Dallas Mavericks",exact:true}).nth(1).waitFor();
      await capture("06-before-tip");
      await open("history","League history");
      assert.equal(await page.getByRole("link",{name:"Data catalog",exact:true}).count(),0);
      await page.getByRole("link",{name:"Draft picks",exact:true}).click();
      await page.getByRole("heading",{name:"Draft picks",exact:true}).waitFor();
      await page.getByRole("searchbox",{name:"Draft year",exact:true}).fill("2018");
      await page.getByRole("button",{name:"Find",exact:true}).click();
      await page.getByRole("link",{name:"Shai Gilgeous-Alexander",exact:true}).waitFor();
      await capture("07-draft");
      await open("game/0042500221?tab=Game+sources","Game and venue details");
      await page.getByRole("link",{name:"Verified shot-to-play links",exact:true}).waitFor();
      await capture("07b-game-sources");
      await open("person/76681","Julius Erving");
      await page.getByRole("heading",{name:"Career timeline"}).waitFor();
      await page.getByRole("link",{name:"Virginia Squires",exact:true}).first().waitFor();
      await capture("08-career");
      await page.getByRole("link",{name:"1975-76",exact:true}).first().click();
      await page.getByRole("heading",{name:"Game log",exact:true}).waitFor();
      await page.getByRole("columnheader",{name:"Participation",exact:true}).waitFor();
      await open("person/1628983?tab=Draft+%26+combine","Shai Gilgeous-Alexander");
      await page.getByRole("heading",{name:"Combine measurements"}).waitFor();
      await page.getByRole("link",{name:"Moves & salary",exact:true}).click();
      await page.getByRole("heading",{name:"Reported salary observations"}).waitFor();
      await open("team/1610612751","Brooklyn Nets");
      await page.getByRole("heading",{name:"League and name history"}).waitFor();
      await page.getByText("New Jersey Americans",{exact:true}).first().waitFor();
      await capture("08b-franchise");
      await open("workbench","Compare stats");
      await page.getByText("16.71%",{exact:true}).waitFor();
      await capture("09-workbench");
      await page.getByRole("spinbutton",{name:"X from",exact:true}).fill("2000");
      await page.getByRole("button",{name:"Clear selection",exact:true}).click();
      await page.getByRole("combobox",{name:"Compare season",exact:true}).selectOption("2024-25");
      await page.getByText("2024-25 eligible",{exact:true}).waitFor();
      await open("workbench?mode=matchup","Compare stats");
      await page.getByText("16",{exact:true}).first().waitFor();
      await capture("09b-matchups");
      await page.getByRole("button",{name:"Bookmarks",exact:true}).click();
      await page.getByRole("button",{name:"Save this view",exact:true}).click();
      await page.getByRole("dialog").getByRole("link",{name:"Compare stats",exact:true}).waitFor();
      await page.getByRole("button",{name:"Close",exact:true}).click();
      await page.keyboard.press("Control+k");
      await page.getByRole("searchbox",{name:"Search the archive"}).fill("1946-11-01");
      await page.getByRole("link",{name:/New York Knicks at Toronto Huskies/}).click();
      await page.getByRole("heading",{name:"Score progression"}).waitFor();
      await page.setViewportSize({width:900,height:850});
      await open("game/0042500221","Shot chart");
      await capture("10-narrow");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth), "Narrow UI overflows horizontally");
    }
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  backend.stdin.end();
}

async function verifyFeatureRoutes(page,open,capture) {
  await open("research","Research");
  const research = await page.locator(".history-grid a").evaluateAll(links => links.map(link => link.getAttribute("href")));
  assert.deepEqual(research, ["#finder","#postseason/versus","#shooting","#lineups","#postseason/bracket","#front-office"]);
  await capture("11-research");

  await open("finder/totals?person=1629029&stage=Playoffs&season_from=2023-24&season_to=2023-24","Find stats");
  const totals = page.getByRole("table",{name:"Seasons & careers results"});
  await totals.getByRole("link",{name:/^Luka Don[cč]i[cć]$/}).waitFor();
  assert.equal(await totals.getByRole("cell",{name:"635",exact:true}).count(),1);
  await page.getByRole("button",{name:"Research views",exact:true}).click();
  await page.getByLabel("Preset name").fill("Playoff scoring");
  await page.getByRole("button",{name:"Save current view",exact:true}).click();
  await page.getByText("Saved Playoff scoring.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await capture("12-finder");

  await open("scoreboard?date=1946-11-01&league=BAA","Scoreboard");
  const game = page.getByRole("link",{name:/New York Knicks at Toronto Huskies/});
  await game.waitFor();
  await page.getByRole("button",{name:/Follow New York Knicks at Toronto Huskies/}).click();
  await page.getByRole("link",{name:"Following",exact:true}).click();
  await page.getByRole("heading",{name:"Following list",exact:true}).waitFor();
  await game.waitFor();
  await page.getByRole("button",{name:"Hide scores",exact:true}).click();
  assert.equal(await page.getByText("68–66",{exact:true}).count(),0);
  await game.click();
  await page.getByRole("button",{name:"Reveal this game",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"Score progression",exact:true}).count(),0);
  await page.getByRole("button",{name:"Reveal this game",exact:true}).click();
  await page.getByRole("heading",{name:"Score progression",exact:true}).waitFor();
  await page.getByRole("button",{name:"Hide scores",exact:true}).click();

  await open("front-office/payroll-explorer?teamId=1610612738");
  await page.getByRole("heading",{name:"Team operations",exact:true}).waitFor();
  await open("shooting","Shooting");
  await capture("13-shooting");
  await open("lineups?game=0022301000","Lineup analysis");
  await capture("14-lineups");
  await open("postseason/bracket?league=NBA&year=2023-24");
  await page.getByText(/Boston Celtics/).first().waitFor();
  await capture("15-postseason");
  console.log("Verified Research navigation, real finder totals, saved preset, following, and score reveal");
}

async function verifyData(release) {
  const data = input=>invoke({...input,generation:release.generation});
  const objects=await data({action:"catalog"});
  assert.equal(objects.length,73);
  assert.equal(objects.reduce((count,item)=>count+(item.fields??0),0),729);
  assert.ok(objects.every(item=>item.use));
  const uiRoutes = new Set([...((await readFile(join(root,"src","records.ts"),"utf8")).matchAll(/^  ([a-z0-9_]+): describe\(/gm))].map(match=>match[1]));
  assert.deepEqual([...uiRoutes].sort(),objects.filter(item=>!item.kind.endsWith("macro")).map(item=>item.name).sort());
  assert.deepEqual(objects.reduce((counts,item)=>({...counts,[item.kind]:(counts[item.kind]??0)+1}),{}),
    {Table:50,View:16,"Table macro":3,"Scalar macro":4});
  const cases = {
    injury_name_key:["Luka Dončić"], injury_printed_name_key:["Dončić, Luka"], injury_team_code:["NJN"],
    injury_team_id:["Dallas Mavericks","1610612742","1610612744"],
    injury_report_at:["0022600267","2026-11-18T16:00:00-05:00"],
    pregame_fixture_at:["0022600267","2026-11-18T16:00:00-05:00"],
    roster_at:["0022600267","2026-11-18T16:00:00-05:00"],
  };
  for(const object of objects){
    if(object.kind.endsWith("macro")){
      const rows=await data({action:"evaluate",name:object.name,inputs:cases[object.name]});
      assert.ok(rows.length>0,object.name);
    }else{
      const result=await data({action:"record_page",name:object.name,column:"",filter:"",exact:true,offset:0});
      assert.equal(result.columns.length,object.fields,object.name);
      assert.ok(result.rows.length>0,object.name);
      assert.equal(Object.keys(result.rows[0]).filter(key=>key!=="labels").length,object.fields,object.name);
    }
  }
  console.log("Opened all 66 core relations and executed all seven routines");
  const duplicate=await data({action:"game",id:"0022600294"});
  assert.equal(duplicate.teams.reduce((count,row)=>count+row.fga,0),179);
  assert.equal(duplicate.attempts.filter(row=>row.attempt_source==="espn_pbp").length,179);
  assert.equal(duplicate.attempts.filter(row=>row.attempt_source==="nba_shot_chart").length,179);
  assert.ok(duplicate.events.every(row=>row.reported_home_score===null||row.reported_away_score===null));
  const special=await data({action:"game",id:"0032500011"});
  assert.equal(special.format.overtime_mode,"target_score");
  assert.equal(special.events.filter(row=>row.period===2&&row.seconds_remaining===0).length,13);
  assert.ok(special.attempts.some(row=>row.linked_action!=null));
  const replay=await data({action:"replay",id:"0022600267",cutoff:"2026-11-18T16:00:00-05:00"});
  assert.equal(replay.injuries.length,15);
  assert.equal(replay.fixture.published_tip,"2026-11-18 21:30:00-05");
  assert.ok(replay.injuries.every(row=>!Object.hasOwn(row,"tipoff_at")&&!Object.hasOwn(row,"participation_status")));
  assert.ok(!Object.hasOwn(replay.fixture,"home_score"));
  const future=await data({action:"replay",id:"0022600056",cutoff:"2026-11-25T14:00:00-05:00"});
  assert.equal(future.roster.length,35);
  assert.equal(future.roster.filter(row=>!row.in_person_dimension).length,1);
  const workbench=await data({action:"compare",cohort:{mode:"tracking",year:"2025-26",stage:"Regular",entity:"player",measure:"Passing",
    x:"PASSES_MADE",y:"POTENTIAL_AST",min_sample:25,min_x:500,person:""}});
  assert.equal(Number(workbench.summary.eligible),377);
  assert.equal(workbench.summary.total_y,111290);
  assert.equal(workbench.summary.total_x,665919);
  await assert.rejects(invoke({action:"home",generation:"old-snapshot"}),/generation changed/i);
  console.log("Verified cross-era fixture evidence, source overlap, replay cutoffs, cohort totals and generation isolation");
}
