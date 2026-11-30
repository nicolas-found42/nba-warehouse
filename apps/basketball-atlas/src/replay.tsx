import { ArrowLeft, Clock3 } from "lucide-react";
import { useEffect, useState } from "react";
import { dateLabel, display, href, str, timestampLabel, type Row, useQuery } from "./api";
import { OddsTimeline } from "./odds-timeline";
import { historyLink } from "./records";
import { FollowButton, ScheduleGameTools } from "./scoreboard";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, RecordsLink, Table } from "./ui";

type ReplayBundle = { fixture: Row | null; roster: Row[]; injuries: Row[]; cutoff: string };
type OddsBundle = { rows: Row[]; unavailable: boolean };

const eastern = new Intl.DateTimeFormat("sv-SE", {
  year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",
  timeZone:"America/New_York",hourCycle:"h23",
});

function easternWallTime(iso: string) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.valueOf()) ? "" : eastern.format(date).replace(" ","T").slice(0,19);
}

function withEasternOffset(value: string, later: boolean) {
  const wall = value.length === 16 ? value+":00" : value;
  const matching = ["-04:00","-05:00"].map(offset=>wall+offset).filter(iso=>easternWallTime(iso)===wall);
  return later ? matching.at(-1) : matching[0];
}

function currentCutoff() {
  return new Date().toISOString();
}

export function Replay({ id, generation, parameters }: { id: string; generation: string; parameters: URLSearchParams }) {
  const [current] = useState(currentCutoff);
  const cutoff = parameters.get("cutoff") ?? current;
  const [input, setInput] = useState(easternWallTime(cutoff));
  const [comparison, setComparison] = useState(easternWallTime(parameters.get("compare") ?? ""));
  const [later,setLater] = useState(false);
  const [cutoffError,setCutoffError] = useState("");
  const repeatedHour = [input,comparison].some(value => value && withEasternOffset(value,false)!==withEasternOffset(value,true));
  const [record, setRecord] = useState<Row>();
  const result = useQuery<ReplayBundle>({action:"replay",id,cutoff},generation);
  const alternateCutoff = parameters.get("compare");
  const alternate = useQuery<ReplayBundle>(alternateCutoff ? {action:"replay",id,cutoff:alternateCutoff} : null,generation);
  const odds = useQuery<OddsBundle>({action:"feature",area:"scoreboard",query:{kind:"odds",id,cutoff}}, generation);
  const alternateOdds = useQuery<OddsBundle>(alternateCutoff ? {action:"feature",area:"scoreboard",query:{kind:"odds",id,cutoff:alternateCutoff}} : null,generation);
  useEffect(() => {
    if (!parameters.has("cutoff")) {
      window.history.replaceState(window.history.state, "", href("replay", id, { ...Object.fromEntries(parameters), cutoff }));
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }, [id, cutoff, parameters]);
  useEffect(() => {
    setInput(easternWallTime(cutoff));
    setComparison(easternWallTime(alternateCutoff ?? ""));
  }, [cutoff, alternateCutoff]);

  return <>
    <div className="crumbs"><a className="text-link" href={href("seasons")}><ArrowLeft size={15}/> Seasons</a><span>Fixture {id}</span></div>
    <div className="headline"><div><h1>Before Tip</h1><p className="subhead">Published schedule, roster and injury evidence at a cutoff.</p></div><Clock3 size={27}/></div>
    <form className="panel filters replay-filters" onSubmit={event => {
      event.preventDefault();
      const first=withEasternOffset(input,later), second=comparison?withEasternOffset(comparison,later):undefined;
      if(!first || comparison && !second) {
        setCutoffError("That time did not occur on the Eastern time clock. Choose a different time.");
        return;
      }
      setCutoffError("");
      window.location.hash=href("replay",id,{cutoff:first,...(second?{compare:second}:{})});
    }}>
      <label>Known at (Eastern time)<input className="control" type="datetime-local" step="1" required value={input} onChange={event => setInput(event.target.value)}/></label>
      <label>Compare with (optional)<input className="control" type="datetime-local" step="1" value={comparison} onChange={event => setComparison(event.target.value)}/></label>
      {repeatedHour && <label className="repeat-clock"><input type="checkbox" checked={later} onChange={event=>setLater(event.target.checked)}/> Use the second occurrence of the repeated hour</label>}
      <button className="control primary">Rewind</button>
    </form>
    {cutoffError && <ErrorBox text={cutoffError}/>}
    <p className="policy-text">Reports are limited to the eligible pregame window. The warehouse may use an earlier completed tip to establish eligibility; this view displays the published schedule.</p>
    <div className={alternateCutoff ? "replay-comparison" : ""}>
      <ReplayResult result={result} id={id} compact={!!alternateCutoff} onRecord={setRecord}/>
      {alternateCutoff && <ReplayResult result={alternate} id={id} compact onRecord={setRecord}/>}
    </div>
    <OddsPanel first={odds} second={alternateCutoff ? alternateOdds : undefined} cutoff={cutoff} alternateCutoff={alternateCutoff} onRecord={setRecord}/>
    <OddsTimeline id={id} generation={generation} cutoff={cutoff} comparison={alternateCutoff} onRecord={setRecord}/>
    <Panel title="Schedule and reporting references">
      <div className="short-links">
        <a href={historyLink("nba_schedule_fixture","game_id",id)}>Schedule changes for this game</a>
        <a href={historyLink("pregame_fixture","game_id",id)}>Latest fixture information</a>
        <a href={historyLink("injury_report_team_name")}>Team names used in reports</a>
      </div>
    </Panel>
    {record && <RecordDrawer row={record} onClose={() => setRecord(undefined)}/>}
  </>;
}

function ReplayResult({ result, onRecord, id, compact }: {result:{data?:ReplayBundle;error?:string};onRecord:(row:Row)=>void;id:string;compact:boolean}) {
  if (result.error) return <ErrorBox text={result.error}/>;
  if (!result.data) return <Pending/>;
  const { fixture, roster, injuries, cutoff } = result.data;
  if (!fixture) return <Notice>No fixture publication is available at {cutoff}.</Notice>;
  const sides = [
    { id:str(fixture,"away_team_id"), name:str(fixture,"away_name") },
    { id:str(fixture,"home_team_id"), name:str(fixture,"home_name") },
  ];
  return <div>
    <Panel title={str(fixture,"away_name") + " at " + str(fixture,"home_name")} action={<span className="caption">{dateLabel(str(fixture,"game_date"), true)}</span>}>
      <dl className="replay-summary"><div><dt>Cutoff</dt><dd>{timestampLabel(cutoff)}</dd></div>
        <div><dt>Published tip</dt><dd>{timestampLabel(str(fixture,"published_tip"))}</dd></div>
        <div><dt>Schedule evidence</dt><dd>{fixture.fixture_observed_at ? timestampLabel(str(fixture,"fixture_observed_at")) + " · " + display(fixture.fixture_source)
          : "Retrospective fixture fallback · no publication timestamp"}</dd></div></dl>
      {!compact && <div className="score-controls filters">
        <FollowButton kind="game" id={id} label={str(fixture,"away_name") + " at " + str(fixture,"home_name")}/>
        <ScheduleGameTools fixture={fixture}/>
      </div>}
    </Panel>
    <Panel title="Injury reports" action={<RecordsLink relation="injury_report_snapshot" column="game_id" value={id}/>}>
      {sides.map(side => {
        const reports=injuries.filter(row=>str(row,"team_id")===side.id);
        return <div className="team-report" key={side.id}><h3>{side.name}</h3>
          {reports[0]?.report_time != null && <p className="panel-caption">Report at {timestampLabel(str(reports[0],"report_time"))}</p>}
          <Table rows={reports} columns={[
            {field:"player_name",label:"Player or team notice",cell:row => <PersonLink row={row} name="player_name"/>},
            {field:"status",cell:row=><span className="availability-status">{display(row.status)}</span>},"reason",
            ...(compact ? [] : ["resolution_status","source"]),
          ]} onRow={onRecord}/>
        </div>;
      })}
    </Panel>
    <Panel title="Published rosters">
      {sides.map(side => <div className="team-report" key={side.id}><h3>{side.name}</h3>
        <Table rows={roster.filter(row=>str(row,"team_id")===side.id)} columns={[
          {field:"player_name",label:"Player",cell:row => row.in_person_dimension ? <PersonLink row={row} name="player_name"/> : <>{str(row,"player_name")} · unlinked</>},
          "jersey_number","position",
          ...(compact ? [] : [{field:"observed_at",label:"Available at (ET)",cell:(row:Row)=>timestampLabel(str(row,"observed_at"))},"availability_basis"]),
        ]} onRow={onRecord}/>
      </div>)}
    </Panel>
  </div>;
}

function OddsPanel({first,second,cutoff,alternateCutoff,onRecord}: {
  first:{data?:OddsBundle;error?:string}; second?:{data?:OddsBundle;error?:string}; cutoff:string; alternateCutoff:string|null; onRecord:(row:Row)=>void;
}) {
  const key = (row:Row) => JSON.stringify([row.source,row.book,row.market,row.handicap]);
  const available = first.data?.rows ?? [];
  const compared = new Map((second?.data?.rows ?? []).map(row => [key(row),row]));
  const original = new Map(available.map(row => [key(row),row]));
  const rows = [...new Set([...original.keys(),...compared.keys()])].map(label => {
    const a = original.get(label), b = compared.get(label), source = a ?? b;
    return {source:source?.source,book:source?.book,market:source?.market,handicap:source?.handicap,first:a,second:b};
  });
  return <Panel title="Pregame odds">
    <p className="panel-caption">Available by {timestampLabel(cutoff)}{alternateCutoff && ` and ${timestampLabel(alternateCutoff)}`}. Decimal prices and implied probabilities are shown in home/away or over/under order.</p>
    {first.error || second?.error ? <ErrorBox text={first.error ?? second?.error ?? "Odds query failed."}/> :
      !first.data || second && !second.data ? <Pending/> :
      first.data.unavailable || second?.data?.unavailable ? <Notice>This warehouse release has no point-in-time odds source.</Notice> :
      !rows.length ? <Notice>No timestamped and matched odds were available by the selected cutoff.</Notice> : <Table rows={rows}
        research={{key:"replay:odds",title:"Before Tip odds"}} label="Point-in-time pregame odds" onRow={onRecord} columns={[
          "source","book","market",{field:"handicap",label:"Points line"},
          {field:"first",label:second ? "First cutoff" : "Observed odds",cell:row => <OddsQuote quote={row.first as Row | undefined}/>},
          ...(second ? [{field:"second",label:"Comparison cutoff",cell:(row:Row) => <OddsQuote quote={row.second as Row | undefined}/>}] : []),
        ]}/>
    }
  </Panel>;
}

function OddsQuote({quote}: {quote?:Row}) {
  if (!quote) return <>Unavailable</>;
  const percent = (value:unknown) => value == null || !Number.isFinite(Number(value)) ? "—" : `${(Number(value)*100).toFixed(1)}%`;
  return <div className="score-quote"><strong>{display(quote.decimal_home_or_over)} / {display(quote.decimal_away_or_under)}</strong>
    <span>{percent(quote.implied_home_or_over)} / {percent(quote.implied_away_or_under)}</span>
    <small>{timestampLabel(str(quote,"observed_at"))}</small></div>;
}
