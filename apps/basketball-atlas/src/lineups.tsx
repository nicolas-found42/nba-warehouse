import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, href, num, str, useQuery, type Row } from "./api";
import { ErrorBox, Notice, Panel, Pending, Table } from "./ui";

const tabs = {
  units: "Lineups",
  subunits: "Pairs & trios",
  onoff: "On / off",
  finder: "Possession finder",
  context: "Play context",
} as const;

const starts = {
  period: "Opening play of period",
  made_basket: "After made basket",
  free_throws: "After made final free throw",
  defensive_rebound: "After defensive rebound",
  steal: "After steal",
  turnover: "After turnover",
  jump_ball: "After jump ball",
} as const;

const contexts = {
  transition: "Transition (scouted)",
  half_court: "Half-court (scouted)",
  putback: "Putback (scouted)",
  after_steal: "Quick play after a steal",
  after_defensive_rebound: "Quick play after a defensive rebound",
  quick_followup: "Quick offensive-rebound follow-up",
  unknown: "Unclassified",
} as const;

const outcomes = ["Made basket", "Made final free throw", "Defensive rebound", "Turnover", "Jump ball", "Period end"];
const selectionFields = ["season", "stage", "team", "opponent", "from", "to"] as const;
const filterFields = ["period", "min_clock", "max_clock", "min_margin", "max_margin", "start", "outcome",
  "side", "garbage", "clutch", "drop_heaves", "actor", "min_possessions", "common_games"] as const;

type Area = keyof typeof tabs;
type Filter = typeof selectionFields[number] | typeof filterFields[number];
type Filters = Record<Filter, string>;
type Labels = Array<{ game_id: string; action: number; context: string; source: string }>;
type Options = { seasons: Row[]; teams: Row[] };
type GameCoverage = Row & { periods: Row[]; box_comparison: Row[] };
type GameEvidence = { game_id: string; name: string; date: string };
type Results = {
  game_label?: string;
  games: GameCoverage[];
  players: Row[];
  units: Row[];
  subunits: Row[];
  matchups: Row[];
  unit_label: string;
  combinations: Row[];
  combination_players: string[];
  matching: Row;
  contexts: Row[];
  possessions: Row[];
  capped: boolean;
  found: number;
  total: number;
  dropped: number;
  lineup_possessions: number;
  unknown_garbage: number;
  page_size: number;
  imported: number;
};

const titles = {
  minutes: "Minutes",
  off: "Off. poss.",
  def: "Def. poss.",
  points_for: "Points for",
  points_against: "Points against",
  off_rating: "Off. rating",
  def_rating: "Def. rating",
  net_rating: "Net rating",
  game_count: "Games",
};

function filtersFrom(parameters: URLSearchParams): Filters {
  return Object.fromEntries([...selectionFields, ...filterFields].map(key => [key, parameters.get(key) ?? ""])) as Filters;
}

function ids(text: string | null): string[] {
  return text?.split(",").filter(Boolean) ?? [];
}

function clock(value: number | null) {
  if (value == null) return "—";
  return Math.floor(value / 60) + ":" + Math.floor(value % 60).toString().padStart(2, "0");
}

function decimal(value: number | null) {
  return value == null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function startName(row: Row) {
  const key = str(row, "start") as keyof typeof starts;
  return starts[key] ?? key;
}

function contextName(row: Row) {
  const key = str(row, "context") as keyof typeof contexts;
  return contexts[key] ?? key;
}

function GameLink({ row, throughEvent = false }: { row: Row; throughEvent?: boolean }) {
  const params = throughEvent ? { tab: "Overview", period: str(row, "period"), event: str(row, "end_action") } : undefined;
  return <a className="text-link" href={href("game", str(row, "game_id"), params)}>{str(row, "game", str(row, "name", str(row, "game_id")))}</a>;
}

function MetricsTable({ rows, title, unitPick, select, showTotal = false }: {
  rows: Row[]; title: string; unitPick?: (row: Row) => React.ReactNode; select: (row: Row) => void; showTotal?: boolean;
}) {
  const [order, setOrder] = useState({ field: showTotal ? "possessions" : "off", descending: true });
  const fields = showTotal ? { possessions: "Total poss.", ...titles } : titles;
  const sorted = [...rows].sort((left, right) => {
    const a = num(left, order.field);
    const b = num(right, order.field);
    if (a == null || b == null) {
      if (order.field === "label") return str(left, order.field).localeCompare(str(right, order.field)) * (order.descending ? -1 : 1);
      return (a == null ? 1 : 0) - (b == null ? 1 : 0);
    }
    return (a - b) * (order.descending ? -1 : 1);
  });
  return <Table rows={sorted} label={title} onRow={select} research={{ key: "lineups:" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title, source: "Atlas verified lineup and possession intervals" }}
    sort={{ ...order, onChange: field => setOrder(old => ({ field, descending: old.field === field ? !old.descending : field !== "label" })) }}
    columns={[
      { field: "label", label: title, cell: unitPick },
      ...Object.entries(fields).map(([field, label]) => ({ field, label, cell: (row: Row) => decimal(num(row, field)) })),
    ]} />;
}

function PlayerConditions({ players, initialOn, initialOff, onApply }: { players: Row[]; initialOn: string[]; initialOff: string[]; onApply: (on: string[], off: string[]) => void }) {
  const [on, setOn] = useState(initialOn);
  const [off, setOff] = useState(initialOff);
  const [person, setPerson] = useState("");
  const names = new Map(players.map(row => [str(row, "person_id"), str(row, "name")]));
  function add(state: "on" | "off") {
    if (person && !on.includes(person) && !off.includes(person)) (state === "on" ? setOn : setOff)(players => [...players, person]);
    setPerson("");
  }
  return <>
    <div className="filters"><label>Player
      <select className="control" value={person} onChange={event => setPerson(event.target.value)}>
        <option value="">Choose a player</option>
        {players.filter(row => !on.includes(str(row, "person_id")) && !off.includes(str(row, "person_id")))
          .slice().sort((left, right) => str(left, "name").localeCompare(str(right, "name")))
          .map(row => <option key={str(row, "person_id")} value={str(row, "person_id")}>{str(row, "name")}</option>)}
      </select></label>
      <button className="control" disabled={!person || on.length + off.length >= 10} onClick={() => add("on")}>Require on court</button>
      <button className="control" disabled={!person || on.length + off.length >= 10} onClick={() => add("off")}>Require off court</button>
      <button className="control primary" onClick={() => onApply(on, off)}>Compare</button>
    </div>
    <div className="inline-actions">
      {on.map(id => <button key={id} className="control" onClick={() => setOn(old => old.filter(item => item !== id))}>{names.get(id) ?? id} on ×</button>)}
      {off.map(id => <button key={id} className="control" onClick={() => setOff(old => old.filter(item => item !== id))}>{names.get(id) ?? id} off ×</button>)}
    </div>
  </>;
}

function PossessionDetails({ row }: { row: Row }) {
  const plays = Array.isArray(row.plays) ? row.plays as Row[] : [];
  const descriptions = Array.isArray(row.events) ? row.events as string[] : [];
  return <Panel title="Possession details" action={<GameLink row={row} throughEvent />}>
    <p className="subhead">{str(row, "offense")} · Q{str(row, "period")} · {clock(num(row, "start_clock"))}–{clock(num(row, "end_clock"))} · {str(row, "outcome")}</p>
    <Table rows={plays} columns={[
      { field: "action", label: "Action" }, { field: "context", label: "Play context", cell: contextName },
      { field: "points", label: "Points" }, { field: "source", label: "Scouting source" },
    ]} />
    {descriptions.length > 0 && <ol>{descriptions.map((text, index) => <li key={index}>{text}</li>)}</ol>}
  </Panel>;
}

function Coverage({ games }: { games: GameCoverage[] }) {
  const [active, setActive] = useState<GameCoverage>();
  return <Panel title="Game and period coverage">
    <Table rows={games} label="Game coverage" columns={[
      { field: "game", label: "Game", cell: row => <GameLink row={row} /> },
      { field: "game_date", label: "Date", cell: row => dateLabel(str(row, "game_date"), true) },
      { field: "possessions", label: "Verified possessions" },
      { field: "lineup_minutes", label: "Verified lineup minutes", cell: row => decimal(num(row, "lineup_minutes")) },
      { field: "administrative_points", label: "Separate free-throw points" },
    ]} onRow={row => setActive(row as GameCoverage)} />
    {active && <div>
      <h3>{str(active, "game")}</h3>
      <Table rows={active.periods} label="Period coverage" columns={[
        { field: "period", label: "Period" }, { field: "possessions", label: "Verified possessions" },
        { field: "lineup_seconds", label: "Verified lineup minutes", cell: row => decimal(Number(row.lineup_seconds) / 60) },
        { field: "reason", label: "Possession audit", cell: row => str(row, "reason", "Scoring and control checks passed") },
        { field: "first_error_action", label: "Audit action", cell: row => row.first_error_action == null ? "—" : <a className="text-link" href={href("game",str(active,"game_id"),{period:str(row,"period"),event:str(row,"first_error_action")})}>{str(row,"first_error_action")}</a> },
        { field: "lineup_reason", label: "Lineup audit" },
      ]} />
      <p className="subhead">Published box-score possession definitions can differ. Differences are shown for complete audited samples.</p>
      <Table rows={active.box_comparison} label="Published possession comparison" columns={[
        { field: "team", label: "Team" }, { field: "sample_possessions", label: "Audited sample" },
        { field: "published_possessions", label: "Published box score" }, { field: "difference", label: "Difference" },
      ]} />
    </div>}
  </Panel>;
}

function UnitEvidence({ row, matchups, pick, action }: { row: Row; matchups: Row[]; pick: (row: Row) => void; action?: React.ReactNode }) {
  const games = (Array.isArray(row.games) ? row.games : []) as GameEvidence[];
  return <Panel title={str(row, "label")} action={action}>
    {matchups.length > 0 && <MetricsTable title="Opposing unit" rows={matchups} select={pick} />}
    {Array.isArray(row.units) && row.units.length > 0 && <MetricsTable title="Underlying unit" rows={row.units as Row[]} select={pick} />}
    <Table label="Eligible games" rows={games} columns={[
      { field: "name", label: "Eligible game", cell: item => <GameLink row={item} /> },
      { field: "date", label: "Date", cell: item => dateLabel(str(item, "date"), true) },
    ]} />
  </Panel>;
}

export function Lineups({ id, generation, parameters }: { id: string; generation: string; parameters: URLSearchParams }) {
  const game = id || parameters.get("game") || "";
  const requested = parameters.get("view") as Area | null;
  const view: Area = requested && Object.hasOwn(tabs, requested) ? requested : "units";
  const routeSignature = parameters.toString();
  const applied = filtersFrom(parameters);
  const [draft, setDraft] = useState(() => applied);
  const [labels, setLabels] = useState<Labels>([]);
  const [importError, setImportError] = useState("");
  const [detail, setDetail] = useState<Row>();
  const [evidence, setEvidence] = useState<Row>();
  const [showCoverage, setShowCoverage] = useState(false);
  const include = ids(parameters.get("included"));
  const exclude = ids(parameters.get("excluded"));
  const unit = ids(parameters.get("unit"));
  const subunitSize = parameters.get("size") === "3" ? 3 : 2;
  const page = Math.max(0, Math.min(1000000, Number(parameters.get("page")) || 0));
  const options = useQuery<Options>({ action: "feature", area: "lineups", query: { mode: "options", season: game ? "" : draft.season, game } }, generation);
  const ready = Boolean(game || applied.season && applied.team);
  const numeric = (key: Filter) => applied[key] === "" ? undefined : Number(applied[key]);
  const request = ready ? { action: "feature", area: "lineups", query: {
    ...applied, game, page, unit, included: include, excluded: exclude, labels,
    period: numeric("period"), min_clock: numeric("min_clock"), max_clock: numeric("max_clock"),
    min_margin: numeric("min_margin"), max_margin: numeric("max_margin"),
    min_possessions: numeric("min_possessions") ?? 0,
    subunit_size: view === "subunits" ? subunitSize : undefined,
    clutch: applied.clutch === "1", drop_heaves: applied.drop_heaves === "1", common_games: applied.common_games === "1",
  } } : null;
  const result = useQuery<Results>(request, generation);
  const data = result.data;

  useEffect(() => {
    setDraft(filtersFrom(new URLSearchParams(routeSignature)));
    setDetail(undefined);
    setEvidence(undefined);
  }, [routeSignature]);

  useEffect(() => { setLabels([]); setImportError(""); }, [game]);

  function link(changes: Record<string, string>) {
    const next = { ...Object.fromEntries(parameters), ...changes };
    return href("lineups", id || undefined, Object.fromEntries(Object.entries(next).filter(([,value]) => value !== "")));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const keepSeed = view === "subunits" && draft.team === applied.team && draft.season === applied.season;
    window.location.hash = link({ ...draft, page: "", unit: keepSeed ? unit.join(",") : "", included: draft.team === applied.team ? (parameters.get("included") ?? "") : "",
      excluded: draft.team === applied.team ? (parameters.get("excluded") ?? "") : "" });
  }
  function update(field: Filter, value: string) {
    setDraft(old => ({ ...old, [field]: value,
      ...(field === "season" && value !== old.season ? { team: "", opponent: "", actor: "" } : {}),
      ...(field === "team" && value !== old.team ? { actor: "" } : {}) }));
  }
  function pickUnit(row: Row) {
    const players = Array.isArray(row.players) ? row.players as string[] : [];
    window.location.hash = link({ unit: players.join(",") });
  }
  async function importLabels(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error("Choose a JSON file smaller than 1 MB.");
      const content: unknown = JSON.parse(await file.text());
      if (!Array.isArray(content) || !content.length || content.length > 5000 || content.some(row => !row
        || typeof row.game_id !== "string" || typeof row.action !== "number" || !Number.isInteger(row.action)
        || !["transition","half_court","putback"].includes(row.context) || typeof row.source !== "string" || !row.source.trim())) {
        throw new Error("Use an array of game_id, action, context and source records. Context must be transition, half_court or putback.");
      }
      setLabels(content as Labels);
      setImportError("");
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  }

  const selectedUnit = data?.units.find(row => Array.isArray(row.players) && row.players.join(",") === unit.join(","));
  return <>
    {game && <div className="crumbs"><a className="text-link" href={href("game", game)}>Back to game</a>
      <a className="text-link" href={href("lineups")}>All lineup analysis</a></div>}
    <div className="headline"><div><h1>Lineup analysis</h1>
      <p className="subhead">{data?.game_label ?? "Compare NBA units and explore the possessions behind their results."}</p></div></div>
    <nav className="tabs" aria-label="Lineup analysis views">{Object.entries(tabs).map(([key, label]) =>
      <a key={key} href={link({ view: key, page: "" })} aria-current={view === key ? "page" : undefined}>{label}</a>)}</nav>
    <Panel title="Sample">
      {options.error && <ErrorBox text={options.error} />}
      <form onSubmit={submit}>
        <div className="filters">
          {!game && <label>Season<select className="control" value={draft.season} required onChange={event => update("season",event.target.value)}>
            <option value="">Choose a season</option>
            {(options.data?.seasons ?? []).map(row => <option key={str(row,"season_year")}>{str(row,"season_year")}</option>)}
          </select></label>}
          <label>Team<select className="control" value={draft.team} required={!game} onChange={event => update("team",event.target.value)}>
            <option value="">{game ? "Home team" : "Choose a team"}</option>
            {(options.data?.teams ?? []).map(row => <option key={str(row,"team_id")} value={str(row,"team_id")}>{str(row,"name")}</option>)}
          </select></label>
          {!game && <>
            <label>Opponent<select className="control" value={draft.opponent} onChange={event => update("opponent",event.target.value)}>
              <option value="">Any</option>
              {(options.data?.teams ?? []).filter(row => str(row,"team_id") !== draft.team).map(row => <option key={str(row,"team_id")} value={str(row,"team_id")}>{str(row,"name")}</option>)}
            </select></label>
            <label>Stage<select className="control" value={draft.stage} onChange={event => update("stage",event.target.value)}>
              <option value="">All stages</option><option value="Regular">Regular season</option><option value="Playoffs">Playoffs</option><option value="PlayIn">Play-in</option><option value="Preseason">Preseason</option>
            </select></label>
            <label>From<input className="control" type="date" value={draft.from} onChange={event => update("from", event.target.value)} /></label>
            <label>Through<input className="control" type="date" value={draft.to} onChange={event => update("to", event.target.value)} /></label>
          </>}
          {(view === "units" || view === "subunits") && <label>Minimum possessions<input className="control" type="number" min="0" max="10000" value={draft.min_possessions}
            onChange={event => update("min_possessions", event.target.value)} /></label>}
          <button className="control primary" type="submit">Apply</button>
        </div>
        <details open={view === "finder" || view === "context"}><summary>Possession filters</summary>
          <div className="filters">
            <label>Side<select className="control" value={draft.side} onChange={event => update("side",event.target.value)}>
              <option value="">Offense and defense</option><option value="offense">Team on offense</option><option value="defense">Team on defense</option>
            </select></label>
            <label>Period<select className="control" value={draft.period} onChange={event => update("period",event.target.value)}>
              <option value="">All periods</option>{[1,2,3,4,5,6,7,8].map(period => <option key={period} value={period}>{period <= 4 ? "Q"+period : "OT"+(period-4)}</option>)}
            </select></label>
            <label>Opening play<select className="control" value={draft.start} onChange={event => update("start",event.target.value)}>
              <option value="">Any start</option>{Object.entries(starts).map(([key,value]) => <option key={key} value={key}>{value}</option>)}
            </select></label>
            <label>Outcome<select className="control" value={draft.outcome} onChange={event => update("outcome",event.target.value)}>
              <option value="">Any outcome</option>{outcomes.map(outcome => <option key={outcome}>{outcome}</option>)}
            </select></label>
            <label>Event player<select className="control" value={draft.actor} onChange={event => update("actor",event.target.value)}>
              <option value="">Any player</option>{(data?.players ?? []).map(row => <option key={str(row,"person_id")} value={str(row,"person_id")}>{str(row,"name")}</option>)}
            </select></label>
          </div>
          <div className="filters">
            {(["min_clock","max_clock","min_margin","max_margin"] as const).map((field,index) => <label key={field}>
              {["Min. seconds left","Max. seconds left","Min. team margin","Max. team margin"][index]}
              <input className="control" type="number" step={index < 2 ? "0.1" : "1"} min={index < 2 ? 0 : -100} max={index < 2 ? 720 : 100}
                value={draft[field]} onChange={event => update(field,event.target.value)} />
            </label>)}
            <label>Garbage time<select className="control" value={draft.garbage} onChange={event => update("garbage",event.target.value)}>
              <option value="">Include all</option><option value="exclude">Competitive only</option><option value="only">Garbage time only</option><option value="unknown">Unclassified only</option>
            </select></label>
            <label><input type="checkbox" checked={draft.clutch === "1"} onChange={event => update("clutch",event.target.checked ? "1" : "")} /> Clutch only</label>
            <label><input type="checkbox" checked={draft.drop_heaves === "1"} onChange={event => update("drop_heaves",event.target.checked ? "1" : "")} /> Exclude projected heaves</label>
          </div>
          <p className="subhead">Filters use the start of the possession. Clutch is within five points with five minutes left in Q4 or overtime. Projected heaves start with four seconds or less in Q1–Q3.</p>
          <button className="control primary" type="submit">Apply possession filters</button>
        </details>
      </form>
    </Panel>
    {view === "context" && ready && <Panel title="Scouted play labels">
        <div className="filters"><label>Import scouted play labels<input className="control" type="file" accept=".json,application/json"
          onChange={event => { void importLabels(event.target.files?.[0]); event.target.value = ""; }} /></label>
          {labels.length > 0 && <button className="control" onClick={() => {setLabels([]);setImportError("");}}>Clear {labels.length} labels</button>}
        </div>
        <p className="subhead">JSON records require game_id, action, context and source. Supported contexts are transition, half_court and putback. Labels accepted in this result: {data?.imported ?? 0}.</p>
        {importError && <ErrorBox text={importError} />}
    </Panel>}
    {!ready && <Notice>Choose a season and a team to begin.</Notice>}
    {result.error && <ErrorBox text={result.error} />}
    {ready && !data && !result.error && <Pending text="Reconstructing possessions and lineups…" />}
    {data && <>
      <div className="metric-strip">
        <div><span>Games in sample</span><strong>{data.games.length}</strong></div>
        <div><span>Verified possessions</span><strong>{data.total}</strong></div>
        <div><span>Matching filters</span><strong>{data.found}</strong></div>
        <div><span>Matching with both lineups</span><strong>{data.lineup_possessions}</strong></div>
      </div>
      {data.capped && <Notice>Showing the latest 150 games in this selection. Narrow the date range for a complete sample.</Notice>}
      {data.games.length > 0 && data.total === 0 && <Notice>No periods passed the possession audit. Open game and period coverage below for details.</Notice>}
      {view === "units" && <>
        <Panel title="Five-player units">
          <p className="subhead">Minutes reflect all verified elapsed time in the selected games. Possessions and ratings follow the filters and are attributed to the unit at the terminal event. Ratings require a valid possession denominator.</p>
          <MetricsTable title="Unit" rows={data.units} select={pickUnit} unitPick={row => <button className="sort-button" onClick={() => pickUnit(row)}>{str(row,"label")}</button>} />
        </Panel>
        {unit.length > 0 && selectedUnit && <UnitEvidence row={evidence ?? selectedUnit} matchups={evidence ? [] : data.matchups} pick={setEvidence}
          action={!evidence && <a className="control button-link" href={link({ view: "subunits", page: "" })}>Rank its pairs and trios</a>} />}
        {evidence && <button className="control" onClick={() => setEvidence(undefined)}>Back to selected unit</button>}
      </>}
      {view === "subunits" && <>
        <Panel title={subunitSize === 2 ? "Pair rankings" : "Trio rankings"}>
          <div className="filters">
            <label>Players per unit<select className="control" value={subunitSize} onChange={event => { window.location.hash = link({ size: event.target.value }); }}>
              <option value={2}>Pairs</option><option value={3}>Trios</option>
            </select></label>
            {unit.length > 0 && <a className="control button-link" href={link({ unit: "" })}>Show all {subunitSize === 2 ? "pairs" : "trios"}</a>}
          </div>
          {unit.length > 0 && <p className="subhead">Players from {data.unit_label}.</p>}
          <p className="subhead">Minutes count verified time together across all lineups in this sample. Possessions and ratings follow the filters and use the lineup at the end of each possession.</p>
          {data.subunits.length > 0 ? <MetricsTable title={subunitSize === 2 ? "Pair" : "Trio"} rows={data.subunits} select={setEvidence} showTotal />
            : <Notice>No groups meet the sample and minimum possession filters.</Notice>}
        </Panel>
        {evidence && <UnitEvidence row={evidence} matchups={[]} pick={setEvidence} />}
      </>}
      {view === "onoff" && <Panel title="With or without">
        <div className="filters"><label><input type="checkbox" checked={applied.common_games === "1"} onChange={event => { window.location.hash = link({common_games:event.target.checked ? "1" : ""}); }} /> Require verified minutes for each selected player in every game</label></div>
        <PlayerConditions key={include.join(",") + "/" + exclude.join(",")} players={data.players} initialOn={include} initialOff={exclude}
          onApply={(on,off) => { window.location.hash = link({ included:on.join(","),excluded:off.join(","),page:"" }); }} />
        {data.combination_players.length > 0 && <>
          <p className="subhead">Player order is {data.combination_players.join(", ")}. Off-court totals include verified time in eligible games. Minutes reflect verified elapsed time, before possession filters.</p>
          <MetricsTable title="Requested condition" rows={[data.matching]} select={setEvidence} />
          <MetricsTable title="On / off combination" rows={data.combinations} select={setEvidence} />
          {evidence && <UnitEvidence row={evidence} matchups={[]} pick={setEvidence} />}
        </>}
      </Panel>}
      {view === "context" && <Panel title="Play context efficiency">
        <p className="subhead">Quick changes of possession use up to seven seconds from a steal or defensive rebound. Offensive-rebound follow-ups use up to three seconds to the next play. A possession can contribute to more than one row.</p>
        <Table label="Play context results" rows={data.contexts} research={{ key: "lineups:contexts", title: "Play context efficiency", source: "Atlas play reconstruction and local scouted labels" }} columns={[
          { field:"context",label:"Context",cell:contextName }, { field:"plays",label:"Plays" },
          { field:"possessions",label:"Distinct possessions" }, { field:"points",label:"Points" },
          { field:"points_per_play",label:"Points / play",cell:row => num(row,"points_per_play")?.toFixed(2) ?? "—" },
        ]} />
      </Panel>}
      {(view === "finder" || view === "context") && <Panel title="Possessions">
        <p className="subhead">{data.dropped} excluded by filters. Garbage-time status is unknown for {data.unknown_garbage} verified possessions. Competitive-only samples require confirmed status.</p>
        <Table rows={data.possessions} label="Possessions" onRow={setDetail} research={{ key: "lineups:possessions", title: "Verified possessions", source: "Atlas possession reconstruction" }} columns={[
          { field:"game",label:"Game",cell:row => <GameLink row={row} throughEvent /> }, { field:"side",label:"Side" },
          { field:"period",label:"Period" }, { field:"start_clock",label:"Start",cell:row => clock(num(row,"start_clock")) },
          { field:"end_clock",label:"End",cell:row => clock(num(row,"end_clock")) },
          { field:"start",label:"Opening play",cell:startName }, { field:"outcome",label:"Outcome" },
          { field:"team_margin",label:"Team margin" }, { field:"points",label:"Offensive points" },
        ]} />
        <div className="inline-actions">
          {page > 0 && <a className="control button-link" href={link({ page:String(page-1) })}><ChevronLeft size={14} />Previous</a>}
          {data.found > 0 && <span>{page * data.page_size + 1}–{Math.min((page+1)*data.page_size,data.found)} of {data.found}</span>}
          {(page+1)*data.page_size < data.found && <a className="control button-link" href={link({ page:String(page+1) })}>Next<ChevronRight size={14} /></a>}
        </div>
        {detail && <PossessionDetails row={detail} />}
      </Panel>}
      {showCoverage ? <Coverage games={data.games} /> : <button className="control" onClick={() => setShowCoverage(true)}>Show game and period coverage</button>}
    </>}
  </>;
}
