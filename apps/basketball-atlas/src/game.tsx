import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronUp, Clock3, MapPin, Pin } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { dateLabel, display, href, num, pretty, str, type Row, useQuery } from "./api";
import { historyLink, records } from "./records";
import { Court, drawnAttempts, Rotations, ScoreTrace, type ScorePoint } from "./charts";
import { AdvancedBox, GameProbability, OfficialVideoLink, ScoringRuns, type ScoringPoint } from "./game-analysis";
import { GameTracking } from "./shooting";
import { FollowButton } from "./scoreboard";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, RecordsLink, Table, TeamLink } from "./ui";

export type GameBundle = {
  header: Row; native: Row[]; teams: Row[]; players: Row[]; periods: Row[];
  format: Row | null; overtime: Row | null; edition: Row | null;
  events: Row[]; attempts: Row[]; lineups: Row[]; stints: Row[]; officials: Row[]; inactive: Row[]; coverage: Row[];
  video_actions: number[];
};

const attemptSources: Record<string, string> = {
  nba_shot_chart: "NBA shot chart",
  nba_pbp: "NBA play supplement",
  espn_pbp: "ESPN play-by-play",
};

function phase(period: number, game: GameBundle) {
  const regulation = num(game.format ?? undefined,"regulation_periods") ?? num(game.edition ?? undefined,"regulation_periods") ?? 4;
  if (period > regulation) {
    if (game.format?.overtime_mode === "target_score") return "Target OT";
    return period === regulation + 1 ? "OT" : "OT " + (period - regulation);
  }
  if (game.format?.regulation_mode === "target_score") return "Target score";
  if (regulation === 1) return "Regulation";
  return "Q" + period;
}

function eventClock(row: Row, game: GameBundle) {
  const period = num(row, "period") ?? 1;
  if (phase(period, game) === "Target OT" || game.format?.regulation_mode === "target_score") {
    return "Event " + str(row, "action_number");
  }
  const clock = num(row, "seconds_remaining");
  if (clock == null) return "Unknown time";
  const seconds = clock % 60;
  const shown = clock < 60 ? (Math.floor(seconds * 10) / 10).toFixed(1).padStart(4, "0")
    : String(Math.floor(seconds)).padStart(2, "0");
  return Math.floor(clock / 60) + ":" + shown;
}

function completeScores(game: GameBundle): ScoringPoint[] {
  let previousHome = 0;
  let previousAway = 0;
  const points: ScoringPoint[] = [];
  for (const row of game.events) {
    const period = num(row,"period") ?? 1;
    let home = num(row,"reported_home_score");
    let away = num(row,"reported_away_score");
    if (home == null && away == null) {
      const fieldGoalCouldScore = row.action_kind === "field_goal" && row.shot_made !== false;
      const freeThrowCouldScore = row.action_kind === "free_throw" && !/\bmiss(?:es|ed)?\b/i.test(str(row,"description"));
      if (fieldGoalCouldScore || freeThrowCouldScore) return [];
      home = previousHome;
      away = previousAway;
    }
    if (home == null || away == null || home < previousHome || away < previousAway) return [];
    points.push({
      label: phase(period,game), period, clock: eventClock(row,game),
      home, away, action: Number(row.action_number),
    });
    previousHome = home;
    previousAway = away;
  }
  return previousHome === num(game.header,"home_score") && previousAway === num(game.header,"away_score")
    ? points : [];
}

function scoringMomentsTrace(points: ScoringPoint[], checkpoints: ScorePoint[]) {
  let previous = { home: 0, away: 0, period: 1 };
  for (const point of points) {
    const home = point.home - previous.home;
    const away = point.away - previous.away;
    if (home + away > 4 || home > 0 && away > 0 || point.period > previous.period + 1) return [];
    previous = point;
  }
  const lastInPeriod = new Map(points.map(point => [point.period, point]));
  return checkpoints.every(checkpoint => {
    const last = lastInPeriod.get(checkpoint.period);
    return last?.home === checkpoint.home && last.away === checkpoint.away;
  }) ? points : [];
}

function checkpoints(game: GameBundle, home: string, away: string) {
  const periods = [...new Set(game.periods.map(row => Number(row.period_number)))].sort((a,b) => a-b);
  let homeScore = 0;
  let awayScore = 0;
  const points = periods.flatMap(period => {
    const entries = game.periods.filter(row => Number(row.period_number) === period);
    const homePoints = num(entries.find(row => str(row,"team_id") === home),"points");
    const awayPoints = num(entries.find(row => str(row,"team_id") === away),"points");
    if (homePoints == null || awayPoints == null) return [];
    homeScore += homePoints;
    awayScore += awayPoints;
    return [{ label: phase(period,game), period, home: homeScore, away: awayScore }];
  });
  return points.length === periods.length ? points : [];
}

const labels = ["Overview","Box score","Scoring runs","Probability","Lineups & crew","Game tracking","Game sources"];
const boxModes = ["Traditional","Advanced","Four Factors","Scoring"] as const;
type GameRange = [number, number];
type GameSelection = { period: string; team: string; player: string; source: string; range: GameRange };
const wholeRange: GameRange = [0,100];

function validRange(values: unknown): values is GameRange {
  return Array.isArray(values) && values.length === 2
    && values.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100)
    && values[0] <= values[1];
}

function readRange(value: string | null): GameRange {
  if (!value || !/^\d{1,3}(?:\.\d{1,16})?[-,]\d{1,3}(?:\.\d{1,16})?$/.test(value)) return wholeRange;
  const values = value.split(/[-,]/).map(Number);
  return validRange(values) ? values : wholeRange;
}

function readMarks(value: string | null): GameSelection[] {
  if (!value || value.length > 560) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-2).filter((mark): mark is GameSelection =>
      mark && typeof mark === "object" && validRange(mark.range)
      && typeof mark.period === "string" && /^\d{0,3}$/.test(mark.period)
      && typeof mark.team === "string" && /^\d{0,20}$/.test(mark.team)
      && typeof mark.player === "string" && /^\d{0,20}$/.test(mark.player)
      && typeof mark.source === "string" && /^[a-z_]{0,28}$/.test(mark.source)
    );
  } catch {
    return [];
  }
}

function linkedEvent(attempt: Row) {
  return num(attempt,"linked_action") ?? (attempt.attempt_source !== "nba_shot_chart" ? num(attempt,"action_number") : null);
}

function resolveSelection(game: GameBundle, selection: GameSelection) {
  const { period, team, player, source, range } = selection;
  const inPeriod = (row: Row) => !period || str(row,"period") === period;
  const inScope = (row: Row) => (!team || str(row,"team_id") === team) && (!player || str(row,"person_id") === player);
  const allInPhase = game.events.filter(inPeriod);
  const narrowed = range[0] > 0 || range[1] < 100;
  const last = Math.max(0, allInPhase.length - 1);
  const start = Math.floor(last * range[0] / 100 + 1e-8);
  const end = Math.ceil(last * range[1] / 100 - 1e-8);
  const allowedEvents = narrowed ? allInPhase.slice(start,end + 1) : allInPhase;
  const allowedActions = new Set(allowedEvents.map(row => num(row,"action_number")));
  const attempts = game.attempts.filter(row => {
    if (row.attempt_source !== source || !inPeriod(row) || !inScope(row)) return false;
    if (!narrowed) return true;
    const linked = linkedEvent(row);
    if (linked != null) return allowedActions.has(linked);
    if (!period || game.format?.regulation_mode === "target_score" || phase(Number(period),game) === "Target OT") return false;
    const clock = num(row,"seconds_remaining");
    const firstClock = num(allInPhase[start],"seconds_remaining");
    const lastClock = num(allInPhase[end],"seconds_remaining");
    return clock != null && firstClock != null && lastClock != null && clock <= firstClock && clock >= lastClock;
  });
  return { allInPhase, events: allowedEvents.filter(inScope), attempts };
}

function rangeLabel(range: GameRange) {
  return range.map(value => Number(value.toFixed(1))).join("–") + "%";
}

export function GameView({ id, generation, parameters }: { id: string; generation: string; parameters: URLSearchParams }) {
  const game = useQuery<GameBundle>({action:"game",id},generation);
  if (game.error) return <ErrorBox text={game.error} />;
  if (!game.data) return <Pending />;
  return <GameDetail key={id + generation} id={id} game={game.data} parameters={parameters} generation={generation} />;
}

function GameDetail({ id, game, parameters, generation }: { id: string; game: GameBundle; parameters: URLSearchParams; generation: string }) {
  const tab = parameters.get("tab") ?? "Overview";
  const period = parameters.get("period") ?? "";
  const team = parameters.get("team") ?? "";
  const player = parameters.get("player") ?? "";
  const sources = [...new Set(game.attempts.map(row => str(row,"attempt_source")))].sort();
  const preferred = sources.includes("nba_shot_chart") ? "nba_shot_chart" : (sources[0] ?? "");
  const source = parameters.get("source") && sources.includes(parameters.get("source")!) ? parameters.get("source")! : preferred;
  const range = readRange(parameters.get("range"));
  const marks = readMarks(parameters.get("pins"));
  const rawAction = parameters.get("action") || parameters.get("event") || "";
  const action = /^\d{1,10}$/.test(rawAction) ? Number(rawAction) : undefined;
  const shotKey = parameters.get("shot") ?? "";
  const [record, setRecord] = useState<Row>();
  const [attemptList, showAttemptList] = useState(false);
  const [report, showReport] = useState(false);
  const eventPanel = useRef<HTMLDivElement>(null);
  const injury = useQuery<Row[]>(report ? {action:"recap_report",id} : null,generation);
  const home = str(game.header,"home_team_id");
  const away = str(game.header,"away_team_id");
  const teamName = (id: string) => id === home ? str(game.header,"home_name") : id === away ? str(game.header,"away_name") : "Unresolved side";
  const periodNumbers = [...new Set([...game.periods.map(row => Number(row.period_number)), ...game.events.map(row => Number(row.period)), ...game.attempts.map(row => Number(row.period))])].sort((a,b) => a-b);
  const observed = useMemo(() => completeScores(game), [game]);
  const summary = checkpoints(game,home,away);
  const points = observed.length ? observed : summary;
  const selection = { period, team, player, source, range };
  const { allInPhase, events: eventRows, attempts } = resolveSelection(game,selection);
  const activeEvent = eventRows.find(row => num(row,"action_number") === action);
  const shot = shotKey ? attempts.find(row => str(row,"attempt_key") === shotKey)
    : activeEvent && attempts.find(row => linkedEvent(row) === action);
  const setParams = (changed: Record<string,string>, sourceParams = parameters) => href("game",id,
    Object.fromEntries(Object.entries({...Object.fromEntries(sourceParams),...changed}).filter(([,value]) => value)));
  function updateSelection(changed: Record<string,string>) {
    const separator = window.location.hash.indexOf("?");
    const previous = separator >= 0 ? new URLSearchParams(window.location.hash.slice(separator + 1)) : parameters;
    const next = setParams(changed,previous);
    if (next === window.location.hash) return;
    window.history.replaceState(null,"",next);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
  function setRange(value: GameRange) {
    updateSelection({range:value[0] === 0 && value[1] === 100 ? "" : value.join("-"),action:"",event:"",shot:""});
  }
  const setFilter = (field: string, value: string) => {
    window.location.hash = setParams({[field]:value,range:"",action:"",event:"",shot:""});
  };
  const people = [...new Map([...game.players,...game.events,...game.attempts].filter(row => row.person_id).map(row => [str(row,"person_id"), row])).values()]
    .filter(row => !team || str(row,"team_id") === team)
    .sort((left,right) => str(left,"display_name").localeCompare(str(right,"display_name")));

  useEffect(() => {
    if (action == null || !eventPanel.current) return;
    const target = eventPanel.current.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!target) return;
    const viewport = eventPanel.current.getBoundingClientRect();
    const bounds = target.getBoundingClientRect();
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      eventPanel.current.scrollTop += bounds.top - viewport.top - 12;
    }
  }, [action, tab, period]);

  function selectEvent(row: Row) {
    const key = num(row,"action_number");
    if (key == null) return;
    updateSelection({action:String(key),event:"",shot:""});
  }

  function selectShot(row: Row) {
    const linked = linkedEvent(row);
    updateSelection({shot:str(row,"attempt_key"),...(linked != null && eventRows.some(event => num(event,"action_number") === linked)
      ? {action:String(linked),event:""} : {})});
  }

  function selectScore(point: ScorePoint) {
    if (point.action == null) {
      setFilter("period",String(point.period));
      return;
    }
    const row = game.events.find(event => num(event,"action_number") === point.action);
    if (row && eventRows.includes(row)) selectEvent(row);
  }

  function openMoment(start: number, end: number) {
    const first = game.events.find(row => num(row,"action_number") === start);
    const last = game.events.find(row => num(row,"action_number") === end);
    if (!first || !last) return;
    const period = first.period === last.period ? str(first,"period") : "";
    const rows = period ? game.events.filter(row => str(row,"period") === period) : game.events;
    const extent = Math.max(1, rows.length - 1);
    const indexes = [rows.indexOf(first), rows.indexOf(last)].sort((left,right) => left - right);
    const range = indexes.map(index => (index / extent * 100).toFixed(12)).join("-");
    window.location.hash = setParams({tab:"Overview",period,team:"",player:"",range,action:String(start),event:"",shot:""});
  }

  const season = str(game.header,"season_year");
  const nba = game.header.league === "NBA";
  const boxMode = boxModes.find(value => value === parameters.get("box")) ?? "Traditional";

  return <>
    <div className="crumbs"><a className="text-link" href={href("seasons",undefined,{league:str(game.header,"league"),year:str(game.header,"season_year")})}><ArrowLeft size={15}/> {str(game.header,"league")} {str(game.header,"season_year")}</a>
      <span>{str(game.native[0],"game_label",pretty(str(game.header,"season_type")))}</span></div>
    <section className="scoreboard">
      <div className="scoreboard-meta"><span>{dateLabel(str(game.header,"game_date"))}</span>
        {game.header.arena_name != null && <span><MapPin size={13} /> {str(game.header,"arena_name")}</span>}
        <FollowButton kind="game" id={id} label={`${teamName(away)} at ${teamName(home)}`}/></div>
      <div className="scoreboard-line">
        <div><span className="side-label">Away</span><TeamLink row={game.header} field="away_team_id" name="away_name" /></div>
        <div className="scoreboard-numbers">{display(game.header.away_score)}<small>–</small>{display(game.header.home_score)}<span>Final</span></div>
        <div><span className="side-label">Home</span><TeamLink row={game.header} field="home_team_id" name="home_name" /></div>
      </div>
    </section>
    <div className="tabs" aria-label="Game sections">
      {labels.filter(label => nba || label !== "Probability" && label !== "Game tracking").map(label =>
        <a key={label} aria-current={tab===label ? "page" : undefined} href={setParams({tab:label})}>{label}</a>)}
      {nba && <a className="tab-secondary" href={href("replay",id)}><Clock3 size={14}/> Before Tip</a>}
    </div>
    {tab === "Overview" && <>
      <Panel title="Score progression" className="score-panel" action={<span className="caption">{observed.length ? "Reported event scores" : "Verified period checkpoints"}</span>}>
        {points.length ? <><ScoreTrace points={points} onPoint={selectScore} active={action} />
          <div className="period-points">{summary.map(point => <button className={period===String(point.period) ? "control active-control" : "control"} key={point.period} onClick={() => setFilter("period",period===String(point.period) ? "" : String(point.period))}>
            {point.label} <strong>{point.away}–{point.home}</strong></button>)}</div>
        </> : <Notice>Period scores and a verified event score trace are unavailable for this game.</Notice>}
        {game.format && <p className="panel-caption">{
          game.format.regulation_mode === "target_score" ? "Regulation target: " + str(game.format,"regulation_target") : "Timed regulation"
        }{game.format.overtime_mode === "target_score" ? " · Untimed overtime, phase target " + str(game.format,"overtime_target") : ""}</p>}
        {nba && <div className="inline-actions">
          <OfficialVideoLink id={id} season={season}/>
          <a className="control button-link" href={href("lineups",undefined,{game:id})}>Lineups & possessions <ArrowUpRight size={13}/></a>
        </div>}
      </Panel>
      {(game.events.length > 0 || game.attempts.length > 0) ? <>
        <div className="lab-filters filters">
          <label>Phase<select className="control" value={period} onChange={event => setFilter("period",event.target.value)}>
            <option value="">Whole game</option>{periodNumbers.map(value => <option key={value} value={value}>{phase(value,game)}</option>)}
          </select></label>
          <label>Team<select className="control" value={team} onChange={event => setFilter("team",event.target.value)}>
            <option value="">Both teams</option><option value={away}>{teamName(away)}</option><option value={home}>{teamName(home)}</option>
          </select></label>
          <label>Player<select className="control" value={player} onChange={event => setFilter("player",event.target.value)}>
            <option value="">All players</option>{people.map(row => <option key={str(row,"person_id")} value={str(row,"person_id")}>{str(row,"display_name","Person " + str(row,"person_id"))}</option>)}
          </select></label>
          {allInPhase.length > 1 && <div className="range-control"><span>Event range</span><div>
            <input type="range" min={0} max={100} value={range[0]} aria-label="Start of event range" onChange={event => setRange([Math.min(Number(event.target.value),range[1]),range[1]])}/>
            <input type="range" min={0} max={100} value={range[1]} aria-label="End of event range" onChange={event => setRange([range[0],Math.max(Number(event.target.value),range[0])])}/>
            <small>{rangeLabel(range)}</small>
          </div></div>}
          <button className="control reset" onClick={() => { window.location.hash=setParams({period:"",team:"",player:"",source:"",range:"",action:"",event:"",shot:""}); }}>Reset</button>
        </div>
        <div className="lab-grid">
          <Panel title="Shot chart" action={sources.length > 0 && <select className="control" aria-label="Attempt source" value={source} onChange={event => setFilter("source",event.target.value)}>
              {sources.map(value => <option key={value} value={value}>{attemptSources[value] ?? pretty(value)}</option>)}
            </select>}>
            {attempts.length ? <>
              <Court attempts={attempts} homeId={home} activeKey={shot ? str(shot,"attempt_key") : undefined} onAttempt={selectShot}/>
              <div className="chart-footer"><span><i className="legend-mark away" />{str(game.header,"away_abbr")}</span><span><i className="legend-mark home" />{str(game.header,"home_abbr")}</span><span>● Make · × Miss</span><span className="push">{drawnAttempts(attempts).length} of {attempts.length} plotted</span></div>
              {shot && <div className="selected-shot"><strong>{str(shot,"display_name","Team or unresolved actor")} · {str(shot,"shot_value")}PT {shot.made ? "made" : "missed"}</strong><span>{shot.linked_action != null || shot.attempt_source !== "nba_shot_chart" ? "Event " + str(shot,"linked_action",str(shot,"action_number")) : "No accepted play link"}</span><button className="control" onClick={() => setRecord(shot)}>Record</button></div>}
              <div className="inline-actions"><button className="control" onClick={() => showAttemptList(!attemptList)}>{attemptList ? "Hide" : "Show"} {attempts.length} attempts</button>
                <button className="control" onClick={() => updateSelection({pins:JSON.stringify([...marks.slice(-1),selection])})}><Pin size={13} /> Pin selection</button></div>
              {attemptList && <Table rows={attempts} columns={[
                "display_name","period","seconds_remaining","shot_value","made","geometry_status",
                {field:"attempt_key",label:"Selection",cell:row => <button className="bare-button" onClick={() => selectShot(row)}>Select</button>},
              ]} onRow={setRecord} />}
            </> : <Notice>No shot observations for this selection.</Notice>}
          </Panel>
          <Panel title="Play-by-play" action={<span className="caption">{eventRows.length} plays</span>}>
            {activeEvent && <div className="event-steps"><button className="control" aria-label="Previous play" onClick={() => selectEvent(eventRows[Math.max(0,eventRows.indexOf(activeEvent)-1)])}><ChevronUp size={15}/></button>
              <button className="control" aria-label="Next play" onClick={() => selectEvent(eventRows[Math.min(eventRows.length-1,eventRows.indexOf(activeEvent)+1)])}><ChevronDown size={15}/></button>
              <button className="control" onClick={() => setRecord(activeEvent)}>Event detail</button>
              {nba && (action != null && game.video_actions?.includes(action)
                ? <OfficialVideoLink id={id} season={season} action={action}/>
                : <span className="caption">No verified NBA video link for this event</span>)}
            </div>}
            {eventRows.length ? <div className="event-list" ref={eventPanel} tabIndex={0} aria-label="Game events">
              {eventRows.map(row => <button key={str(row,"action_number")} className={num(row,"action_number")===action ? "event active-event" : "event"}
                data-action={str(row,"action_number")} onClick={() => selectEvent(row)}>
                <div className="event-clock">{phase(Number(row.period),game)} <small>{phase(Number(row.period),game)==="Target OT" || game.format?.regulation_mode==="target_score" ? "#" + str(row,"action_number") : str(row,"clock_iso","").replace(/^PT/,"").toLowerCase()}</small></div>
                <div>{str(row,"description",pretty(str(row,"action_kind")))}{row.reported_home_score != null && row.reported_away_score != null && <small>{str(row,"reported_away_score")}–{str(row,"reported_home_score")}</small>}</div>
              </button>)}
            </div> : <Notice>No play-by-play events for this selection.</Notice>}
          </Panel>
        </div>
        {marks.length > 0 && <Panel title="Pinned stretches" action={<button className="control" onClick={() => updateSelection({pins:""})}>Clear pins</button>}>
          <div className="lab-grid">{marks.map((mark,index) => {
            const pinned = resolveSelection(game,mark).attempts;
            return <div key={index}>
              <p className="panel-caption">{mark.period ? phase(Number(mark.period),game) : "Whole game"} · {rangeLabel(mark.range)} · {drawnAttempts(pinned).length} plotted of {pinned.length}</p>
              <Court attempts={pinned} homeId={home}/>
            </div>;
          })}</div>
        </Panel>}
      </> : <Panel title="Game records"><Notice>This fixture is available through its verified result and box score.</Notice>
        <a className="control button-link" href={setParams({tab:"Box score"})}>Open box score <ArrowUpRight size={14}/></a>
      </Panel>}
    </>}
    {tab === "Box score" && <>
      <div className="tabs" aria-label="Box score measures">
        {boxModes.map(value => <a key={value} aria-current={boxMode === value ? "page" : undefined}
          href={setParams({box:value === "Traditional" ? "" : value})}>{value}</a>)}
      </div>
      {boxMode === "Traditional" ? <>
      <Panel title="Team totals" action={<RecordsLink relation={game.header.league==="ABA" ? "aba_team_game_stats" : "fact_team_game_stats"} column="game_id" value={id} />}>
        <Table rows={game.teams} columns={[{field:"team_id",label:"Team",cell:row => teamName(str(row,"team_id"))},"pts","fgm","fga","fg3m","fg3a","reb","ast","tov"]} onRow={setRecord}/>
      </Panel>
      {[away,home].map(side => <Panel key={side} title={teamName(side)} action={<RecordsLink relation={game.header.league==="ABA" ? "aba_player_game_stats" : "fact_player_game_stats"} column="game_id" value={id} />}>
        <Table label={teamName(side) + " player box score"} rows={game.players.filter(row => str(row,"team_id")===side)} columns={[
          {field:"display_name",label:"Player",cell:row => <PersonLink row={row}/>}, "participation_status",
          game.header.league === "ABA" ? "minutes_text" : "num_minutes", "pts","reb","ast","fgm","fga","stl","blk","tov",
        ]} onRow={setRecord}/>
      </Panel>)}
      </> : <AdvancedBox mode={boxMode} teams={game.teams} players={game.players} teamName={teamName} onRecord={setRecord}/>}
    </>}
    {tab === "Scoring runs" && <ScoringRuns trace={scoringMomentsTrace(observed,summary)} teams={game.teams} home={home} away={away} teamName={teamName} onSelect={openMoment}/>}
    {tab === "Probability" && <GameProbability id={id} generation={generation} homeName={teamName(home)}
      teamName={teamName} periodName={value => phase(value,game)} onSelect={openMoment}/>}
    {tab === "Game tracking" && nba && <GameTracking id={id} generation={generation} mode="both"/>}
    {tab === "Lineups & crew" && <>
      {nba && <div className="inline-actions"><a className="control button-link" href={href("lineups",undefined,{game:id})}>
        Examine lineups & possessions <ArrowUpRight size={13}/>
      </a></div>}
      <div className="lab-grid">{[away,home].map(side => <Panel key={side} title={teamName(side) + " starters"}>
        <Table rows={game.lineups.filter(row => str(row,"team_id")===side)} columns={[
          {field:"display_name",label:"Player",cell:row => <PersonLink row={row}/>}, "starting_position", "source",
        ]} onRow={setRecord}/>
      </Panel>)}</div>
      <Panel title="Observed rotation segments" action={<RecordsLink relation="fact_rotation_stint" column="game_id" value={id}/>}>
        <p className="panel-caption">Partial source intervals. Open the record for exact endpoints.</p>
        {game.stints.length ? <div className="lab-grid">{[away,home].map(side => <div key={side}><h3>{teamName(side)}</h3>
          <Rotations rows={game.stints.filter(row => str(row,"team_id")===side)} label={teamName(side) + " observed rotation"}/></div>)}</div> : <Notice>No rotation segments available.</Notice>}
      </Panel>
      <div className="lab-grid"><Panel title="Officials"><Table rows={game.officials} columns={[
        {field:"display_name",label:"Official",cell:row => <a className="text-link" href={href("official",str(row,"official_id"))}>{str(row,"display_name")}</a>},
        "jersey_num","source",
      ]} onRow={setRecord}/></Panel>
      <Panel title="Recorded inactive players"><Table rows={game.inactive} columns={[{field:"display_name",label:"Player",cell:row => <PersonLink row={row}/>}, "jersey_num"]} onRow={setRecord}/></Panel></div>
    </>}
    {tab === "Game sources" && <>
      <Panel title="Game and venue details" action={<RecordsLink relation={game.header.league==="ABA" ? "aba_game" : "fact_game"} column="game_id" value={id} />}>
        <p className="panel-caption">Home label: {str(game.header,"home_label_source")} · Away label: {str(game.header,"away_label_source")}</p>
        <Table rows={game.native} columns={["game_id", "game_date", "season_year", "season_type", "arena_name", "attendance"]} onRow={setRecord}/>
        {game.edition && <button className="control" onClick={() => setRecord(game.edition!)}>Event edition evidence</button>}
        {game.overtime && <button className="control" onClick={() => setRecord(game.overtime!)}>Overtime evidence</button>}
      </Panel>
      <Panel title="What’s recorded for this game">
        <Table rows={game.coverage} columns={["domain","status","sources_failed"]} onRow={setRecord}/>
      </Panel>
      <div className="lab-grid">
        <GameSources title="Score and fixture details" id={id} names={game.header.league==="ABA"
          ? ["aba_game","aba_game_result","aba_game_key","aba_team_game_stats","aba_player_game_stats"]
          : ["dim_game","fact_game_result","bridge_game_team","game_team_labels","fact_game_period_score","game_overtime",
            ...(game.edition ? ["bridge_event_fixture","event_period_format","event_period_score"] : [])]}/>
        {game.events.length>0 || game.attempts.length>0 ? <GameSources title="Plays, shots and match evidence" id={id} names={[
          "fact_play_event","fact_shot","fact_pbp_field_goal_attempt","field_goal_attempt","bridge_shot_event",
          "bridge_shot_event_source_v20","shot_event_link","shot_event_status"
        ]}/> : null}
        {game.header.league!=="ABA" && <GameSources title="Lineups, crew and rotation details" id={id}
          names={["fact_starting_lineup","fact_inactive_player","fact_rotation_stint","fact_game_official"]}/>}
      </div>
      {game.header.league==="NBA" && <Panel title="Pregame reports and postgame participation" action={<RecordsLink relation="injury_report_final_pregame" column="game_id" value={id}/>}>
        {injury.data ? <Table rows={injury.data} columns={["player_name","status","report_time","participation_status","official_inactive","source"]} onRow={setRecord}/>
          : injury.error ? <ErrorBox text={injury.error}/> : report ? <Pending /> : <button className="control" onClick={() => showReport(true)}>Load comparison</button>}
      </Panel>}
    </>}
    {record && <RecordDrawer row={record} onClose={() => setRecord(undefined)}/>}
  </>;
}

function GameSources({title,id,names}:{title:string;id:string;names:string[]}) {
  return <Panel title={title}><div className="short-links">{names.map(name=><a key={name} href={historyLink(name,"game_id",id)}>{records[name].title}<ArrowUpRight size={14}/></a>)}</div></Panel>;
}
