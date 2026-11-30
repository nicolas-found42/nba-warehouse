import { ChevronLeft, ChevronRight, Crosshair, Pause, Play, Upload } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Row, dateLabel, display, href, num, pretty, request, str, useQuery } from "./api";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, Table, TeamLink } from "./ui";
import "./shooting.css";

type ViewProps = { id: string; generation: string; parameters: URLSearchParams };
type Options = { seasons: Row[]; teams: Row[]; sources: Row[] };
type GameInfo = { game: Row; players: Row[] };
type Groups = { overview: Row; zones: Row[]; distances: Row[]; cells: Row[] };
type Summary = Groups & { baseline: Groups | null };
type Evidence = { rows: Row[]; has_next: boolean; page: number };
type Expected = { version: string; first_year: number; last_year: number; minimum: number; rows: Row[] };

const sources: Record<string, string> = {
  nba_shot_chart: "NBA shot chart", espn_pbp: "ESPN play-by-play", nba_play_by_play: "NBA play supplement",
};
const zones: Record<string, string> = {
  rim: "At the rim", paint: "Other paint", midrange: "Midrange", left_corner_three: "Left corner three",
  right_corner_three: "Right corner three", above_break_three: "Above-the-break three", backcourt: "Backcourt", unlocated: "Unknown location",
};
const zoneOrder = Object.keys(zones);
const modes = [
  ["explore", "Shot explorer"], ["rankings", "Player shot rankings"], ["expected", "Expected shooting"],
  ["context", "Context splits"], ["tracking", "Optical tracking"],
] as const;
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function shootingQuery(query: Record<string, unknown>) {
  return { action: "feature", area: "shooting", query };
}

function getNumber(row: Row | undefined, key: string) {
  return num(row, key) ?? 0;
}

function format(value: number | null | undefined) {
  return value == null ? "—" : numberFormat.format(value);
}

function percentage(value: number | null) {
  return value == null ? "—" : `${format(value * 100)}%`;
}

function share(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null;
}

function fieldGoal(row?: Row) {
  return share(getNumber(row, "makes"), getNumber(row, "attempts"));
}

function effective(row: Row) {
  return share(getNumber(row, "makes") + 0.5 * getNumber(row, "threes"), getNumber(row, "attempts"));
}

function setRoute(id: string, parameters: URLSearchParams, updates: Record<string, string>) {
  const next = new URLSearchParams(parameters);
  for (const [key, value] of Object.entries(updates)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return href("shooting", id, Object.fromEntries(next));
}

export function Shooting({ id, generation, parameters }: ViewProps) {
  const tab = parameters.get("tab") || "explore";
  const options = useQuery<Options>(shootingQuery({ operation: "options" }), generation);
  const game = useQuery<GameInfo>(id && tab !== "tracking" ? shootingQuery({ operation: "tracking", game_id: id }) : null, generation);
  return <div className="shooting">
    <div className="headline"><div><h1>Shooting</h1><p className="subhead">Explore where shots come from, how often they fall, and what was tracked.</p></div><Crosshair size={30}/></div>
    <div className="tabs">{modes.map(([key, label]) => <a key={key} aria-current={tab === key ? "page" : undefined} href={setRoute(id, parameters, { tab: key })}>{label}</a>)}</div>
    {tab === "tracking" ? <>
      <GameChooser id={id} parameters={parameters}/>
      {id && <GameTracking key={id} id={id} generation={generation} mode="both"/>}
    </> : options.error ? <ErrorBox text={options.error}/> : game.error ? <ErrorBox text={game.error}/> : options.data && (!id || game.data) ?
      tab === "context" ? <ContextSplits generation={generation} seasons={options.data.seasons}/> :
        <Explorer key={`${id}:${parameters}`} id={id} generation={generation} parameters={parameters} options={options.data} game={game.data}/>
      : <Pending/>}
  </div>;
}

function GameChooser({ id, parameters }: { id: string; parameters: URLSearchParams }) {
  const choose = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const game = String(new FormData(event.currentTarget).get("game") ?? "").trim();
    if (game) window.location.hash = setRoute(game, parameters, {});
  };
  return <form className="panel filters" onSubmit={choose}>
    <label>Game ID<input key={id} name="game" className="control" defaultValue={id} placeholder="0022600294" required maxLength={20}/></label>
    <button className="control" type="submit">Open game</button>
  </form>;
}

function Selection({ title, name, value, options, change }: {
  title: string; name: string; value: string; options: [string, string][]; change?: (value: string) => void;
}) {
  return <label>{title}<select name={name} aria-label={title} className="control" value={change ? value : undefined} defaultValue={change ? undefined : value} onChange={change ? event => change(event.target.value) : undefined}>
    {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}

const any = (label: string): [string, string] => ["", label];

function Explorer({ id, generation, parameters, options, game }: ViewProps & { options: Options; game?: GameInfo }) {
  const expected = parameters.get("tab") === "expected";
  const ranked = parameters.get("tab") === "rankings";
  const get = (key: string, fallback = "") => parameters.get(key) || fallback;
  const league = get("league", str(game?.game, "league", "NBA"));
  const years = [...new Set(options.seasons.filter(row => row.league === league).map(row => str(row, "season_year")))];
  const season = get("season", str(game?.game, "season_year", years[0]));
  const source = get("source", "nba_shot_chart");
  const [draftLeague, setDraftLeague] = useState(league);
  const draftYears = [...new Set(options.seasons.filter(row => row.league === draftLeague).map(row => str(row, "season_year")))];
  const [draftSeason, setDraftSeason] = useState(season);
  const [draftSeasonEnd, setDraftSeasonEnd] = useState(get("season_end"));
  const draftStages = [...new Set(options.seasons.filter(row => row.league === draftLeague &&
    str(row, "season_year") >= draftSeason && str(row, "season_year") <= (draftSeasonEnd || draftSeason))
    .map(row => str(row, "season_type")))];
  const [draftStage, setDraftStage] = useState(get("stage"));
  const [draftTeam, setDraftTeam] = useState(get("team_id"));
  const [person, setPerson] = useState({ id: get("person_id"), name: get("person_name") });
  const [search, setSearch] = useState("");
  const [needle, setNeedle] = useState("");
  const [layer, setLayer] = useState("volume");
  const [selection, setSelection] = useState<{ cell?: Row; zone?: string; distance?: number }>({});
  const [page, setPage] = useState(0);
  const [record, setRecord] = useState<Row>();
  useEffect(() => {
    const timer = window.setTimeout(() => setNeedle(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const people = useQuery<{ people: Row[] }>(needle.length >= 2 ? { action: "search", needle } : null, generation);
  const numeric = (name: string) => parameters.has(name) ? Number(get(name)) : null;
  const latePeriods = get("period") === "late";
  const scoreMode = get("score_mode", get("score_context") === "on" ? "made" : "");
  const scope = {
    source, season, season_end: get("season_end"), league, stage: get("stage"), game_id: id,
    team_id: numeric("team_id"), opponent_id: numeric("opponent_id"), person_id: numeric("person_id"),
    period: latePeriods ? null : numeric("period"), late_periods: latePeriods, clock_max: numeric("clock_max"), shot_value: numeric("shot_value"),
    distance_min: numeric("distance_min"), distance_max: numeric("distance_max"), action_text: get("action_text"),
    start: get("start") || null, end: get("end") || null,
    made: parameters.has("made") ? get("made") === "yes" : null,
    score_mode: scoreMode, margin_min: numeric("margin_min"), margin_max: numeric("margin_max"),
    baseline: get("baseline", "league"),
  };
  const scoreFiltered = !!scoreMode || scope.margin_min !== null || scope.margin_max !== null;
  const summary = useQuery<Summary>(!expected && !ranked && season ? shootingQuery({ ...scope, operation: "summary" }) : null, generation);
  const ranking = useQuery<Evidence>(ranked && season ? shootingQuery({ ...scope, operation: "rankings", page,
    minimum_attempts: numeric("minimum_attempts"), ranking_order: get("ranking_order", "makes"),
  }) : null, generation);
  const benchmarks = useQuery<Expected>(expected && season ? shootingQuery({ ...scope, operation: "expected" }) : null, generation);
  const evidence = useQuery<Evidence>(!expected && !ranked && summary.data && getNumber(summary.data.overview, "attempts") > 0 ? shootingQuery({
    ...scope, operation: "evidence", page, cell_x: selection.cell?.cell_x ?? null, cell_y: selection.cell?.cell_y ?? null, zone: selection.zone ?? "", distance_band: selection.distance ?? null,
  }) : null, generation);
  const teams = options.teams.map<[string,string]>(row => [str(row, "team_id"), `${str(row, "display_name")} (${str(row, "abbreviation", str(row, "team_id"))})`]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changes = Object.fromEntries([...new FormData(event.currentTarget).entries()].map(([key, value]) => [key, String(value)]));
    window.location.hash = setRoute(id, parameters, { score_context: "", ...changes, person_id: person.id, person_name: person.name });
  };
  const select = (next: typeof selection) => { setSelection(next); setPage(0); };
  return <>
    {game && <p className="shooting-game-tag"><a className="text-link" href={href("game", id)}>{str(game.game,"away_name")} at {str(game.game,"home_name")}</a> <span>{dateLabel(str(game.game,"game_date"))}</span> <a className="text-link" href={setRoute("", parameters, { season: "" })}>Clear game</a></p>}
    <form className="panel shooting-filters" onSubmit={submit} aria-label="Shot filters">
      <div className="filters">
        <Selection title="Source" name="source" value={source} options={Object.entries(sources)}/>
        <Selection title="League" name="league" value={draftLeague} options={["NBA","BAA","ABA"].map(value => [value,value])} change={value => {
          setDraftLeague(value); setDraftSeason(str(options.seasons.find(row => row.league === value),"season_year"));
          setDraftSeasonEnd(""); setDraftStage("");
        }}/>
        <Selection title="Season" name="season" value={draftSeason} options={draftYears.map(value => [value,value])} change={value => {
          setDraftSeason(value); if (draftSeasonEnd && draftSeasonEnd < value) setDraftSeasonEnd(""); setDraftStage("");
        }}/>
        {!id && <Selection title="Through season" name="season_end" value={draftSeasonEnd}
          options={[any("Same season"), ...draftYears.filter(value => value > draftSeason).map<[string,string]>(value => [value,value])]}
          change={value => { setDraftSeasonEnd(value); setDraftStage(""); }}/>}
        <Selection title="Stage" name="stage" value={draftStage} options={[any("All stages"), ...draftStages.map<[string,string]>(value => [value, pretty(value)])]} change={setDraftStage}/>
        <Selection title="Team" name="team_id" value={draftTeam} options={[any("All teams"), ...teams]} change={setDraftTeam}/>
        <Selection title="Opponent" name="opponent_id" value={get("opponent_id")} options={[any("All opponents"), ...teams]}/>
        <label className="shooting-person">Player<input className="control" type="search" value={search} placeholder={person.name || "Search players"} onChange={event => setSearch(event.target.value)}/>
          {people.data && people.data.people.length > 0 && <span className="shooting-search-list">{people.data.people.slice(0,10).map(row => <button type="button" key={str(row,"person_id")} className="control" onClick={() => {
            setPerson({ id: str(row,"person_id"), name: str(row,"display_name") }); setSearch(""); setNeedle("");
          }}>{str(row,"display_name")} <small>{str(row,"from_year")}–{str(row,"to_year")}</small></button>)}</span>}
        </label>
        {person.id && <button type="button" className="control" onClick={() => setPerson({id:"",name:""})}>Clear {person.name || "player"}</button>}
        <button className="control primary" type="submit">Apply filters</button>
      </div>
      <details open={Boolean(["start","end","period","clock_max","distance_min","distance_max","shot_value","action_text","made","score_context","score_mode","margin_min","margin_max"].some(key=>parameters.has(key))) || undefined}>
        <summary>Dates and shot context</summary>
        <div className="filters">
          <label>From<input className="control" type="date" name="start" defaultValue={get("start")}/></label>
          <label>Through<input className="control" type="date" name="end" defaultValue={get("end")}/></label>
          <Selection title="Period" name="period" value={get("period")} options={[any("All periods"),["late","Fourth quarter and overtime"],
            ...Array.from({length:20}, (_,index):[string,string] => [String(index+1), index<4 ? `Period ${index+1}` : `Overtime ${index-3}`]),
          ]}/>
          <label>Period seconds remaining at most<input className="control shooting-number" type="number" name="clock_max" min="0" max="1200" defaultValue={get("clock_max")}/></label>
          <label>Minimum feet<input className="control shooting-number" type="number" name="distance_min" min="0" max="110" defaultValue={get("distance_min")}/></label>
          <label>Maximum feet<input className="control shooting-number" type="number" name="distance_max" min="0" max="110" defaultValue={get("distance_max")}/></label>
          <Selection title="Shot value" name="shot_value" value={get("shot_value")} options={[any("All attempts"),["2","2 points"],["3","3 points"]]}/>
          <label>Shot description contains<input className="control" name="action_text" maxLength={80} placeholder="e.g. dunk" defaultValue={get("action_text")}/></label>
          <Selection title="Outcome" name="made" value={get("made")} options={[any("Makes and misses"),["yes","Makes"],["no","Misses"]]}/>
          <Selection title="Score situation" name="score_mode" value={scoreMode} options={[any("Any score"),
            ["attempt","Possible tying or go-ahead attempts"],["made","Tying or go-ahead makes"],
          ]}/>
          <label>Minimum pre-shot margin<input className="control shooting-number" type="number" name="margin_min" defaultValue={get("margin_min")}/></label>
          <label>Maximum pre-shot margin<input className="control shooting-number" type="number" name="margin_max" defaultValue={get("margin_max")}/></label>
        </div>
      </details>
      {ranked && <div className="filters shooting-baseline">
        <label>Minimum attempts<input className="control shooting-number" type="number" name="minimum_attempts" min="1" max="1000000" defaultValue={get("minimum_attempts", "1")}/></label>
        <Selection title="Rank by" name="ranking_order" value={get("ranking_order", "makes")}
          options={[["makes","Makes"],["attempts","Attempts"],["fg","Field-goal percentage"],["efg","Effective field-goal percentage"]]}/>
      </div>}
      {!expected && !ranked && <div className="filters shooting-baseline">
        <Selection key={draftTeam ? "team" : "league"} title="Compare with" name="baseline" value={get("baseline", "league")} options={[
          ["league","Same-scope league"], ...draftTeam ? [["team","Selected team"],["opponent","Shots against selected team"]] as [string,string][] : [], ["off","No baseline"],
        ]}/>
        <span className="caption">One source per view. Changes apply to all panels.</span>
      </div>}
      {scoreFiltered && <p className="panel-caption">Score filters use the shooting team’s margin before the shot. Only attempts linked to recorded play-by-play with consistent before and after scores are included.</p>}
      {latePeriods && <p className="panel-caption">The fourth-quarter and overtime filter uses standard game formats.</p>}
    </form>
    {ranked ? ranking.error ? <ErrorBox text={ranking.error}/> : ranking.data ?
      <Panel title="Player shot rankings">
        <p className="panel-caption">Rankings count observations from one source with a linked player and a recorded outcome.</p>
        {ranking.data.rows.length ? <>
          <Table label="Player shooting rankings" rows={ranking.data.rows} research={{key:"shooting:rankings",title:"Player shooting rankings",source:sources[source]}} columns={[
            "rank", {field:"display_name",label:"Player",cell:row=><PersonLink row={row}/>},
            ...["games","attempts","makes","threes"].map(field=>({field, cell:(row:Row)=>format(num(row,field))})),
            {field:"fg",label:"FG%",cell:row=>percentage(num(row,"fg"))}, {field:"efg",label:"eFG%",cell:row=>percentage(num(row,"efg"))},
            {field:"evidence",label:"Evidence",cell:row=><a className="text-link" href={setRoute(id,parameters,{tab:"explore",person_id:str(row,"person_id"),person_name:str(row,"display_name")})}>View attempts</a>},
          ]}/>
          <Pager page={page} previous={()=>setPage(page-1)} next={()=>setPage(page+1)} hasNext={ranking.data.has_next}/>
        </> : <Notice>No players reached the minimum attempts for the selected scope.</Notice>}
      </Panel> : <Pending/> : expected ? benchmarks.error ? <ErrorBox text={benchmarks.error}/> : benchmarks.data ? <ExpectedTable result={benchmarks.data}/> : <Pending/> :
      summary.error ? <ErrorBox text={summary.error}/> : summary.data ? <>
        <ShotOverview data={summary.data} source={source}/>
        {getNumber(summary.data.overview,"attempts") > 0 && <>
          <ShotMap data={summary.data} layer={layer} onLayer={setLayer} cell={selection.cell} onCell={cell=>select({cell})}/>
          <ShotProfile data={summary.data} source={source} onZone={zone=>select({zone})} onDistance={distance=>select({distance})}/>
          <Panel title="Attempt evidence" action={selection.cell || selection.zone || selection.distance != null ? <button type="button" className="control" onClick={() => select({})}>Show all attempts</button> : undefined}>
            {(selection.cell || selection.zone || selection.distance != null) && <p className="panel-caption">{selection.cell ? cellLabel(selection.cell) : selection.distance != null ? distanceLabel(selection.distance) : zones[selection.zone ?? ""]}</p>}
            {evidence.error ? <ErrorBox text={evidence.error}/> : evidence.data ? <>
              <Table rows={evidence.data.rows} label="Source-scoped shot attempts" research={{key:"shooting:evidence",title:"Shot attempts",source:sources[source]}} columns={[
                {field:"game_id",label:"Game",cell:row=><a className="text-link" href={href("game",str(row,"game_id"))}>{dateLabel(str(row,"game_date"),true)}</a>},
                {field:"display_name",label:"Player",cell:row=><PersonLink row={row}/>}, {field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>},
                "period", {field:"seconds_remaining",label:"Period seconds"}, "shot_value", {field:"made",label:"Outcome",cell:row=>row.made ? "Made" : "Missed"},
                {field:"zone",cell:row=>zones[str(row,"zone")]}, "provider_zone", "distance_feet", {field:"source_action",label:"Shot description"},
                ...(scoreFiltered ? [{field:"prior_margin",label:"Pre-shot margin"}, "prior_home","prior_away","after_home","after_away"] : []),
              ]} onRow={setRecord}/>
              <Pager page={page} previous={() => setPage(page-1)} next={() => setPage(page+1)} hasNext={evidence.data.has_next}/>
            </> : <Pending/>}
          </Panel>
          {record && <RecordDrawer row={record} onClose={() => setRecord(undefined)}/>}
        </>}
      </> : <Pending/>}
  </>;
}

function Pager({ page, previous, next, hasNext }: { page: number; previous: () => void; next: () => void; hasNext: boolean }) {
  return <div className="shooting-pager"><button type="button" className="control" disabled={page===0} onClick={previous}><ChevronLeft size={14}/> Previous</button>
    <span>Page {page+1}</span><button type="button" className="control" disabled={!hasNext} onClick={next}>Next <ChevronRight size={14}/></button></div>;
}

function ShotOverview({ data, source }: { data: Summary; source: string }) {
  const { overview } = data;
  const count = getNumber(overview,"attempts");
  return <>
    <div className="metric-strip">
      <div><span>Attempts · {sources[source]}</span><strong>{format(count)}</strong></div>
      <div><span>Games with matching attempts</span><strong>{format(getNumber(overview,"games"))}</strong></div>
      <div><span>Valid shot coordinates</span><strong>{format(getNumber(overview,"located"))}</strong></div>
      <div><span>Half-court map</span><strong>{format(getNumber(overview,"plotted"))}</strong></div>
      <div><span>FG%</span><strong>{percentage(fieldGoal(overview))}</strong></div>
      <div><span>eFG%</span><strong>{percentage(effective(overview))}</strong></div>
    </div>
    {count === 0 ? <Notice>No attempts were published by this source for the selected scope.</Notice> : <p className="shooting-note">{format(count-getNumber(overview,"located"))} attempts lack valid coordinates. Counts describe this source’s observations. Backcourt attempts remain in the profile and evidence table.</p>}
  </>;
}

function zoneCell(row: Row) {
  return zones[str(row,"zone")] ?? pretty(str(row,"zone"));
}

function distanceLabel(band: number) {
  if(band<0)return "Unknown distance";
  if(band===9)return "45+ ft";
  return `${band*5}–${band*5+4} ft`;
}

function ShotProfile({ data,source,onZone,onDistance }: { data: Summary; source: string; onZone: (value: string) => void; onDistance: (value: number) => void }) {
  const [group,setGroup] = useState("zone");
  const byDistance=group==="distance";
  const fieldKey=byDistance?"distance_band":"zone";
  const label=(row:Row)=>byDistance?distanceLabel(getNumber(row,fieldKey)):zoneCell(row);
  const select=(row:Row)=>byDistance?onDistance(getNumber(row,fieldKey)):onZone(str(row,fieldKey));
  const rows = [...(byDistance?data.distances:data.zones)].sort((a,b) => {
    if(byDistance) {
      const left=getNumber(a,fieldKey); const right=getNumber(b,fieldKey);
      return (left<0?10:left)-(right<0?10:right);
    }
    return zoneOrder.indexOf(str(a,fieldKey))-zoneOrder.indexOf(str(b,fieldKey));
  });
  const baseline = new Map((byDistance?data.baseline?.distances??[]:data.baseline?.zones??[]).map(row => [row[fieldKey],row]));
  const baselineRows = rows.map(row => ({ ...row, baseline: baseline.get(row[fieldKey]) }));
  const title=byDistance?"Shooting by distance band":"Shooting by court zone";
  return <Panel title={byDistance?"Distance profile":"Zone profile"} action={<Selection title="Group attempts by" name="shot_profile_group" value={group} options={[["zone","Court zone"],["distance","Distance band"]]} change={setGroup}/>}>
    <p className="panel-caption">{byDistance?"Distance uses reported feet when available, or valid coordinates. Select a band to see its attempts.":"Rim means within 4 ft. Corner threes use the recorded shot value and court geometry. Select a zone to see its attempts."}</p>
    <Table rows={baselineRows} label={title} research={{key:`shooting:${byDistance?"distance":"zones"}`,title,source:sources[source],exportValue:(row,field)=>{
      const baseline = row.baseline as Row | undefined;
      switch(field) {
        case "zone": case "distance_band": return label(row);
        case "share": return share(getNumber(row,"attempts"),getNumber(data.overview,"attempts"));
        case "fg": return fieldGoal(row);
        case "efg": return effective(row);
        case "points_per_shot": return share(getNumber(row,"points"),getNumber(row,"attempts"));
        case "baseline_attempts": return num(baseline,"attempts");
        case "baseline_fg": return fieldGoal(baseline);
        case "difference": {
          const actual=fieldGoal(row); const comparison=fieldGoal(baseline);
          return actual==null||comparison==null?null:(actual-comparison)*100;
        }
        default: return row[field];
      }
    }}} columns={[
      {field:fieldKey,label:byDistance?"Distance":"Zone",cell:row=><button type="button" className="shooting-text-button" onClick={() => select(row)}>{label(row)}</button>},
      {field:"makes",label:"FGM"},{field:"attempts",label:"FGA"},
      {field:"share",cell:row=>percentage(share(getNumber(row,"attempts"),getNumber(data.overview,"attempts")))},
      {field:"fg",label:"FG%",cell:row=>percentage(fieldGoal(row))},{field:"efg",label:"eFG%",cell:row=>percentage(effective(row))},
      {field:"points_per_shot",label:"Points / shot",cell:row=>format(share(getNumber(row,"points"),getNumber(row,"attempts")))},
      ...data.baseline ? [{field:"baseline_attempts",label:"Baseline FGA",cell:(row:Row)=>format(getNumber(row.baseline as Row,"attempts"))},
        {field:"baseline_fg",label:"Baseline FG%",cell:(row:Row)=>percentage(fieldGoal(row.baseline as Row))},
        {field:"difference",label:"FG point difference",cell:(row:Row)=>{
          const selected = fieldGoal(row); const comparison = fieldGoal(row.baseline as Row);
          return selected == null || comparison == null ? "—" : format(100*(selected-comparison));
        }}] : [],
    ]}/>
  </Panel>;
}

const cellKey = (row: Row) => `${row.cell_x},${row.cell_y}`;
function cellLabel(row: Row) {
  const x = getNumber(row,"cell_x")*2.5-25;
  const y = getNumber(row,"cell_y")*2.5-5.1;
  return `Cell ${format(x)} to ${format(x+2.5)} ft across, ${format(y)} to ${format(y+2.5)} ft from the basket line`;
}

function CourtMarkings({ full = false }: { full?: boolean }) {
  const half = <><rect x="1" y="1" width="498" height="469"/><path d="M170 1V190H330V1M30 1V140.5A237.5 237.5 0 0 0 470 140.5V1"/>
    <circle cx="250" cy="190" r="60"/><circle cx="250" cy="51" r="7.5"/><path d="M220 40h60M210 51a40 40 0 0 0 80 0"/></>;
  return <g className="shooting-court-lines" fill="none" vectorEffect="non-scaling-stroke" aria-hidden="true">{half}{full && <g transform="translate(0,940) scale(1,-1)">{half}</g>}</g>;
}

function ShotMap({ data,layer,onLayer,cell,onCell }: { data: Summary; layer: string; onLayer: (value: string) => void; cell?: Row; onCell: (row: Row) => void }) {
  const [binPage,setBinPage] = useState(0);
  const max = Math.max(1,...data.cells.map(row=>getNumber(row,"attempts")));
  const comparison = new Map((data.baseline?.cells ?? []).map(row => [cellKey(row),row]));
  const cells = useMemo(()=>[...data.cells].sort((a,b)=>getNumber(b,"attempts")-getNumber(a,"attempts")),[data.cells]);
  const selected = cell ? cellKey(cell) : "";
  const size = 25;
  const color = (row: Row) => {
    const attempts = getNumber(row,"attempts");
    const against = comparison.get(cellKey(row));
    const fg = fieldGoal(row) ?? 0;
    if (layer === "volume") return `rgba(152, 56, 37, ${0.20 + 0.8*Math.sqrt(attempts / max)})`;
    if (attempts < 5 || (layer === "relative" && getNumber(against,"attempts")<5)) return "#cfc8bb";
    if (layer === "fg") return `rgba(29,112,95,${0.18+0.82*fg})`;
    const delta = (effective(row) ?? 0) - (against ? effective(against) ?? 0 : 0);
    const t = Math.min(1,Math.abs(delta)*3);
    return delta >= 0 ? `rgba(29,112,95,${0.16+0.84*t})` : `rgba(152,56,37,${0.16+0.84*t})`;
  };
  return <Panel title="Half-court map" action={<div className="shooting-map-controls"><Selection title="Color" name="map" value={layer} change={onLayer} options={[
    ["volume","Attempt density"],["fg","Field-goal percentage"],...data.baseline ? [["relative","eFG% versus baseline"]] as [string,string][] : [],
  ]}/></div>}>
    {cells.length ? <>
      <div className="shooting-map-layout">
        <svg className="shooting-court" viewBox="0 0 500 470" aria-label="Half court. Use the cell evidence table for keyboard selection.">
          <rect width="500" height="470" className="shooting-court-floor"/>
          {cells.map(row => <rect key={cellKey(row)} x={getNumber(row,"cell_x")*size} y={getNumber(row,"cell_y")*size}
            width={size} height={Math.min(size,470-getNumber(row,"cell_y")*size)} fill={color(row)}
            stroke={selected===cellKey(row)?"#211e1b":"#fffaf1"} strokeWidth={selected===cellKey(row)?3:1}
            className="shooting-court-cell" onClick={() => onCell(row)}>
            <title>{cellLabel(row)} · {format(getNumber(row,"attempts"))} FGA · {percentage(fieldGoal(row))} FG</title>
          </rect>)}
          <CourtMarkings/>
        </svg>
        <div className="shooting-map-note"><h3>{cell ? "Selected cell" : "Court cells"}</h3>
          {cell ? <><p>{cellLabel(cell)}</p><p>{format(getNumber(cell,"makes"))} for {format(getNumber(cell,"attempts"))} · {percentage(fieldGoal(cell))} FG</p><button type="button" className="shooting-text-button" onClick={()=>document.querySelector('[aria-label="Source-scoped shot attempts"]')?.scrollIntoView({block:"nearest"})}>View matching attempts</button></> : <p>Each cell covers 2.5 ft. Select a cell to inspect the underlying attempts.</p>}
          <span className="caption">{layer==="volume" ? "Darker cells contain more attempts." : layer==="fg" ? "Darker green means higher accuracy. Gray cells have fewer than five attempts." : "Green is above baseline. Red is below. Gray cells lack five attempts in both samples."}</span>
        </div>
      </div>
      <details className="shooting-cell-list"><summary>Cell evidence table</summary>
        <Table rows={cells.slice(binPage*20,(binPage+1)*20)} label="Court cell evidence" columns={[
          {field:"cell",cell:row=><button type="button" className="shooting-text-button" onClick={() => onCell(row)}>{cellLabel(row)}</button>},
          {field:"attempts",label:"FGA"},{field:"makes",label:"FGM"},{field:"fg",label:"FG%",cell:row=>percentage(fieldGoal(row))},
          {field:"efg",label:"eFG%",cell:row=>percentage(effective(row))},
          ...data.baseline ? [{field:"comparison",label:"Baseline eFG%",cell:(row:Row)=>{
            const against = comparison.get(cellKey(row)); return against ? percentage(effective(against)) : "—";
          }}] : [],
        ]}/>
        <Pager page={binPage} previous={()=>setBinPage(binPage-1)} next={()=>setBinPage(binPage+1)} hasNext={(binPage+1)*20<cells.length}/>
      </details>
    </> : <Notice>None of these attempts have valid half-court coordinates.</Notice>}
  </Panel>;
}

function ExpectedTable({ result }: { result: Expected }) {
  const modeled = result.rows.filter(row=>row.expected_points!=null);
  const sum = (rows: Row[], field: string) => rows.reduce((count,row)=>count+getNumber(row,field),0);
  const attempts = sum(result.rows,"attempts");
  const covered = sum(modeled,"attempts");
  const actual = sum(modeled,"actual_points");
  const expected = sum(modeled,"expected_points");
  return <Panel title={result.version}>
    <p className="panel-caption">Training seasons {result.first_year}–{String(result.first_year+1).slice(2)} through {result.last_year}–{String(result.last_year+1).slice(2)}. Training uses the same league, source and stage. A zone and shot-value group needs {result.minimum} prior attempts. Smaller groups use the pooled rate for that shot value when that pool has enough data.</p>
    <div className="metric-strip"><div><span>Modeled attempts</span><strong>{format(covered)} / {format(attempts)}</strong></div>
      <div><span>Expected eFG%</span><strong>{percentage(share(expected,2*covered))}</strong></div>
      <div><span>Actual eFG% on modeled attempts</span><strong>{percentage(share(actual,2*covered))}</strong></div>
      <div><span>Points above expectation</span><strong>{format(covered ? actual-expected : null)}</strong></div>
    </div>
    <Table rows={result.rows} label="Historical expected shooting by zone" research={{key:"shooting:expected",title:"Expected shooting by zone",source:result.version,exportValue:(row,field)=>field==="zone"?zoneCell(row):field==="above"?(row.expected_points==null?null:getNumber(row,"actual_points")-getNumber(row,"expected_points")):row[field]}} columns={[
      {field:"zone",cell:zoneCell},"shot_value",{field:"attempts",label:"FGA"}, {field:"training_attempts",label:"Prior FGA"}, "model",
      {field:"expected_makes",label:"Expected FGM",cell:row=>format(num(row,"expected_makes"))},
      {field:"expected_points",cell:row=>format(num(row,"expected_points"))},"actual_points",
      {field:"above",label:"Points above expectation",cell:row=>row.expected_points==null?"—":format(getNumber(row,"actual_points")-getNumber(row,"expected_points"))},
    ]}/>
  </Panel>;
}

type ContextFile = { version: number; source: string; rows: Row[] };
type Position = { person_id: string; x: number; y: number };
type Frame = { t_ms: number; period: number; seconds_remaining: number; event_id?: string; positions: Position[]; ball?: { x: number; y: number; z?: number } };
type TrackingEvent = { id: string; t_ms: number; period: number; seconds_remaining: number; action_number?: number; label: string };
type TrackingFile = {
  coverage: { positions: boolean; ball: boolean; ball_height: boolean; metrics: boolean };
  record: { source: string; frames: Frame[]; events: TrackingEvent[]; metrics: Row[] };
};

const dimensions = [["defender","Closest defender"],["dribbles","Dribbles"],["touch_time","Touch time"],["shot_clock","Shot clock"]] as [string,string][];

function ContextSplits({ generation, seasons }: { generation: string; seasons: Row[] }) {
  const years = [...new Set(seasons.filter(row=>row.league==="NBA").map(row=>str(row,"season_year")))];
  const [season,setSeason] = useState(years[0]);
  const [stage,setStage] = useState("Regular");
  const [kind,setKind] = useState("CatchShoot");
  const [entity,setEntity] = useState("player");
  const [page,setPage] = useState(0);
  const [dimension,setDimension] = useState("defender");
  const [bucketPage,setBucketPage] = useState(0);
  const imported = useLocalImport<ContextFile>("shooting-context", generation, { operation: "validate_shot_context" });
  const result = useQuery<Row[]>(season ? shootingQuery({ operation:"tracking_splits", season, stage, measure:kind, entity }) : null,generation);
  const importedRows = imported.value?.rows.filter(row=>row.season===season && row.stage===stage && row.dimension===dimension) ?? [];
  const shoots = result.data ?? [];
  const reset = (set: (value:string)=>void) => (value:string) => {set(value);setPage(0);setBucketPage(0);};
  return <>
    <form className="panel filters" aria-label="Tracking cohort" onSubmit={event=>event.preventDefault()}>
      <Selection title="NBA season" name="tracking_season" value={season} change={reset(setSeason)} options={years.map(year=>[year,year])}/>
      <Selection title="Stage" name="tracking_stage" value={stage} change={reset(setStage)} options={[["Regular","Regular season"],["Playoffs","Playoffs"]]}/>
      <Selection title="Subject" name="tracking_entity" value={entity} change={reset(setEntity)} options={[["player","Players"],["team","Teams"]]}/>
      <Selection title="Measure" name="tracking_measure" value={kind} change={reset(setKind)} options={[["CatchShoot","Catch and shoot"],["PullUpShot","Pull-up shots"],["Defense","Opponent shooting at the rim"]]}/>
    </form>
    <Panel title="NBA season tracking splits">
      <p className="panel-caption">Season aggregates use the source’s tracked opportunities. Rim defense is opponent shooting against the selected player or team.</p>
      {result.error ? <ErrorBox text={result.error}/> : result.data ? shoots.length ? <>
        <Table rows={shoots.slice(page*30,(page+1)*30)} label="NBA season shooting context" research={{key:"shooting:context",title:"NBA season shooting context",source:"NBA season tracking",allRows:()=>shoots,exportValue:(row,field)=>field==="field_goal"?fieldGoal(row):row[field]}} columns={[
          {field:"name",label:entity==="player"?"Player":"Team",cell:row=>entity==="player"?<PersonLink row={row} name="name"/>:<TeamLink row={row} name="name"/>},
          ...(entity==="player" ? [{field:"team_name",label:"Team",cell:(row:Row)=><TeamLink row={row}/>}] : []),
          "games",{field:"makes",label:"FGM"},{field:"attempts",label:"FGA"},
          {field:"field_goal",label:"FG%",cell:row=>percentage(fieldGoal(row))},
          ...(kind!=="Defense" ? [{field:"effective_fg",label:"eFG%",cell:(row:Row)=>getNumber(row,"attempts") ? percentage(num(row,"effective_fg")) : "—"}] : []),
        ]}/>
        <Pager page={page} previous={()=>setPage(page-1)} next={()=>setPage(page+1)} hasNext={(page+1)*30<shoots.length}/>
      </> : <Notice>This warehouse has no tracked sample for that season, stage and measure.</Notice> : <Pending/>}
    </Panel>
    <Panel title="Imported shot context" action={<ImportControls {...imported} label="Import shot context JSON"/>}>
      <p className="panel-caption">Use an authorized provider file for defender distance, dribbles, touch time and shot clock. Available buckets depend on the file.</p>
      {imported.error && <ErrorBox text={imported.error}/>}
      {imported.value ? <>
        <div className="filters"><Selection title="Breakdown" name="context_dimension" value={dimension} change={value=>{setDimension(value);setBucketPage(0);}} options={dimensions}/><span className="caption">Source · {imported.value.source}</span></div>
        {importedRows.length ? <>
          <Table rows={importedRows.slice(bucketPage*30,(bucketPage+1)*30)} label="Imported shooting context" columns={[
            {field:"person_id",label:"Player",cell:row=>row.person_id?<PersonLink row={row}/>:"—"},
            {field:"team_id",label:"Team",cell:row=>row.team_id?<TeamLink row={row}/>:"—"},
            {field:"bucket",cell:row=>str(row,"bucket","Unreported")},{field:"makes",label:"FGM"},{field:"attempts",label:"FGA"},{field:"fg",label:"FG%",cell:row=>percentage(fieldGoal(row))},
            {field:"efg",label:"eFG%",cell:row=>row.threes==null?"—":percentage(effective(row))},
          ]}/>
          <Pager page={bucketPage} previous={()=>setBucketPage(bucketPage-1)} next={()=>setBucketPage(bucketPage+1)} hasNext={(bucketPage+1)*30<importedRows.length}/>
        </> : <Notice>The imported file has no rows for this season, stage and breakdown.</Notice>}
      </> : <Notice>No provider context file has been imported.</Notice>}
    </Panel>
  </>;
}

function importStore<T>(mode: "read" | "write" | "remove", key: string, value?: T): Promise<T | undefined> {
  return new Promise((resolve,reject) => {
    const opening = indexedDB.open("atlas-basketball-tracking",1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("imports");
    opening.onerror = () => reject(opening.error ?? new Error("Local import storage unavailable."));
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction("imports",mode==="read"?"readonly":"readwrite");
      const store = transaction.objectStore("imports");
      const operation = mode==="read" ? store.get(key) : mode==="write" ? store.put(value,key) : store.delete(key);
      transaction.oncomplete = () => { db.close(); resolve(mode==="read"?operation.result as T | undefined:undefined); };
      transaction.onabort = () => { db.close(); reject(transaction.error ?? new Error("Local import storage failed.")); };
    };
  });
}

function useLocalImport<T>(key: string, generation: string, operation: Record<string,unknown>) {
  const [value,setValue] = useState<T>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const current = useRef(key);
  current.current = key;
  useEffect(() => {
    let live = true;
    setValue(undefined); setError(""); setBusy(false);
    importStore<T>("read",key).then(result=>{if(live)setValue(result);}).catch(error=>{if(live)setError(String(error));});
    return () => { live = false; };
  },[key]);
  const upload = async (file: File) => {
    setBusy(true); setError("");
    try {
      if (file.size>30_000_000) throw new Error("Choose a JSON file smaller than 30 MB.");
      const data: unknown = JSON.parse(await file.text());
      const validated = await request<T>({...shootingQuery({...operation,data}),generation});
      await importStore("write",key,validated);
      if(current.current===key) setValue(validated);
    } catch (error) {
      if(current.current===key)setError(String(error));
    } finally {
      if(current.current===key)setBusy(false);
    }
  };
  const remove = async () => {
    try {
      await importStore("remove",key);
      if(current.current===key) { setValue(undefined); setError(""); }
    } catch (error) {
      if(current.current===key)setError(String(error));
    }
  };
  return {value,error,busy,upload,remove};
}

function ImportControls({ value,busy,upload,remove,label }: { value: unknown; busy: boolean; upload: (file:File)=>Promise<void>; remove: ()=>Promise<void>; label: string }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const available = Boolean(value);
  return <div className="shooting-import-actions">
    <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-label={label} accept=".json,application/json" onChange={event=>{
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value="";
      if(file) void upload(file);
    }}/>
    <button type="button" className="control" onClick={()=>fileInput.current?.click()} disabled={busy}><Upload size={15}/> {busy?"Validating…":label}</button>
    {available && <button type="button" className="control" onClick={()=>void remove()} disabled={busy}>Remove local import</button>}
  </div>;
}

export function GameTracking({ id, generation, mode }: { id: string; generation: string; mode: "playback" | "metrics" | "both" }) {
  const game = useQuery<GameInfo>(shootingQuery({operation:"tracking",game_id:id}),generation);
  const imported = useLocalImport<TrackingFile>(`tracking:${id}`,generation,{operation:"validate_tracking",game_id:id});
  const payload = imported.value;
  return <div className="shooting-tracking">
    <Panel title="Game tracking" action={game.data?<ImportControls {...imported} label="Import game tracking JSON"/>:undefined}>
      {game.error ? <ErrorBox text={game.error}/> : game.data ? <>
        <p className="panel-caption">{str(game.data.game,"away_name")} at {str(game.data.game,"home_name")} · {dateLabel(str(game.data.game,"game_date"))} · {str(game.data.game,"league")}{payload && <> · {payload.record.source}</>}</p>
        {imported.error && <ErrorBox text={imported.error}/>}
        {payload ? <dl className="shooting-import-status">
          <div><dt>Player positions</dt><dd>{payload.coverage.positions?"Available":"Unavailable"}</dd></div>
          <div><dt>Ball path</dt><dd>{payload.coverage.ball?"Available":"Unavailable"}</dd></div>
          <div><dt>Ball height</dt><dd>{payload.coverage.ball_height?"Available":"Unavailable"}</dd></div>
          <div><dt>Game metrics</dt><dd>{payload.coverage.metrics?"Available":"Unavailable"}</dd></div>
        </dl> : <Notice>No tracking source has been imported for this game.</Notice>}
      </> : <Pending/>}
    </Panel>
    {payload && game.data && <>
      {mode!=="metrics" && (payload.record.frames.length ? <TrackingPlayback key={`${id}:${payload.record.source}:${payload.record.frames.length}`} payload={payload} game={game.data} id={id}/> : <Panel title="Court playback"><Notice>The imported file contains no position frames.</Notice></Panel>)}
      {mode!=="playback" && <GameMetrics rows={payload.record.metrics} players={game.data.players} game={game.data.game}/>}
    </>}
  </div>;
}

function frameAt(frames: Frame[], time: number) {
  let low = 0;
  let high = frames.length;
  while (low + 1 < high) {
    const next = (low+high) >>> 1;
    if (frames[next].t_ms <= time) low = next;
    else high = next;
  }
  return low;
}

function TrackingPlayback({ payload,game,id }: { payload: TrackingFile; game: GameInfo; id: string }) {
  const frames = payload.record.frames;
  const events = useMemo(()=>[...payload.record.events].sort((a,b)=>a.t_ms-b.t_ms),[payload.record.events]);
  const players = new Map(game.players.map(row=>[row.person_id,row]));
  const [time,setTime] = useState(frames[0].t_ms);
  const [playing,setPlaying] = useState(false);
  const [court,setCourt] = useState("half");
  const [eventPage,setEventPage] = useState(0);
  const first = frames[0].t_ms;
  const last = frames[frames.length-1].t_ms;
  const index = frameAt(frames,time);
  const frame = frames[index];
  const following = frames[index+1];
  const gap = time-frame.t_ms>500;
  const event = frame.event_id ? events.find(item=>item.id===frame.event_id) : events.find(item=>item.period===frame.period && Math.abs(item.t_ms-time)<=250);
  const point = frame.ball ?? frame.positions[0];
  const flip = court==="half" && Boolean(point&&point.y>47);
  const onCourt = (coordinate: {x:number;y:number}) => court==="full" || (flip?coordinate.y>=47:coordinate.y<=47);
  const project = (coordinate:{x:number;y:number})=>({x:(flip?50-coordinate.x:coordinate.x)*10,y:(flip?94-coordinate.y:coordinate.y)*10});
  const visibleBall = frame.ball && onCourt(frame.ball) ? project(frame.ball) : null;
  // Retain only contiguous measured positions so any gap breaks the ball trail.
  const trajectory: string[] = [];
  if(visibleBall && !gap) {
    for(let cursor=index;cursor>=0&&frame.t_ms-frames[cursor].t_ms<=900;cursor--) {
      const sample=frames[cursor];
      if(!sample.ball || sample.period!==frame.period || (cursor<index&&frames[cursor+1].t_ms-sample.t_ms>500) || !onCourt(sample.ball)) break;
      const marker=project(sample.ball); trajectory.unshift(`${marker.x},${marker.y}`);
    }
  }
  useEffect(()=>{
    if(!playing)return;
    let animation=0;
    let previous:number|undefined;
    const tick=(now:number)=>{
      const elapsed=previous==null?0:Math.min(100,now-previous);
      previous=now;
      setTime(value=>Math.min(last,value+elapsed));
      animation=requestAnimationFrame(tick);
    };
    animation=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(animation);
  },[playing,last]);
  useEffect(()=>{if(time>=last)setPlaying(false);},[time,last]);
  const seek=(value:number)=>{setPlaying(false);setTime(value);};
  const seconds = `${Math.floor(frame.seconds_remaining/60)}:${String(Math.floor(frame.seconds_remaining%60)).padStart(2,"0")}`;
  return <Panel title="Court playback" action={<Selection title="View" name="court" value={court} change={setCourt} options={[["half","Active half"],["full","Full court"]]}/> }>
    <div className="shooting-tracking-layout">
      <svg viewBox={`0 0 500 ${court==="full"?940:470}`} className="shooting-court" role="img" aria-label="Tracked player positions and ball path. Current frame details are below.">
        <rect width="500" height={court==="full"?940:470} className="shooting-court-floor"/><CourtMarkings full={court==="full"}/>
        {!gap && trajectory.length>1 && <polyline points={trajectory.join(" ")} className="tracking-trail"/>}
        {!gap && frame.positions.filter(onCourt).map(position=>{
          const marker=project(position);
          const home=players.get(position.person_id)?.team_id===game.game.home_team_id;
          const name=str(players.get(position.person_id),"display_name",position.person_id);
          return <g key={position.person_id} className={home?"tracking-home":"tracking-away"}>
            <circle cx={marker.x} cy={marker.y} r="9"/><title>{name}</title><text x={marker.x} y={marker.y-14} textAnchor="middle">{name.split(" ").at(-1)}</text>
          </g>;
        })}
        {!gap && visibleBall && <circle className="tracking-ball" cx={visibleBall.x} cy={visibleBall.y} r="5"><title>Ball{frame.ball?.z!=null?` · ${format(frame.ball.z)} ft high`:""}</title></circle>}
      </svg>
      <div className="tracking-frame">
        <h3>{gap ? "Tracking gap" : `Period ${frame.period} · ${seconds}`}</h3>
        {gap ? <p className="caption">No positions measured at this time.</p> : <>
          {event && <p>{event.label}{event.action_number!=null && <> · <a className="text-link" href={href("game",id,{action:String(event.action_number)})}>Action {event.action_number}</a></>}</p>}
          <p className="caption">{format(frame.positions.length)} player positions · {frame.ball?"Ball tracked":"Ball unavailable"}{frame.ball?.z!=null?` · ${format(frame.ball.z)} ft high`:""}</p>
          <Table rows={frame.positions as unknown as Row[]} label="Tracked players in the current frame" columns={[
            {field:"person_id",label:"Player",cell:row=><PersonLink row={players.get(row.person_id)??row}/>},"x","y",
          ]}/>
        </>}
      </div>
    </div>
    <div className="tracking-scrubber">
      <button className="control" type="button" disabled={index===0} onClick={()=>seek(frames[index-1].t_ms)} aria-label="Previous frame"><ChevronLeft size={16}/></button>
      <button className="control primary" type="button" disabled={last===first} onClick={()=>{if(time>=last) { setTime(first); setPlaying(true); } else setPlaying(value=>!value);}}>{playing?<Pause size={16}/>:<Play size={16}/>} {playing?"Pause":"Play"}</button>
      <button className="control" type="button" disabled={!following} onClick={()=>seek(following.t_ms)} aria-label="Next frame"><ChevronRight size={16}/></button>
      <label><span className="sr-only">Tracking timeline</span><input type="range" min={first} max={last} step="1" value={Math.round(time)} onChange={event=>seek(Number(event.target.value))}/></label>
      <span>{format((time-first)/1000)} / {format((last-first)/1000)} s</span>
    </div>
    {events.length>0 && <details><summary>Provider event timeline</summary>
      <Table rows={events.slice(eventPage*20,(eventPage+1)*20) as unknown as Row[]} label="Tracking event timeline" columns={[
        {field:"label",label:"Event",cell:row=><button type="button" className="shooting-text-button" onClick={()=>seek(getNumber(row,"t_ms"))}>{str(row,"label")}</button>},
        "period","seconds_remaining","action_number",
      ]}/>
      <Pager page={eventPage} previous={()=>setEventPage(eventPage-1)} next={()=>setEventPage(eventPage+1)} hasNext={(eventPage+1)*20<events.length}/>
    </details>}
  </Panel>;
}

function GameMetrics({ rows, players, game }: { rows: Row[]; players: Row[]; game: Row }) {
  const groups = [...new Set(rows.map(row=>str(row,"group")))].sort();
  const [selected,setSelected] = useState("");
  const [page,setPage] = useState(0);
  const group = groups.includes(selected)?selected:groups[0];
  const scoped = rows.filter(row=>row.group===group);
  const labels = new Map(players.map(row=>[row.person_id,row]));
  const subject = (row: Row): ReactNode => {
    if(row.person_id) return <PersonLink row={labels.get(row.person_id)??row}/>;
    const name=game.home_team_id===row.team_id?game.home_name:game.away_name;
    return <TeamLink row={{team_id:row.team_id,team_name:name}}/>;
  };
  return <Panel title="Game-level tracking metrics" action={groups.length?<Selection title="Group" name="tracking_group" value={group} options={groups.map(name=>[name,pretty(name)])} change={value=>{setSelected(value);setPage(0);}}/>:undefined}>
    {scoped.length ? <>
      <Table rows={scoped.slice(page*30,(page+1)*30)} label="Imported game tracking metrics" columns={[
        {field:"subject",cell:subject},{field:"opponent_id",label:"Opponent",cell:row=>row.opponent_id?<PersonLink row={labels.get(row.opponent_id)??{person_id:row.opponent_id}}/>:"—"},
        "name","value","unit",
      ]}/>
      <Pager page={page} previous={()=>setPage(page-1)} next={()=>setPage(page+1)} hasNext={(page+1)*30<scoped.length}/>
    </> : <Notice>The imported file has no game-level metric groups.</Notice>}
  </Panel>;
}
