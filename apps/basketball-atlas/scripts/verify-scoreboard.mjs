import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const base = process.env.ATLAS_DEV_URL ?? "http://127.0.0.1:1455";
const workspace = await mkdtemp(join(tmpdir(), "atlas-scoreboard-"));
const replay = join(workspace, "live-scores.json");
const target = process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
const historicalId = "0024600001";
const oddsId = "0021800936";
const oddsGameDate = "2019-03-02";

const child = spawn(join(appRoot,"src-tauri/target/debug/basketball-atlas"), ["--headless-api"], {
  stdio:["pipe","pipe","inherit"],
  env:{ ...process.env, ATLAS_WAREHOUSE:process.env.ATLAS_WAREHOUSE ?? resolve(appRoot,"../../data/nba-warehouse.duckdb"),
    ATLAS_TEST_CACHE:workspace, ATLAS_LIVE_SCORES_FILE:replay, DYLD_LIBRARY_PATH:join(appRoot,"src-tauri/target/duckdb-download",target,"v2.0.0") },
});
const pending = [];
const lines = createInterface({ input:child.stdout });
lines.on("line", line => {
  const result = JSON.parse(line);
  const call = pending.shift();
  if ("Err" in result) call.reject(new Error(result.Err));
  else call.resolve(result.Ok);
});
child.on("exit", code => { for (const call of pending.splice(0)) call.reject(new Error(`Query process exited with ${code}.`)); });
function invoke(payload) {
  return new Promise((resolve,reject) => {
    pending.push({resolve,reject});
    child.stdin.write(JSON.stringify(payload) + "\n");
  });
}

const scoreQuery = query => invoke({ action:"feature", area:"scoreboard", query });
let browser;
try {
  const releaseStarted = performance.now();
  await invoke({action:"release",refresh:false});
  console.log(`Opened warehouse release in ${Math.round(performance.now()-releaseStarted)} ms`);
  const archiveStarted = performance.now();
  const archive = await scoreQuery({kind:"board",date:"1946-11-01",league:"BAA"});
  console.log(`BAA date queried in ${Math.round(performance.now()-archiveStarted)} ms`);
  const historic = archive.games.find(game => game.game_id === historicalId);
  assert.ok(historic);
  assert.equal(historic.warehouse_status,"final");
  assert.equal((await scoreQuery({kind:"board",date:"1946-01-01"})).games.length,0);
  const nbaArchive = await scoreQuery({kind:"board",date:oddsGameDate,league:"NBA"});
  assert.ok(nbaArchive.games.some(game => game.game_id === oddsId && game.warehouse_status === "final"));

  const selectionTime = new Date();
  const today = new Intl.DateTimeFormat("sv-SE", {dateStyle:"short",timeZone:"America/New_York"}).format(selectionTime);
  const end = new Date(Date.parse(today) + 62 * 86_400_000).toISOString().slice(0,10);
  const upcoming = await scoreQuery({kind:"board",date:today,end,league:"NBA"});
  assert.equal(new Set(upcoming.games.map(game => game.game_id)).size,upcoming.games.length);
  const candidates = upcoming.games.filter(game => game.warehouse_status === "scheduled" &&
    game.fixture_observed_at && /^\d{10}$/.test(game.game_id) && Date.parse(game.tipoff_at) > Date.now() + 5 * 60_000);
  let scheduled;
  let rosterPlayer;
  for (const game of candidates) {
    const pregame = await invoke({action:"replay",id:game.game_id,cutoff:selectionTime.toISOString()});
    const player = pregame.roster.find(row => row.in_person_dimension && row.person_id);
    if (pregame.fixture?.fixture_observed_at && player) {
      scheduled = game;
      rosterPlayer = String(player.person_id);
      break;
    }
  }
  assert.ok(scheduled,`No upcoming NBA game with a published tip at least five minutes away and a linked roster player from ${today} through ${end} ET.`);
  const {game_id:scheduledId,game_date:date,tipoff_at:tipoff} = scheduled;
  const matchTitle = `${scheduled.away_name} at ${scheduled.home_name}`;
  console.log(`Selected upcoming fixture ${scheduledId}, ${matchTitle} on ${date} ET.`);
  const byTeam = await scoreQuery({kind:"board",date,league:"NBA",team:scheduled.home_abbr});
  assert.ok(byTeam.games.some(game => game.game_id === scheduledId));
  const followed = await scoreQuery({kind:"following",date,end:date,follows:{teams:[scheduled.home_team_id],games:[scheduledId]}});
  assert.deepEqual(followed.games.find(game => game.game_id === scheduledId).follow_matches,["game","team"]);
  assert.equal(followed.games.filter(game => game.game_id === scheduledId).length,1);

  const oneGame = await invoke({action:"game",id:oddsId});
  const participant = oneGame.players.find(person => person.person_id && person.participation_status === "played");
  assert.ok(participant);
  const playerFeed = await scoreQuery({kind:"following",date:oddsGameDate,end:oddsGameDate,follows:{players:[participant.person_id]}});
  assert.ok(playerFeed.games.some(game => game.game_id === oddsId && game.follow_matches.includes("player appearance")));
  const rosterFollow = await scoreQuery({kind:"following",date,end:date,follows:{players:[rosterPlayer]}});
  assert.ok(rosterFollow.games.some(game => game.game_id === scheduledId && game.follow_matches.includes("published roster")));
  const unresolved = await scoreQuery({kind:"following",date,end:date,follows:{players:["999999999"]}});
  assert.deepEqual(unresolved.games,[]);

  const early = await scoreQuery({kind:"odds",id:oddsId,cutoff:"2019-03-01T00:00:00Z"});
  const late = await scoreQuery({kind:"odds",id:oddsId,cutoff:"2019-03-02T23:00:00Z"});
  assert.equal(early.rows.length,0);
  assert.ok(late.rows.length > 0 && late.rows.every(row => Date.parse(row.observed_at) <= Date.parse("2019-03-02T23:00:00Z")));
  assert.equal((await scoreQuery({kind:"odds",id:"0029999999",cutoff:"2019-03-02T23:00:00Z"})).rows.length,0);

  const sample = (status, time, score) => ({ game_id:scheduledId, status, observed_at:new Date(Date.now()+time).toISOString(),
    home_score:score, away_score:20, period:2, clock:"06:15", broadcasts:[{network:"NBA TV", locale:"National"}] });
  await writeFile(replay,JSON.stringify([sample("inprogress",-180_000,25)]));
  let live = await scoreQuery({kind:"live",date});
  assert.equal(live.mode,"replay");
  assert.equal(live.samples[0].stale,true);
  await writeFile(replay,JSON.stringify([sample("inprogress",-2_000,37),sample("inprogress",-3_000,25)]));
  live = await scoreQuery({kind:"live",date});
  assert.equal(live.samples[0].status,"in_progress");
  assert.equal(live.samples[0].home_score,37);
  assert.equal(live.samples[0].stale,false);
  await writeFile(replay,JSON.stringify([sample("complete",-1_000,98)]));
  live = await scoreQuery({kind:"live",date});
  assert.equal(live.samples[0].status,"final");
  const stillArchive = await scoreQuery({kind:"board",date});
  assert.notEqual(stillArchive.games.find(game => game.game_id === scheduledId).warehouse_status,"final");
  console.log("Verified date/league/team board, deduplication, followed player evidence, cutoff bounds and live replay transitions.");

  browser = await chromium.launch({ executablePath:process.env.ATLAS_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless:true });
  const page = await browser.newPage({ viewport:{width:1280,height:900}, acceptDownloads:true });
  let alertFixture;
  page.setDefaultTimeout(30_000);
  await page.exposeFunction("__atlasHeadless", command => command.query?.kind === "alerts" && alertFixture ? alertFixture : invoke(command));
  const errors = [];
  page.on("pageerror",error => errors.push(error.message));
  await page.goto(`${base}/#scoreboard?date=${date}&league=NBA`);
  const card = page.locator(".score-fixture-card").filter({hasText:matchTitle});
  await card.getByRole("link",{name:"Before Tip"}).waitFor();
  assert.equal(await card.getByRole("link",{name:"Where to watch"}).getAttribute("href"),`https://www.nba.com/game/${scheduledId}`);
  const download = page.waitForEvent("download");
  await card.getByRole("button",{name:"Add to calendar"}).click();
  const file = await readFile(await (await download).path(),"utf8");
  const calendarLines = file.split("\r\n");
  const calendarStart = new Date(tipoff).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
  assert.deepEqual(calendarLines.filter(line => line.startsWith("UID:")),[`UID:${scheduledId}@basketball-atlas.local`]);
  assert.deepEqual(calendarLines.filter(line => line.startsWith("DTSTART:")),[`DTSTART:${calendarStart}`]);
  await page.getByRole("checkbox",{name:"Enable NBA live feed"}).check();
  await card.getByText("Provider final · awaiting warehouse release",{exact:true}).waitFor();
  assert.match(await card.innerText(),/NBA TV · National/);
  await page.getByRole("checkbox",{name:"Enable NBA live feed"}).uncheck();
  await card.getByRole("button",{name:`Follow ${matchTitle}`}).click();
  await page.getByRole("link",{name:"Following",exact:true}).click();
  await page.locator(".score-fixture-card").getByText(matchTitle,{exact:true}).waitFor();
  await page.reload();
  const followedCard = page.locator(".score-fixture-card").getByText(matchTitle,{exact:true});
  await followedCard.waitFor();
  assert.equal(await followedCard.count(),1);

  await page.goto(`${base}/#scoreboard?date=1946-11-01&league=BAA`);
  await page.locator(".score-fixture-card").getByText(`${historic.away_name} at ${historic.home_name}`,{exact:true}).waitFor();
  await page.getByRole("checkbox",{name:"Hide scores"}).check();
  assert.equal(await page.locator(".score-fixture-result strong").count(),0);
  await page.getByRole("link",{name:`${historic.away_name} at ${historic.home_name}`,exact:true}).click();
  const reveal = page.getByRole("button",{name:"Reveal this game"});
  await reveal.waitFor();
  assert.equal(await page.locator(".scoreboard-numbers").count(),0);
  await reveal.click();
  await page.locator(".scoreboard-numbers").waitFor();
  assert.match(await page.locator(".scoreboard-numbers").innerText(),new RegExp(String(historic.home_score)));
  await page.reload();
  await reveal.waitFor();

  await page.goto(`${base}/#replay/${oddsId}?cutoff=2019-03-01T00%3A00%3A00Z&compare=2019-03-02T23%3A00%3A00Z`);
  const odds = page.getByRole("table",{name:"Point-in-time pregame odds"});
  await odds.getByRole("columnheader",{name:"Comparison cutoff"}).waitFor();
  assert.match(await odds.innerText(),/Unavailable/);
  await page.goto(`${base}/#replay/${scheduledId}`);
  await page.waitForURL(/cutoff=/);

  const controlled = await page.evaluate(async () => {
    const { calculateScoreAlerts } = await import("/src/score-alerts.tsx");
    const { calendarContent } = await import("/src/scoreboard.tsx");
    const now = Date.parse("2026-11-27T23:00:00Z");
    const base = { hideScores:true, delivered:[], alerts:{tip:true,final:true,availability:true}, following:[{kind:"game",id:"game",alerts:{}}],
      observation:{ finals:[], through:"2026-11-25", availability:{"game:10:100":"Questionable:prior"} } };
    const game = { game_id:"game", away_name:"Away", home_name:"Home", follow_entities:["game:game"],game_date:"2026-11-27",
      tipoff_at:"2026-11-27T23:10:00Z", fixture_observed_at:"2026-11-27T21:00:00Z", warehouse_status:"scheduled" };
    const available = [{game_id:"game",team_id:"10",person_id:"100",status:"Out",report_time:"2026-11-27T22:45:00Z"}];
    const first = calculateScoreAlerts({games:[game],availability:available,freshness:{completed_through:"2026-11-26"}},base,now);
    const again = calculateScoreAlerts({games:[{...game,warehouse_status:"final"}],availability:available},
      {...base,observation:first.observation,delivered:first.alerts.map(event => event.key)},now + 180_000);
    const old = calculateScoreAlerts({games:[game],availability:[]},base,now + 20*60_000);
    const calendar = calendarContent([
      {...game,game_id:"fall",tipoff_at:"2026-11-27T19:00:00-05:00",away_name:"A, \u00e9".repeat(40)},
      {...game,game_id:"summer",tipoff_at:"2026-06-27T19:00:00-04:00"},
      {...game,game_id:"unknown",tipoff_at:"2026-02-02T00:00:00"},
    ],new Date(now));
    return { first:first.alerts.map(event => event.kind), again:again.alerts.map(event => event.kind), old:old.alerts.length, calendar };
  });
  assert.deepEqual(controlled.first,["tip","availability"]);
  assert.deepEqual(controlled.again,["final"]);
  assert.equal(controlled.old,0);
  assert.equal(controlled.calendar.count,2);
  assert.equal(controlled.calendar.skipped,1);
  assert.match(controlled.calendar.text,/DTSTART:20261128T000000Z\r\n/);
  assert.match(controlled.calendar.text,/DTSTART:20260627T230000Z\r\n/);
  assert.ok(controlled.calendar.text.split("\r\n").every(line => Buffer.byteLength(line) <= 75));

  const now = Date.now();
  alertFixture = {games:[{...scheduled,warehouse_status:"scheduled",follow_entities:[`game:${scheduledId}`],
    tipoff_at:new Date(now+8*60_000).toISOString(),fixture_observed_at:new Date(now-2*60_000).toISOString()}],availability:[],freshness:upcoming.freshness};
  await page.goto(`${base}/#scoreboard/alerts`);
  await page.evaluate(() => {
    window.__atlasTestNotifications = [];
    window.__TAURI_INTERNALS__ = { invoke(command,payload) {
      if (command === "atlas_notification") window.__atlasTestNotifications.push(payload);
      return Promise.reject(new Error("Notifications denied in the verification fixture."));
    } };
  });
  await page.getByRole("checkbox",{name:"Tip in 15 minutes",exact:true}).first().check();
  await page.getByText("System notification unavailable",{exact:true}).waitFor();
  const notification = await page.evaluate(() => window.__atlasTestNotifications);
  assert.deepEqual(notification,[{title:"Tip in 15 minutes",body:matchTitle}]);
  await page.reload();
  await page.getByText("System notification unavailable",{exact:true}).waitFor();
  assert.equal(await page.locator(".score-alert-history li").count(),1);
  assert.deepEqual(errors,[]);
  if (process.env.ATLAS_SCORE_SCREENSHOT) {
    await page.goto(`${base}/#scoreboard?date=${date}&league=NBA`);
    await card.waitFor();
    await page.screenshot({path:process.env.ATLAS_SCORE_SCREENSHOT,fullPage:true});
  }
  console.log("Verified browser following persistence, spoiler reveal, odds comparison, calendar file and controlled alert deduplication.");
} finally {
  await browser?.close();
  child.stdin.end();
  if (child.exitCode === null) await new Promise(resolve => child.once("exit",resolve));
  await rm(workspace,{recursive:true,force:true});
}
