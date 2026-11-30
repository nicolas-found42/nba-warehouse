import { Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { dateLabel, display, href, num, pretty, request, str, type Row, useQuery } from "./api";
import { collectOutputPages } from "./research-output";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, Table, TeamLink } from "./ui";

const kinds = [
  ["Field goals", [
    ["field_goal", "All field goal attempts"], ["made_field_goal", "Made field goals"], ["missed_field_goal", "Missed field goals"],
    ["two_point_attempt", "Two-point attempts"], ["made_two_pointer", "Made two-pointers"], ["missed_two_pointer", "Missed two-pointers"],
    ["three_point_attempt", "Three-point attempts"], ["made_three_pointer", "Made three-pointers"], ["missed_three_pointer", "Missed three-pointers"],
  ]],
  ["And-one plays", [
    ["and_one_opportunity", "All and-one opportunities"], ["and_one_converted", "All converted and-ones"],
    ["and_one_opportunity_3", "Three-point play opportunities"], ["and_one_converted_3", "Completed three-point plays"],
    ["and_one_opportunity_4", "Four-point play opportunities"], ["and_one_converted_4", "Completed four-point plays"],
  ]],
  ["Free throws", [
    ["free_throw", "All free throw attempts"], ["made_free_throw", "Made free throws"], ["missed_free_throw", "Missed free throws"],
  ]],
  ["Rebounds and credits", [
    ["rebound", "All rebounds"], ["offensive_rebound", "Offensive rebounds"], ["defensive_rebound", "Defensive rebounds"],
    ["assist", "Assists"], ["credited_steal", "Steals"], ["credited_block", "Blocks"],
  ]],
  ["Turnovers", [
    ["turnover", "All turnovers"], ["offensive_foul", "Offensive fouls"], ["bad_pass", "Bad-pass turnovers"], ["lost_ball", "Lost-ball turnovers"],
    ["traveling", "Traveling"], ["palming", "Palming"], ["double_dribble", "Double dribbles"],
  ]],
  ["Other events", [
    ["steal", "Standalone steal events"], ["block", "Standalone block events"], ["foul", "Fouls"], ["substitution", "Substitutions"],
    ["timeout", "Timeouts"], ["violation", "Violations"], ["jump_ball", "Jump balls"],
  ]],
] as const;

const stages = [
  ["", "All stages"], ["Regular", "Regular season"], ["Playoffs", "Playoffs"], ["PlayIn", "Play-in"],
  ["regular_playoffs", "Regular season and playoffs"], ["Cup", "Cup final"], ["Preseason", "Preseason"], ["AllStar", "All-Star"], ["Exhibition", "Exhibition"],
];

const clockBuckets = [["", "Any time"], ["over_6", "More than 6 minutes"], ["three_to_six", "3:00 to 6:00 inclusive"], ["under_3", "Less than 3 minutes"]];
const scoreStates = [["", "Any score"], ["ahead", "Ahead"], ["behind", "Behind"], ["tied", "Tied"]];
const marginBuckets = [["", "Any margin"], ["within_5", "0 to 5 points"], ["six_to_ten", "6 to 10 points"], ["over_10", "More than 10 points"]];
const creditedLabels: Record<string, string> = { assist: "Assist", credited_block: "Block", credited_steal: "Steal" };
type Results = {
  rows: Row[];
  matching: number;
  matched_events: number;
  attributed: number;
  offset: number;
  limit: number;
  more: boolean;
  coverage: { fixtures: number; games_with_events: number; games_with_held_events: number };
};

function eventClock(row: Row) {
  if (row.untimed === true) return "Untimed";
  const seconds = num(row, "seconds_remaining");
  if (seconds === null) return "—";
  const tenths = Math.floor(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const remainder = tenths % 600;
  const whole = String(Math.floor(remainder / 10)).padStart(2, "0");
  return minutes + ":" + whole + (remainder % 10 ? "." + (remainder % 10) : "");
}

function phase(row: Row) {
  const period = num(row, "period") ?? 0;
  const regulation = num(row, "regulation_periods") ?? 4;
  if (period > regulation) return "OT " + (period - regulation);
  return "P" + period;
}

function eventLabel(row: Row) {
  if (row.action_kind === "field_goal") {
    const points = row.field_goal_value == null ? "Field goal" : str(row, "field_goal_value") + "-point shot";
    const result = row.shot_made === true ? "made" : row.shot_made === false ? "missed" : "outcome unavailable";
    return points + " · " + result;
  }
  return pretty(str(row, "action_kind"));
}

function marginLabel(value: number | null) {
  if (value === null) return "—";
  return value === 0 ? "Tied" : value > 0 ? "+" + value : "−" + Math.abs(value);
}

export function EventFinder({ generation, parameters }: { generation: string; parameters: URLSearchParams }) {
  return <EventSearch key={parameters.toString()} generation={generation} parameters={parameters}/>;
}

function EventSearch({ generation, parameters }: { generation: string; parameters: URLSearchParams }) {
  const [record, setRecord] = useState<Row>();
  const values = Object.fromEntries(parameters);
  const mode = values.mode === "players" ? "players" : "events";
  const inputNumber = (key: string) => values[key] ? Number(values[key]) : undefined;
  const query = {
    mode, kind: values.kind ?? "", stage: values.stage ?? "", period: values.period ?? "",
    player: values.player ?? "", team: values.team ?? "", opponent: values.opponent ?? "",
    season_from: values.season_from ?? "", season_to: values.season_to ?? "",
    date_from: values.date_from ?? "", date_to: values.date_to ?? "",
    clock_min: inputNumber("clock_min"), clock_max: inputNumber("clock_max"),
    clock_bucket: values.clock_bucket ?? "", score_after: values.score_after ?? "", margin_after: values.margin_after ?? "",
    offset: inputNumber("offset") ?? 0,
  };
  const result = useQuery<Results>(parameters.has("run") ? { action: "feature", area: "event_finder", query } : null, generation);
  const data = result.data;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entries = [...new FormData(event.currentTarget)]
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== "");
    window.location.hash = href("event-finder", undefined, { ...Object.fromEntries(entries), run: "1" });
  }
  const page = (offset: number) => href("event-finder", undefined, { ...values, offset: String(offset) });
  const allRows = () => {
    if ((data?.matching ?? 0) > 10_000) throw new Error("Narrow the filters to 10,000 rows or export the current page.");
    return collectOutputPages(offset => request<Results>({
      action: "feature", area: "event_finder", generation, query: { ...query, offset },
    }));
  };
  const select = (name: string, label: string, options: string[][]) =>
    <label>{label}<select className="control" name={name} aria-label={label} defaultValue={values[name] ?? ""}>
      {options.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </select></label>;

  return <>
    <div className="headline"><h1>Event finder</h1></div>
    <Panel title="Play-by-play filters">
      <form onSubmit={apply}>
        <div className="filters">
          <label>Show<select className="control" name="mode" defaultValue={mode}>
            <option value="events">Individual events</option>
            <option value="players">Rank players by matching events</option>
          </select></label>
          <label>Event type<select className="control" name="kind" defaultValue={query.kind}>
            <option value="">All events</option>
            {kinds.map(([group, options]) => <optgroup key={group} label={group}>
              {options.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
            </optgroup>)}
          </select></label>
          <label>Player<input className="control" name="player" defaultValue={query.player} placeholder="Full name or Atlas ID" /></label>
          <label>Event team<input className="control" name="team" defaultValue={query.team} placeholder="Name, abbreviation or ID" /></label>
          <label>Opponent<input className="control" name="opponent" defaultValue={query.opponent} placeholder="Name, abbreviation or ID" /></label>
        </div>
        <div className="filters">
          <label>From season<input className="control" name="season_from" defaultValue={query.season_from} placeholder="2023-24" /></label>
          <label>Through season<input className="control" name="season_to" defaultValue={query.season_to} placeholder="2023-24" /></label>
          <label>From date<input className="control" name="date_from" type="date" defaultValue={query.date_from} /></label>
          <label>Through date<input className="control" name="date_to" type="date" defaultValue={query.date_to} /></label>
          <label>Stage<select className="control" name="stage" defaultValue={query.stage}>
            {stages.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </select></label>
        </div>
        <div className="filters">
          <label>Period<select className="control" name="period" defaultValue={query.period}>
            <option value="">All periods</option>
            {[1, 2, 3, 4].map(period => <option key={period} value={period}>Period {period}</option>)}
            <option value="ot">Overtime</option>
          </select></label>
          {select("clock_bucket", "Time remaining", clockBuckets)}
          {select("score_after", "Score after play", scoreStates)}
          {select("margin_after", "Margin after play", marginBuckets)}
        </div>
        <details className="panel-caption" open={Boolean(values.clock_min || values.clock_max)}>
          <summary>Exact clock range</summary>
          <div className="filters">
            <label>Minimum seconds remaining<input className="control" name="clock_min" type="number" min="0" max="1200" step="any" defaultValue={values.clock_min} /></label>
            <label>Maximum seconds remaining<input className="control" name="clock_max" type="number" min="0" max="1200" step="any" defaultValue={values.clock_max} /></label>
          </div>
        </details>
        <div className="inline-actions"><button className="control primary"><Search size={15}/> Find events</button></div>
      </form>
      <p className="panel-caption">Score and margin use the event team’s perspective. Clock filters cover timed periods. Assists, steals and blocks use recorded player credits.</p>
    </Panel>
    {result.error ? <ErrorBox text={result.error}/> : data ? <Panel title={mode === "players" ? "Player totals" : "Matching events"}>
      <p className="panel-caption">
        {data.matched_events.toLocaleString()} {data.matched_events === 1 ? "matching event" : "matching events"} · {data.attributed.toLocaleString()} with an identified player.
        {" "}Play-by-play available for {data.coverage.games_with_events.toLocaleString()} of {data.coverage.fixtures.toLocaleString()} games in scope.
        {data.coverage.games_with_held_events > 0 && <> {data.coverage.games_with_held_events.toLocaleString()} fixtures in that scope have events withheld by the warehouse.</>}
      </p>
      {mode === "players" ? <Table label="Event finder player totals" rows={data.rows} columns={[
        "rank",
        { field: "display_name", label: "Player", cell: row => <PersonLink row={row}/> },
        { field: "events", label: "Matched events", cell: row => <a className="text-link"
          href={href("event-finder", undefined, { ...values, player: str(row, "person_id"), mode: "events", offset: "0" })}>
          {Number(row.events).toLocaleString()}
        </a> },
        { field: "games", label: "Games with matching events" },
      ]} research={{ key: "event-finder:players", title: "Event finder player totals", allRows }}/>
      : <Table label="Event finder results" rows={data.rows} onRow={setRecord} columns={[
        { field: "game_date", label: "Game and event", cell: row => <a className="text-link"
          href={href("game", str(row, "game_id"), { period: str(row, "period"), action: str(row, "action_number") })}
          aria-label={str(row, "away_name") + " at " + str(row, "home_name") + ", event " + str(row, "action_number")}>
          {dateLabel(str(row, "game_date"), true)}
        </a> },
        { field: "period", label: "Period", cell: phase },
        { field: "seconds_remaining", label: "Clock", cell: eventClock },
        { field: "action_kind", label: "Event", cell: row => query.kind.startsWith("and_one_")
          ? query.kind.startsWith("and_one_converted") ? "And-one converted" : "And-one opportunity"
          : creditedLabels[query.kind] ?? eventLabel(row) },
        { field: "display_name", label: "Player", cell: row => row.person_id != null ? <PersonLink row={row}/> : "—" },
        { field: "team_name", label: "Event team", cell: row => <TeamLink row={row}/> },
        { field: "opponent_name", label: "Opponent", cell: row => <TeamLink row={row} field="opponent_id" name="opponent_name"/> },
        { field: "score_margin_before", label: "Margin before", cell: row => marginLabel(num(row, "score_margin_before")) },
        { field: "score_margin_after", label: "Margin after", cell: row => marginLabel(num(row, "score_margin_after")) },
        "description",
      ]} research={{ key: "event-finder:events", title: "Event finder results", allRows }}/>}
      {data.matching > data.limit && <nav className="pagination" aria-label="Event finder pages">
        <a aria-disabled={data.offset === 0} href={data.offset ? page(Math.max(0, data.offset - data.limit)) : undefined}>Previous</a>
        <span>{data.rows.length ? display(data.offset + 1) + "–" + display(data.offset + data.rows.length) + " of " : ""}{data.matching.toLocaleString()}</span>
        <a aria-disabled={!data.more} href={data.more ? page(data.offset + data.limit) : undefined}>Next</a>
      </nav>}
    </Panel> : parameters.has("run") ? <Pending/> : <Notice>Choose a season, player, matchup or event type to search.</Notice>}
    {record && <RecordDrawer row={record} onClose={() => setRecord(undefined)}/>}
  </>;
}
