import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState, type MouseEvent } from "react";
import { dateLabel, display, href, request, str, timestampLabel, useQuery, type Row } from "./api";
import { downloadAtlasFile } from "./output-files";
import { addDates, easternDate, ScoreAlertSettings } from "./score-alerts";
import { followFilters, followKey, toggleFollow, updateScorePreferences, useScorePreferences, useSpoilerControl, type FollowKind } from "./score-preferences";
import { ErrorBox, Notice, Panel, Pending } from "./ui";
import "./scoreboard.css";

export { useSpoilerControl } from "./score-preferences";
export { useScoreAlerts, useScoreAlertsEnabled } from "./score-alerts";

type ScoreboardProps = { id: string; generation: string; parameters: URLSearchParams };
type Board = { games: Row[]; freshness?: Row };
type Broadcast = { network: string; locale?: string; channel?: string; type?: string };
type LiveSample = { game_id: string; status: string; observed_at: string; stale: boolean; clock?: string; period?: number;
  home_score?: number; away_score?: number; broadcasts: Broadcast[] };
type LiveFeed = { mode: "unconfigured" | "sportradar" | "replay"; unavailable: boolean; samples: LiveSample[] };

const statuses: Record<string, string> = {
  scheduled: "Scheduled", pending: "Awaiting published result", final: "Published final",
  unavailable: "Result unavailable", in_progress: "In progress", halftime: "Halftime", tbd: "Time to be announced",
  postponed: "Postponed", delayed: "Delayed", cancelled: "Cancelled",
};

export function FollowButton({ kind, id, label }: { kind: FollowKind; id: string; label: string }) {
  const { following } = useScorePreferences();
  const active = following.some(item => item.kind === kind && item.id === id);
  if (!id) return null;
  return <button type="button" className="control" aria-pressed={active} aria-label={`${active ? "Unfollow" : "Follow"} ${label}`}
    onClick={() => toggleFollow(kind, id, label)}>{active ? "Following" : "Follow"}</button>;
}

function validDate(raw: string | null) {
  return !!raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && Number.isFinite(Date.parse(raw)) && addDates(raw, 0) === raw;
}

function useLiveScores(enabled: boolean, date: string, generation?: string) {
  const [feed, setFeed] = useState<LiveFeed>();
  useEffect(() => {
    setFeed(undefined);
    if (!enabled || !generation) return;
    let stopped = false;
    let timer = 0;
    const poll = async () => {
      let again = true;
      try {
        const result = await request<LiveFeed>({ action: "feature", area: "scoreboard", query: { kind: "live", date }, generation });
        if (!stopped) setFeed(result);
        const today = easternDate();
        again = result.mode === "replay" || result.mode === "sportradar" && (date === today || date === addDates(today, -1));
      } catch {
        if (!stopped) setFeed(previous => previous ? { ...previous, unavailable: true,
          samples: previous.samples.map(sample => ({ ...sample, stale: true })) } : { mode: "unconfigured", unavailable: true, samples: [] });
      } finally {
        if (!stopped && again) timer = window.setTimeout(poll, 15_000);
      }
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [enabled, date, generation]);
  return enabled ? feed : undefined;
}

export function Scoreboard({ id, generation, parameters }: ScoreboardProps) {
  const today = easternDate();
  const dateParameter = parameters.get("date");
  const date = validDate(dateParameter) ? dateParameter! : today;
  const view = id === "following" ? "following" : id === "alerts" ? "alerts" : "board";
  const league = parameters.get("league") ?? "";
  const team = parameters.get("team") ?? "";
  const status = parameters.get("status") ?? "";
  const { following, live } = useScorePreferences();
  const spoilers = useSpoilerControl();
  const [teamInput, setTeamInput] = useState(team);
  const [calendarEnd, setCalendarEnd] = useState("");
  const [calendarMessage, setCalendarMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => { setTeamInput(team); }, [team]);
  useEffect(() => { setCalendarEnd(""); }, [date]);
  useEffect(() => { setCalendarMessage(""); }, [date, league, team, view]);
  const board = useQuery<Board>(view === "board" ? { action: "feature", area: "scoreboard", query: { kind: "board", date, league, team } }
    : view === "following" && following.length ? { action: "feature", area: "scoreboard", query: {
      kind: "following", date: addDates(date, -7), end: addDates(date, 14), follows: followFilters(following),
    } } : null, generation);
  const feed = useLiveScores(live && view === "board" && (!league || league === "NBA"), date, generation);
  const samples = new Map((feed?.samples ?? []).map(sample => [sample.game_id, sample]));
  const update = (updates: Record<string, string>) => { window.location.hash = href("scoreboard", id, { ...Object.fromEntries(parameters), ...updates }); };
  const cards = (board.data?.games ?? []).filter(row => {
    const gameId = str(row, "game_id");
    const sample = samples.get(gameId);
    const hidden = spoilers.hidden(gameId);
    if (!status || hidden) return true;
    const current = row.warehouse_status === "final" ? "final" : sample && !sample.stale ? sample.status : str(row, "warehouse_status");
    return status === "live" ? ["in_progress", "halftime"].includes(current) : current === status;
  });
  const groupDates = [...new Set(cards.map(row => str(row, "game_date")))];

  async function exportSchedule() {
    setCalendarMessage("");
    setExporting(true);
    try {
      const end = calendarEnd || date;
      const result = await request<Board>({ action: "feature", area: "scoreboard", generation,
        query: { kind: "board", date, end, league, team } });
      setCalendarMessage(await exportCalendar(result.games, `basketball-atlas-${date}-schedule`));
    } catch (error) { setCalendarMessage(String(error)); }
    finally { setExporting(false); }
  }

  return <>
    <div className="headline"><div><h1>{view === "following" ? "Following" : view === "alerts" ? "Alerts" : "Scoreboard"}</h1></div>
      <label className="control score-checkbox"><input type="checkbox" checked={spoilers.hideScores}
        onChange={event => spoilers.setHideScores(event.target.checked)}/> Hide scores</label></div>
    <nav className="filters score-nav" aria-label="Scoreboard views">
      <a className="control" aria-current={view === "board" ? "page" : undefined} href={href("scoreboard", undefined, { date })}>Games by date</a>
      <a className="control" aria-current={view === "following" ? "page" : undefined} href={href("scoreboard", "following", { date })}>Following</a>
      <a className="control" aria-current={view === "alerts" ? "page" : undefined} href={href("scoreboard", "alerts")}>Alerts</a>
    </nav>
    {view === "alerts" ? <ScoreAlertSettings/> : <>
      <Panel title="Schedule">
        <div className="score-controls filters">
          <button type="button" className="control" onClick={() => update({ date: addDates(date, -1) })}>Previous day</button>
          <label>Game date<input type="date" className="control" value={date} onChange={event => { if (validDate(event.target.value)) update({ date: event.target.value }); }}/></label>
          <button type="button" className="control" onClick={() => update({ date: addDates(date, 1) })}>Next day</button>
          <button type="button" className="control" onClick={() => update({ date: today })}>Today</button>
          {view === "board" && <>
            <label>League<select className="control" value={league} onChange={event => update({ league: event.target.value })}>
              <option value="">All leagues</option><option>NBA</option><option>BAA</option><option>ABA</option></select></label>
            <form className="score-controls filters" onSubmit={event => { event.preventDefault(); update({ team: teamInput.trim() }); }}>
              <label>Team name or abbreviation<input className="control" type="search" maxLength={80} value={teamInput} onChange={event => setTeamInput(event.target.value)}/></label>
              <button className="control" type="submit">Filter</button>
            </form>
            {!spoilers.hideScores && <label>Status<select className="control" value={status} onChange={event => update({ status: event.target.value })}>
              <option value="">All games</option><option value="final">Published final</option><option value="scheduled">Scheduled</option>
              <option value="pending">Awaiting published result</option><option value="live">In progress</option></select></label>}
            {league && <FollowButton kind="league" id={league} label={league}/>}
            {(!league || league === "NBA") && <label className="score-checkbox"><input type="checkbox" checked={live}
              onChange={event => updateScorePreferences(previous => ({ ...previous, live: event.target.checked }))}/> Enable NBA live feed</label>}
          </>}
        </div>
        {view === "board" && <>
          <div className="score-controls filters">
            <label>Calendar export through<input className="control" type="date" min={date} max={addDates(date, 62)} value={calendarEnd || date}
              onChange={event => setCalendarEnd(event.target.value)}/></label>
            <button className="control" type="button" disabled={exporting} onClick={() => void exportSchedule()}>Export calendar</button>
            <OfficialLink url="https://www.nba.com/calendar">Subscribe to an official NBA calendar</OfficialLink>
          </div>
          {calendarMessage && <p className="panel-caption" role="status">{calendarMessage}</p>}
          {board.data?.freshness && <p className="panel-caption">Results published through {dateLabel(str(board.data.freshness,"completed_through"))} · NBA schedule captured {timestampLabel(str(board.data.freshness,"schedule_observed_at"))}</p>}
          {feed?.unavailable && <Notice>Live provider unavailable. The local warehouse remains available.</Notice>}
          {feed?.mode === "unconfigured" && !feed.unavailable && <Notice>Live feed needs a configured Sportradar account or a local replay file.</Notice>}
          {feed?.mode === "replay" && <p className="panel-caption">Recorded replay source</p>}
          {feed?.mode === "sportradar" && !feed.samples.length && !feed.unavailable && <p className="panel-caption">No mapped NBA feed responses for this date.</p>}
        </>}
      </Panel>
      {view === "following" && following.length > 0 && <Panel title="Following list"><div className="score-following-list">{following.map(item => <div key={followKey(item.kind, item.id)}>
        <span>{item.label}</span><FollowButton kind={item.kind} id={item.id} label={item.label}/></div>)}</div></Panel>}
      {board.error ? <ErrorBox text={board.error}/> : !following.length && view === "following" ? <Notice>Follow a game, team, player or league to see it here.</Notice> : !board.data ? <Pending/> :
        groupDates.length ? groupDates.map(group => <Panel key={group} title={dateLabel(group)}>
          <div className="score-fixtures">{cards.filter(game => game.game_date === group).map(game => <ScoreCard key={str(game, "game_id")} game={game}
            sample={samples.get(str(game, "game_id"))} mode={feed?.mode} hidden={spoilers.hidden(str(game, "game_id"))}/>)}</div>
        </Panel>) : <Notice>No games for this selection.</Notice>}
    </>}
  </>;
}

function ScoreCard({ game, sample, mode, hidden }: { game: Row; sample?: LiveSample; mode?: LiveFeed["mode"]; hidden: boolean }) {
  const id = str(game, "game_id");
  const title = `${str(game, "away_name")} at ${str(game, "home_name")}`;
  const archive = game.warehouse_status === "final";
  const provider = archive ? undefined : sample;
  const providerLabel = mode === "replay" ? "Recorded replay" : "Sportradar";
  const state = archive ? "final" : provider?.status ?? str(game,"warehouse_status");
  const statusLabel = provider?.status === "final" ? "Provider final · awaiting warehouse release" : statuses[state] ?? state;
  const score = archive ? [game.away_score,game.home_score] : provider ? [provider.away_score,provider.home_score] : [];
  const canReveal = !hidden && score.every(value => value != null) && score.length === 2;
  const beforeTip = game.league === "NBA";
  const evidence = Array.isArray(game.follow_matches) ? game.follow_matches.filter(match => typeof match === "string").join(", ") : "";
  return <article className="score-fixture-card">
    <div className="score-fixture-main">
      <a className="text-link" href={href(archive || !beforeTip ? "game" : "replay",id)}>{title}</a>
      <span>{str(game,"league")} {game.tipoff_at ? `· Published tip ${timestampLabel(str(game,"tipoff_at"))}` : ""}</span>
      {evidence && <small>Following · {evidence}</small>}
    </div>
    <div className="score-fixture-result">
      {canReveal && <strong>{display(score[0])}–{display(score[1])}</strong>}
      <span>{hidden ? "Scores hidden" : `${statusLabel}${provider?.stale ? " · Stale" : ""}`}</span>
      {!hidden && provider && <small>{[provider.period ? `Period ${provider.period}` : "", provider.clock, providerLabel,
        timestampLabel(provider.observed_at)].filter(Boolean).join(" · ")}</small>}
    </div>
    <div className="score-fixture-actions">
      <FollowButton kind="game" id={id} label={title}/>
      {beforeTip && <a className="text-link" href={href("replay",id)}>Before Tip</a>}
      <ScheduleGameTools fixture={game} broadcasts={provider?.broadcasts}/>
    </div>
  </article>;
}

function OfficialLink({ url, children }: { url: string; children: string }) {
  const [error,setError] = useState("");
  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!isTauri()) return;
    event.preventDefault();
    setError("");
    void invoke("atlas_open_official", { url }).catch(() => setError("Could not open the official NBA page."));
  }
  return <><a className="text-link" href={url} target="_blank" rel="noreferrer" onClick={open}>{children}</a>{error && <span role="status">{error}</span>}</>;
}

export function ScheduleGameTools({ fixture, broadcasts }: { fixture: Row; broadcasts?: Broadcast[] }) {
  const [message, setMessage] = useState("");
  const id = str(fixture,"game_id");
  const date = str(fixture,"game_date");
  const league = str(fixture,"league","NBA");
  const knownTip = calendarTip(fixture) !== undefined;
  const watch = league === "NBA" && /^\d{10}$/.test(id) && validDate(date) && date >= easternDate() && !!fixture.fixture_observed_at && fixture.warehouse_status !== "final";
  return <>
    {knownTip && <button type="button" className="control" onClick={() => void exportCalendar([fixture],`basketball-atlas-${str(fixture,"game_id")}`)
      .then(setMessage, error => setMessage(String(error)))}>Add to calendar</button>}
    {watch && <OfficialLink url={`https://www.nba.com/game/${id}`}>Where to watch</OfficialLink>}
    {broadcasts?.length ? <span className="score-broadcasts">{broadcasts.map((broadcast,index) => <span key={index}>
      {[broadcast.network,broadcast.locale,broadcast.channel,broadcast.type].filter(Boolean).join(" · ")}</span>)}</span> : null}
    {message && <small role="status">{message}</small>}
  </>;
}

function calendarTip(game: Row) {
  const raw = str(game,"tipoff_at",str(game,"published_tip"));
  // DuckDB's projected timestamps can end in -05; they still carry an explicit offset.
  const timestamp = raw.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
  const parsed = Date.parse(timestamp);
  if (!game.fixture_observed_at || !/(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) || !Number.isFinite(parsed)) return undefined;
  return new Date(parsed);
}

const escapeText = (value: string) => value.replace(/\\/g,"\\\\").replace(/\r\n|\r|\n/g,"\\n").replace(/[;,]/g, character => `\\${character}`);
const calendarTime = (date: Date) => date.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/, "Z");
const encoder = new TextEncoder();

function foldLine(line: string) {
  let count = 0;
  let folded = "";
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (count + bytes > 75) { folded += "\r\n "; count = 1; }
    folded += character;
    count += bytes;
  }
  return folded;
}

export function calendarContent(games: Row[], stamp = new Date()) {
  const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Basketball Atlas//Published schedule//EN","CALSCALE:GREGORIAN"];
  let count = 0;
  const seen = new Set<string>();
  for (const game of games) {
    const id = str(game,"game_id");
    const tip = calendarTip(game);
    if (!id || !tip || seen.has(id)) continue;
    seen.add(id);
    count++;
    const matchup = `${str(game,"away_name")} at ${str(game,"home_name")}`;
    lines.push("BEGIN:VEVENT",`UID:${escapeText(`${id}@basketball-atlas.local`)}`,`DTSTAMP:${calendarTime(stamp)}`,`DTSTART:${calendarTime(tip)}`,
      `SUMMARY:${escapeText(matchup)}`,`DESCRIPTION:${escapeText(`Published schedule · ${str(game,"fixture_source","NBA warehouse")} · captured ${timestampLabel(str(game,"fixture_observed_at"))}`)}`,"END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return { text: lines.map(foldLine).join("\r\n") + "\r\n", count, skipped: games.length - count };
}

async function exportCalendar(games: Row[], filename: string) {
  const calendar = calendarContent(games);
  const skipped = calendar.skipped ? ` ${calendar.skipped} skipped without a verified distinct tip.` : "";
  if (!calendar.count) return `No known tips to export.${skipped}`;
  const name = await downloadAtlasFile(filename,"ics",calendar.text);
  return `${calendar.count} game${calendar.count === 1 ? "" : "s"} exported to ${name}.${skipped}`;
}
