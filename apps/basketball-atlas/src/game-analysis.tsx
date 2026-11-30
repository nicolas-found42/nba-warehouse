import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { display, num, str, timestampLabel, type Row, useQuery } from "./api";
import type { ScorePoint } from "./charts";
import { ErrorBox, Notice, Panel, Pending, PersonLink, Table } from "./ui";

const percent = (value: number) => new Intl.NumberFormat("en-US", {
  style: "percent", maximumFractionDigits: 1,
}).format(value);

function ratio(numerator: number | null, denominator: number | null) {
  return numerator != null && denominator != null && denominator > 0 ? numerator / denominator : null;
}

function add(left: number | null, right: number | null) {
  return left == null || right == null ? null : left + right;
}

function boxMetric(row: Row, field: string, opponent?: Row) {
  const published = num(row, field);
  if (published != null) return { value: published, computed: false };
  const fga = num(row, "fga");
  const fta = num(row, "fta");
  const rebounds = num(row, "oreb");
  const threes = num(row, "fg3m");
  let value: number | null = null;
  switch (field) {
    case "efg_pct":
      value = ratio(add(num(row, "fgm"), threes == null ? null : threes / 2), fga);
      break;
    case "ts_pct":
      value = ratio(num(row, "points") ?? num(row, "pts"), 2 * (add(fga, fta == null ? null : fta * .44) ?? 0));
      break;
    case "fta_rate":
      value = ratio(fta, fga);
      break;
    case "oreb_pct":
      value = opponent ? ratio(rebounds, add(rebounds, num(opponent, "dreb"))) : null;
      break;
    case "tm_tov_pct":
      value = ratio(num(row, "tov"), num(row, "poss"));
      break;
  }
  return { value, computed: value != null };
}

type BoxMode = "Advanced" | "Four Factors" | "Scoring";
type Metric = [field: string, label: string, ratio?: boolean];
const teamAdvanced: Metric[] = [
  ["off_rating", "Off. rating"], ["def_rating", "Def. rating"], ["net_rating", "Net rating"],
  ["pace", "Pace"], ["poss", "Possessions"], ["efg_pct", "eFG%", true],
  ["ts_pct", "TS%", true], ["ast_pct", "AST%", true], ["pie", "PIE", true],
];
const playerAdvanced: Metric[] = [
  ["num_minutes", "MIN"], ["plus_minus", "+/−"], ["off_rating", "Off. rating"],
  ["def_rating", "Def. rating"], ["net_rating", "Net rating"], ["pace", "Pace"],
  ["usg_pct", "USG%", true], ["efg_pct", "eFG%", true], ["ts_pct", "TS%", true],
  ["ast_pct", "AST%", true], ["tov_pct", "TOV%", true], ["reb_pct", "REB%", true], ["pie", "PIE", true],
];
const factors: Metric[] = [
  ["efg_pct", "eFG%", true], ["tm_tov_pct", "TOV%", true],
  ["oreb_pct", "OREB%", true], ["fta_rate", "FTA rate", true],
];
const scoring: Metric[] = [
  ["pts", "Points"], ["pts_paint", "Paint"], ["pts_fb", "Fast break"],
  ["pts_2nd_chance", "Second chance"], ["pts_off_tov", "Off turnovers"], ["bench_points", "Bench"],
  ["pct_pts_2pt", "% points on 2s", true], ["pct_pts_3pt", "% points on 3s", true],
  ["pct_pts_ft", "% points on FTs", true],
];

export function AdvancedBox({ mode, teams, players, teamName, onRecord }: {
  mode: BoxMode; teams: Row[]; players: Row[]; teamName: (id: string) => string;
  onRecord: (row: Row) => void;
}) {
  const metrics = mode === "Advanced" ? teamAdvanced : mode === "Four Factors" ? factors : scoring;
  const teamMetric = ([field, label, asRatio]: Metric, opponent?: (row: Row) => Row | undefined) => ({
    field,
    label,
    cell: (row: Row) => {
      const { value, computed } = boxMetric(row, field, opponent?.(row));
      if (value == null) return "—";
      return <span title={computed ? "Calculated in Atlas from the published box score" : "Published warehouse value"}>
        {asRatio ? percent(value) : display(value)}{computed && <sup aria-label="calculated">†</sup>}
      </span>;
    },
  });
  return <>
    <Panel title={mode === "Advanced" ? "Team advanced stats" : mode === "Scoring" ? "Team scoring breakdown" : "Four Factors by team"}>
      <Table label={mode + " team box score"} rows={teams} columns={[
        { field: "team_id", label: "Team", cell: row => teamName(str(row, "team_id")) },
        ...metrics.map(metric => teamMetric(metric, row => teams.find(team => team !== row))),
      ]} onRow={onRecord}/>
      {mode !== "Scoring" && <p className="panel-caption">† Calculated from available box-score inputs. A dash marks an unavailable value. Ratings are points per 100 possessions.</p>}
    </Panel>
    {mode === "Advanced" && teams.map(team => {
      const id = str(team, "team_id");
      return <Panel key={id} title={teamName(id)}>
        <Table label={teamName(id) + " advanced player box score"} rows={players.filter(row => str(row, "team_id") === id)} columns={[
          { field: "display_name", label: "Player", cell: row => <PersonLink row={row}/> },
          ...playerAdvanced.map(metric => teamMetric(metric)),
        ]} onRow={onRecord}/>
      </Panel>;
    })}
  </>;
}

type GameMoment = {
  start: number;
  end: number;
  label: string;
  score: string;
  points?: number;
  side?: "home" | "away";
};

export type ScoringPoint = ScorePoint & { clock: string };

function gameMoments(trace: ScoringPoint[], names: { home: string; away: string }) {
  const runs: GameMoment[] = [];
  const changes: GameMoment[] = [];
  let previous = { home: 0, away: 0 };
  let leader = 0;
  let run: GameMoment | undefined;
  for (const point of trace) {
    if (point.action == null) continue;
    const home = point.home - previous.home;
    const away = point.away - previous.away;
    const score = point.away + "–" + point.home;
    const time = point.label + " · " + point.clock;
    const side = home > 0 && away === 0 ? "home" : away > 0 && home === 0 ? "away" : undefined;
    if (side) {
      const points = side === "home" ? home : away;
      if (!run || run.side !== side) {
        if (run) runs.push(run);
        run = { start: point.action, end: point.action, side, points, label: time, score };
      } else {
        run.end = point.action;
        run.points = (run.points ?? 0) + points;
        run.score = score;
      }
    } else if (home !== 0 || away !== 0) {
      if (run) runs.push(run);
      run = undefined;
    }
    const current = Math.sign(point.home - point.away);
    const prior = Math.sign(previous.home - previous.away);
    if (current === 0 && prior !== 0 || current !== 0 && leader !== 0 && current !== leader) {
      const label = current === 0 ? "Game tied" : (current > 0 ? names.home : names.away) + " takes the lead";
      changes.push({ start: point.action, end: point.action, label: time + " · " + label, score });
    }
    if (current !== 0) leader = current;
    previous = point;
  }
  if (run) runs.push(run);
  return { runs, changes };
}

export function ScoringRuns({ trace, teams, home, away, teamName, onSelect }: {
  trace: ScoringPoint[]; teams: Row[]; home: string; away: string;
  teamName: (id: string) => string; onSelect: (start: number, end: number) => void;
}) {
  const names = { home: teamName(home), away: teamName(away) };
  const { runs, changes } = gameMoments(trace, names);
  const sorted = [...runs].sort((left, right) => (right.points ?? 0) - (left.points ?? 0));
  const keyRuns = [
    ...sorted.filter(run => run.side === "away").slice(0, 5),
    ...sorted.filter(run => run.side === "home").slice(0, 5),
  ];
  const momentRows = (moments: GameMoment[]): Row[] => moments.map(moment => ({
    ...moment, open: moment.start, run: moment.side ? names[moment.side] + " " + moment.points + "–0" : null,
  }));
  const open = {
    field: "open", label: "Replay", cell: (row: Row) => <button className="control" onClick={() => onSelect(Number(row.start), Number(row.end))}>Open plays</button>,
  };
  return <>
    <Panel title="Reported game flow">
      <Table label="Reported game flow" rows={teams} columns={[
        { field: "team_id", label: "Team", cell: row => teamName(str(row, "team_id")) },
        { field: "biggest_lead", label: "Largest lead" }, { field: "biggest_scoring_run", label: "Largest run" },
        { field: "lead_changes", label: "Lead changes" }, { field: "times_tied", label: "Times tied" },
      ]}/>
      <p className="panel-caption">Published box-score figures. Event-derived moments below can differ by source and run definition.</p>
    </Panel>
    {trace.length ? <div className="lab-grid">
      <Panel title="Longest unanswered runs">
        <Table label="Event-derived scoring runs" rows={momentRows(keyRuns)} columns={["run", { field: "label", label: "Starts in" }, { field: "score", label: "End score" }, open]}/>
      </Panel>
      <Panel title="Ties and lead changes">
        <Table label="Event-derived lead changes" rows={momentRows(changes)} columns={[{field:"label",label:"Moment"}, "score", open]}/>
      </Panel>
    </div> : <Notice>Event scoring moments are unavailable for this fixture.</Notice>}
  </>;
}

export function OfficialVideoLink({ id, season, action }: { id: string; season: string; action?: number }) {
  const [error, setError] = useState("");
  if (!/^00\d{8}$/.test(id) || !/^\d{4}-\d{2}$/.test(season)) return null;
  const params = action == null ? null : new URLSearchParams({
    GameEventID: String(action), GameID: id, Season: season, flag: "1",
  });
  const url = params
    ? "https://www.nba.com/stats/events?" + params
    : "https://www.nba.com/game/" + id;
  return <span>
    <a className="control button-link" href={url} target="_blank" rel="noreferrer"
      title={params ? "Opens NBA Stats. Clip availability varies by event." : undefined} onClick={event => {
      if (import.meta.env.DEV && window.__atlasHeadless) return;
      event.preventDefault();
      setError("");
      void invoke("atlas_open_official", {url}).catch(reason => setError(String(reason)));
    }}>{params ? "Open official event video" : "NBA game and highlights"} <ArrowUpRight size={13}/></a>
    {error && <span className="caption" role="alert">{error}</span>}
  </span>;
}

type ProbabilityEstimate = { samples: number; home_win: number; home_cover: number | null; push: number | null };
type ProbabilityPoint = {
  action: number; period: number; seconds: number; margin: number; final: boolean;
  estimate: ProbabilityEstimate | null;
};
type ProbabilityBundle = {
  reason?: string; points?: ProbabilityPoint[]; training_start?: number; training_end?: number;
  final_score?: { home: number; away: number };
  settled?: ProbabilityEstimate;
  line?: { handicap: number; source: string; book: string; quote: string; tip: string };
  calibration?: {
    season: number; brier: number | null; states: number; holdout_states: number;
    bins: { low: number; high: number; states: number; predicted: number; actual: number }[];
  };
  leverage?: { start: number; end: number; swing: number; period: number; offense_team_id: string }[];
  leverage_error?: string;
};

const probabilityModes = ["Win probability", "Cover probability"] as const;
type ProbabilityMode = typeof probabilityModes[number];

export function GameProbability({ id, generation, homeName, teamName, periodName, onSelect }: {
  id: string; generation: string; homeName: string;
  teamName: (id: string) => string; periodName: (period: number) => string;
  onSelect: (start: number, end: number) => void;
}) {
  const analysis = useQuery<ProbabilityBundle>({
    action: "feature", area: "game_analysis", query: { operation: "probability", game_id: id },
  }, generation);
  const [mode, setMode] = useState<ProbabilityMode>("Win probability");
  const [index, setIndex] = useState(0);
  const data = analysis.data;
  const points = useMemo(() => data?.points ?? [], [data]);
  const probabilityOf = (point: ProbabilityPoint) => {
    if (!point.estimate) return null;
    return mode === "Win probability" ? point.estimate.home_win : point.estimate.home_cover;
  };
  if (analysis.error) return <ErrorBox text={analysis.error}/>;
  if (!data) return <Pending text="Estimating from prior NBA games…"/>;
  const point = points[index] ?? points.at(-1);
  const estimate = point ? probabilityOf(point) : null;
  const span = Math.max(1, points.length - 1);
  const pos = (i: number) => 43 + 693 * i / span;
  const ordinate = (p: number) => 170 - 145 * p;
  const chartSegments: string[] = [];
  let segment: string[] = [];
  for (const [i, row] of points.entries()) {
    const value = probabilityOf(row);
    if (value == null) {
      if (segment.length) chartSegments.push(segment.join(" "));
      segment = [];
    } else segment.push(pos(i) + "," + ordinate(value));
  }
  if (segment.length) chartSegments.push(segment.join(" "));
  const source = data.line;
  const calibration = data.calibration;
  const leverage = data.leverage ?? [];
  return <>
    <Panel title="In-game probabilities" action={<span className="caption">Atlas empirical estimates</span>}>
      <div className="tabs" aria-label="Probability measure">
        {probabilityModes.map(value => <button key={value} className={mode === value ? "control active-control" : "control"}
          aria-pressed={mode === value} onClick={() => setMode(value)}>{value}</button>)}
      </div>
      {mode === "Cover probability" && (source
        ? <p className="panel-caption">{homeName} {source.handicap > 0 ? "+" : ""}{source.handicap} · {source.book} ({source.source}) · quoted {timestampLabel(source.quote)} · tip {timestampLabel(source.tip)}</p>
        : <Notice>No unambiguous pre-tip spread is eligible for this game.</Notice>)}
      {data.reason ? <Notice>{data.reason}{data.final_score && <> Final score {data.final_score.away}–{data.final_score.home}.</>}
        {mode === "Cover probability" && data.settled?.home_cover != null && <> {homeName} {data.settled.push ? "pushed" : data.settled.home_cover ? "covered" : "did not cover"} the spread.</>}</Notice>
      : (mode === "Win probability" || source) && <>
        <p className="panel-caption">Home team · {homeName}. Observed NBA outcomes from seasons beginning {data.training_start}–{data.training_end}, grouped by score margin and time in period. States below 40 comparable observations are omitted.</p>
        <svg viewBox="0 0 760 187" className="score-canvas" role="img" aria-label={mode + " for " + homeName}
          onPointerDown={event => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const x = (event.clientX - bounds.left) * 760 / bounds.width;
            setIndex(Math.max(0, Math.min(span, Math.round((x - 43) * span / 693))));
          }}>
          {[0, .5, 1].map(tick => <g key={tick}>
            <text x="36" y={ordinate(tick)} textAnchor="end" dominantBaseline="middle" fill="currentColor" fontSize="11">{tick * 100}%</text>
            <line x1="43" y1={ordinate(tick)} x2="736" y2={ordinate(tick)} stroke="currentColor" opacity=".25"/>
          </g>)}
          {points.map((entry, i) => i === 0 || points[i - 1].period !== entry.period
            ? <text x={pos(i)} y="184" fontSize="10" fill="currentColor" key={entry.action}>{periodName(entry.period)}</text> : null)}
          {chartSegments.map((path, i) => path.includes(" ")
            ? <polyline key={i} points={path} fill="none" stroke="#a63824" strokeWidth="2"/>
            : <circle key={i} cx={path.split(",")[0]} cy={path.split(",")[1]} r="3" fill="#a63824"/>)}
          {point && estimate != null && <circle cx={pos(index)} cy={ordinate(estimate)} r="5" fill="#a63824"/>}
        </svg>
        {point && <div className="inline-actions">
          <label>Event <input type="range" min={0} max={span} value={index} aria-label="Probability chart event"
            onChange={event => setIndex(Number(event.target.value))}/></label>
          <span className="caption">{periodName(point.period)} · {Math.floor(point.seconds / 60)}:{String(Math.floor(point.seconds % 60)).padStart(2, "0")} · {point.margin > 0 ? "+" : ""}{point.margin} home margin · {
            estimate == null ? "Estimate unavailable" : percent(estimate) + (point.final ? " final outcome" : " · " + point.estimate?.samples + " states")
          }{mode === "Cover probability" && point.estimate?.push != null ? " · " + percent(point.estimate.push) + " push" : ""}</span>
          <button className="control" onClick={() => onSelect(point.action, point.action)}>Open play</button>
        </div>}
      </>}
    </Panel>
    {calibration && <Panel title="Held-out reliability">
      <p className="panel-caption">NBA season starting {calibration.season} · {calibration.states.toLocaleString()} of {calibration.holdout_states.toLocaleString()} holdout states scored · Brier score {calibration.brier?.toFixed(3) ?? "unavailable"}. Lower Brier scores indicate more accurate probabilities.</p>
      <Table label="Held-out probability reliability" rows={calibration.bins.map(bin => ({
        range: bin.low + "–" + bin.high + "%", states: bin.states,
        expected: percent(bin.predicted), won: percent(bin.actual),
      }))} columns={[{field:"range",label:"Predicted range"}, "states", {field:"expected",label:"Mean estimate"}, {field:"won",label:"Actual home wins"}]}/>
    </Panel>}
    {data.points && <Panel title="Possession leverage">
      <p className="panel-caption">Atlas ranks eligible possessions by the absolute change in estimated home win probability from the opening score and clock to the end event.</p>
      {data.leverage_error ? <ErrorBox text={data.leverage_error}/> : leverage.length ? <Table label="Possession win probability swings" rows={leverage} columns={[
        {field:"period",label:"Period",cell:row=>periodName(Number(row.period))},
        {field:"offense_team_id",label:"Possession",cell:row=>teamName(str(row,"offense_team_id"))},
        {field:"swing",label:"Home win change",cell:row=>(Number(row.swing)*100).toFixed(1)+" pp"},
        {field:"end",label:"Replay",cell:row=><button className="control" onClick={()=>onSelect(Number(row.start),Number(row.end))}>Open plays</button>},
      ]}/> : <Notice>There are no audited possession intervals with estimates at both ends.</Notice>}
    </Panel>}
  </>;
}
