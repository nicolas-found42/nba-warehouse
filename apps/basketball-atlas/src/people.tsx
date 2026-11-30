import { ArrowLeft, ArrowRight, CalendarDays, MapPin, Search } from "lucide-react";
import { useState } from "react";
import { dateLabel, display, href, num, pretty, request, str, type Row, useQuery } from "./api";
import { collectOutputPages } from "./research-output";
import { GameList } from "./seasons";
import { FollowButton, useSpoilerControl } from "./scoreboard";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, RecordsLink, Table, TeamLink } from "./ui";

type Person = { identity: Row; observed: Row[]; spells: Row[]; salary: Row[]; transactions: Row[]; draft: Row[]; awards: Row[];
  votes: Row[]; honors: Row[]; all_star: Row[]; combine: Row[]; ids: Row[]; synthetic: Row[]; roster: Row[] };
type Team = { identity: Row; aliases: Row[]; synthetic: Row[]; coaches: Row[]; standings: Row[]; transactions: Row[]; seasons: Row[]; versions: Row[]; franchise: Row[] };
type Log = { games: Row[]; more: boolean };
type RestResult = Log & { splits: Row[] };

const restStages = [
  ["Regular", "Regular season"], ["Playoffs", "Playoffs"], ["PlayIn", "Play-in"],
  ["Cup", "Cup"], ["Tiebreaker", "Tiebreaker"],
];
const restBucketLabels: Record<string, string> = {
  "0": "0 days (back-to-back)",
  "1": "1 day",
  "2": "2 days",
  "3": "3 days",
  "4+": "4+ days",
  unknown: "No prior recorded appearance",
};

export function Directory({generation,onSearch}: {generation:string;onSearch:()=>void}) {
  const directory=useQuery<{people:Row[];teams:Row[];aba:Row[]}>({action:"directory"},generation);
  if (directory.error) return <ErrorBox text={directory.error}/>;
  if (!directory.data) return <Pending/>;
  return <>
    <div className="headline"><div><h1>People & teams</h1><p className="subhead">Career records, franchise eras, rosters and recorded moves.</p></div>
      <button className="control" onClick={onSearch}><Search size={15}/> Search directory</button></div>
    <Panel title="Player journeys" action={<RecordsLink relation="dim_person"/>}>
      <div className="person-grid">{directory.data.people.map(row => <a className="person-card" key={str(row,"person_id")} href={href("person",str(row,"person_id"))}>
        <strong>{str(row,"display_name")}</strong><span>{str(row,"from_year")}–{str(row,"to_year")}<ArrowRight size={13}/></span>
      </a>)}</div>
    </Panel>
    <div className="lab-grid">
      <Panel title="NBA franchises" action={<RecordsLink relation="dim_team_version"/>}><Table rows={directory.data.teams} columns={[
        {field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>},"conference","division",
      ]}/></Panel>
      <Panel title="ABA teams" action={<RecordsLink relation="team_source_id" column="league" value="ABA"/>}><Table rows={directory.data.aba} columns={[
        {field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>},"first_year","last_year",
      ]}/></Panel>
    </div>
  </>;
}

function Trail({ children }: {children:string}) {
  return <div className="crumbs"><a className="text-link" href={href("directory")}><ArrowLeft size={15}/> People & teams</a><span>{children}</span></div>;
}

function Tabs({ view,id,names,parameters }: {view:string;id:string;names:string[];parameters:URLSearchParams}) {
  const tab=parameters.get("tab") || names[0];
  return <div className="tabs">{names.map(label => <a key={label} aria-current={tab===label ? "page" : undefined}
    href={href(view,id,{tab:label})}>{label}</a>)}</div>;
}

export function PlayerView({id,generation,parameters}: {id:string;generation:string;parameters:URLSearchParams}) {
  const player=useQuery<Person>({action:"person",id},generation);
  const [record,setRecord]=useState<Row>();
  const [stage,setStage]=useState("Regular");
  if (player.error) return <ErrorBox text={player.error}/>;
  if (!player.data) return <Pending/>;
  const p=player.data;
  const tab=parameters.get("tab") ?? "Career";
  const cohort=p.observed.filter(row => stage === "" || row.season_type===stage);
  const stages=[...new Set(p.observed.map(row=>str(row,"season_type")))];
  const league=[...new Set(p.observed.map(row=>str(row,"league")))].join(" · ");
  const draft=p.draft[0];
  const latest=p.observed[0];
  const min=Math.min(...p.observed.map(row=>Number(str(row,"season_year").slice(0,4))));
  const max=Math.max(...p.observed.map(row=>Number(str(row,"season_year").slice(0,4))));
  return <>
    <Trail>Player</Trail>
    <div className="profile-hero">
      <div><div className="profile-label">{league || "Player record"}</div><h1>{str(p.identity,"display_name")}</h1>
        <p>{Number.isFinite(min) ? min + "–" + (max+1) + " · " : ""}Person {id}</p></div>
      <div className="profile-kpis">
        {draft && <div><span>Draft</span><strong>{(num(draft,"overall_pick") ?? 0)>0 ? "#"+str(draft,"overall_pick") : "Unranked"}</strong><small>{str(draft,"draft_year")} · {str(draft,"organization",str(draft,"team_name"))}</small></div>}
        {latest && <div><span>Latest observed team</span><strong>{str(latest,"team_name")}</strong><small>{str(latest,"season_year")}</small></div>}
        <div><span>Observed games</span><strong>{p.observed.reduce((sum,row)=>sum + Number(row.games),0).toLocaleString()}</strong><small>All recorded stages</small></div>
      </div>
    </div>
    <div className="inline-actions">
      <FollowButton kind="player" id={id} label={str(p.identity,"display_name")}/>
      <a className="control button-link" href={href("postseason","versus",{kind:"player",person:id})}>Compare player</a>
      <a className="control button-link" href={href("postseason","player",{person:id})}>Postseason history</a>
      <a className="control button-link" href={href("front-office","contract-outlook",{personId:id})}>Contract outlook</a>
    </div>
    <Tabs view="person" id={id} names={["Career","Game log","Rest splits","Draft & combine","Moves & salary","Awards","Identity"]} parameters={parameters}/>
    {tab==="Career" && <>
      <Panel title="Career timeline" action={<select className="control" aria-label="Career stage" value={stage} onChange={event=>setStage(event.target.value)}><option value="">All stages</option>
        {stages.map(value=><option key={value} value={value}>{value==="Regular"?"Regular season":pretty(value)}</option>)}</select>}>
        {cohort.length ? <CareerStrip rows={cohort} id={id}/> : <Notice>No observed games in this stage.</Notice>}
      </Panel>
      <Panel title="Recorded season lines" action={<a className="button-link control" href={href("person",id,{tab:"Game log"})}>Game log <ArrowRight size={14}/></a>}>
        <Table rows={cohort} columns={[
          {field:"season_year",label:"Season",cell:row=><a className="text-link" href={href("person",id,{tab:"Game log",year:str(row,"season_year"),league:str(row,"league")})}>{str(row,"season_year")}</a>},
          "league",{field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>}, "games","ppg","apg","rpg","points_covered",
        ]} onRow={setRecord}/>
      </Panel>
      <Panel title="Recorded time with each team" action={<RecordsLink relation="fact_roster_spell" column="person_id" value={id}/>}>
        <Table rows={p.spells} columns={[
          {field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>}, "start_date","end_date","date_basis","games",
        ]} onRow={setRecord}/>
      </Panel>
      <Panel title="Season roster listings" action={<RecordsLink relation="bridge_player_team_season" column="person_id" value={id}/>}>
        <Table rows={p.roster} columns={["season_year",{field:"team_name",label:"Team",cell:row=><TeamLink row={row}/> },"jersey_number","position"]} onRow={setRecord}/>
      </Panel>
    </>}
    {tab==="Game log" && <GameLog entity="person" id={id} generation={generation} parameters={parameters} seasons={p.observed}/>}
    {tab==="Rest splits" && <PlayerRest id={id} generation={generation} parameters={parameters} seasons={p.observed}/>}
    {tab==="Draft & combine" && <>
      <Panel title="Draft record" action={<RecordsLink relation="fact_draft_pick" column="person_id" value={id}/>}>
        <Table rows={p.draft} columns={["draft_year","round_number",{field:"overall_pick",label:"Overall",cell:row=>(num(row,"overall_pick")??0)>0?str(row,"overall_pick"):"Unranked"},
          {field:"team_name",label:"Drafting team",cell:row=><TeamLink row={row}/>}, "organization","organization_type"]} onRow={setRecord}/>
      </Panel>
      <Panel title="Combine measurements" action={<RecordsLink relation="fact_draft_combine" column="person_id" value={id}/>}>
        <Table rows={p.combine} columns={["season","position","height_wo_shoes_ft_in","weight","wingspan_ft_in","standing_reach_ft_in","max_vertical_leap","lane_agility_time","three_quarter_sprint"]} onRow={setRecord}/>
      </Panel>
    </>}
    {tab==="Moves & salary" && <>
      <Moves rows={p.transactions} relationField="person_id" id={id} onRow={setRecord}/>
      <Panel title="Reported salary observations" action={<RecordsLink relation="fact_player_salary" column="person_id" value={id}/>}>
        <Table rows={p.salary} columns={["season_end_year",{field:"team_name",label:"Team",cell:row=><TeamLink row={row}/>},
          {field:"salary_usd",label:"Reported USD",cell:row=>num(row,"salary_usd")==null?"—":Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(num(row,"salary_usd")!)},
          "source","sources_agreeing"]} onRow={setRecord}/>
      </Panel>
    </>}
    {tab==="Awards" && <>
      <div className="lab-grid"><Panel title="League award listings" action={<RecordsLink relation="fact_player_award" column="person_id" value={id}/>}><Table rows={p.awards} columns={["season","description","award_type"]} onRow={setRecord}/></Panel>
      <Panel title="Voting" action={<RecordsLink relation="fact_award_vote" column="person_id" value={id}/>}><Table rows={p.votes} columns={["season_end_year","award","league","share","winner"]} onRow={setRecord}/></Panel></div>
      <div className="lab-grid"><Panel title="Honors" action={<RecordsLink relation="fact_player_honor" column="person_id" value={id}/>}><Table rows={p.honors} columns={["season_end_year","honor","honor_team"]} onRow={setRecord}/></Panel>
      <Panel title="All-Star selections" action={<RecordsLink relation="fact_all_star_selection" column="person_id" value={id}/>}><Table rows={p.all_star} columns={["season_end_year","all_star_team","replaced"]} onRow={setRecord}/></Panel></div>
    </>}
    {tab==="Identity" && <>
      <Panel title="Person dimension"><Table rows={[p.identity]} onRow={setRecord}/></Panel>
      <Panel title="Source identities" action={<RecordsLink relation="person_source_id" column="person_id" value={id}/>}><Table rows={p.ids} onRow={setRecord}/></Panel>
      {p.synthetic.length>0 && <Panel title="Warehouse-assigned identity" action={<RecordsLink relation="synthetic_person" column="person_id" value={id}/>}><Table rows={p.synthetic} onRow={setRecord}/></Panel>}
    </>}
    {record && <RecordDrawer row={record} onClose={()=>setRecord(undefined)}/>}
  </>;
}

function PlayerRest({ id, generation, parameters, seasons }: { id: string; generation: string; parameters: URLSearchParams; seasons: Row[] }) {
  const league = parameters.get("league") ?? "";
  const year = parameters.get("year") ?? "";
  const stage = parameters.get("stage") ?? "Regular";
  const bucket = parameters.get("bucket") ?? "";
  const rawOffset = Number(parameters.get("offset"));
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 && rawOffset <= 0xffffffff ? rawOffset : 0;
  const query = { action: "player_rest", id, league, year, stage, bucket };
  const result = useQuery<RestResult>({ ...query, offset }, generation);
  const path = (changes: Record<string, string>) => href("person", id, { tab: "Rest splits", year, league, stage, ...changes });
  const appearances = seasons.filter(row => restStages.some(([key]) => row.season_type === key));
  const leagueOptions = [...new Set(appearances.map(row => str(row, "league")))].sort();
  const yearOptions = [...new Set(appearances.filter(row => !league || row.league === league).map(row => str(row, "season_year")))].sort().reverse();
  const stages = restStages.filter(([key]) => key === stage || appearances.some(row =>
    row.season_type === key && (!league || row.league === league) && (!year || row.season_year === year)));
  const source = "Warehouse player box scores and competitive game dates";
  const rows = result.data;

  return <>
    <Panel title="Player rest splits">
      <div className="filters">
        <label>League<select className="control" value={league} onChange={event => { window.location.hash = path({ league: event.target.value, year: "" }); }}>
          <option value="">All leagues</option>{leagueOptions.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Season<select className="control" value={year} onChange={event => { window.location.hash = path({ year: event.target.value }); }}>
          <option value="">All seasons</option>{yearOptions.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Stage<select className="control" value={stage} onChange={event => { window.location.hash = path({ stage: event.target.value }); }}>
          <option value="">All competitive stages</option>
          {stages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      <p className="panel-caption">Rest counts full calendar days since the player's previous recorded competitive game in the same league and season. Skipped games and exhibitions do not reset rest. Missing appearance records can widen the observed gap.</p>
      {result.error ? <ErrorBox text={result.error}/> : rows ? <Table rows={rows.splits} label="Player rest splits"
        research={{ key: "person:rest-splits", title: "Player rest splits", source,
          exportValue: (row, field) => field === "bucket" ? restBucketLabels[str(row, "bucket")] : row[field] }}
        columns={[
          { field: "bucket", label: "Days of rest", cell: row => {
            const code = str(row, "bucket");
            return <a className="text-link" aria-current={code === bucket ? "true" : undefined}
              href={path({ bucket: code })}>{restBucketLabels[code]}</a>;
          }},
          { field: "games", label: "Games played" }, { field: "ppg", label: "Points/game" },
          { field: "rpg", label: "Rebounds/game" }, { field: "apg", label: "Assists/game" },
          { field: "points_covered", label: "Games with points" },
          { field: "rebounds_covered", label: "Games with rebounds" },
          { field: "assists_covered", label: "Games with assists" },
        ]}/> : <Pending/>}
    </Panel>
    {bucket && rows && <Panel title={`Games · ${restBucketLabels[bucket]}`}>
      <Table rows={rows.games} label="Rest split game evidence"
        research={{ key: "person:rest-games", title: "Rest split game evidence", source,
          allRows: () => collectOutputPages(async pageOffset => {
            const page = await request<RestResult>({ ...query, offset: pageOffset, generation });
            return { rows: page.games, more: page.more };
          }) }}
        columns={[
          { field: "game_date", label: "Game date", cell: row => <a className="text-link" href={href("game", str(row, "game_id"))}>{str(row, "game_date")}</a> },
          { field: "prior_date", label: "Prior appearance date" }, { field: "days_rest", label: "Days of rest" },
          "league", { field: "season_year", label: "Season" }, { field: "season_type", label: "Stage" },
          { field: "team_name", label: "Team", cell: row => <TeamLink row={row}/> },
          "points", { field: "reb", label: "Rebounds" }, "assists",
        ]}/>
      <div className="pagination">
        <a aria-disabled={!offset} href={offset ? path({ bucket, offset: String(Math.max(0, offset - 30)) }) : undefined}>Previous</a>
        <span>{rows.games.length ? `${offset + 1}–${offset + rows.games.length}` : "0 games"}</span>
        <a aria-disabled={!rows.more} href={rows.more ? path({ bucket, offset: String(offset + 30) }) : undefined}>Next</a>
      </div>
    </Panel>}
  </>;
}

function CareerStrip({rows,id}: {rows:Row[];id:string}) {
  const years=[...new Set(rows.map(row=>str(row,"season_year")))].sort();
  const maximum=Math.max(1,...rows.map(row=>Number(row.ppg ?? 0)));
  return <div className="career-scroll"><div className="career-strip" style={{gridTemplateColumns:`repeat(${years.length},minmax(58px,1fr))`}}>
    {years.map(year => {
      const selected=rows.filter(row=>row.season_year===year);
      return <div className="career-year" key={year}>
        <div className="career-bars">{selected.map(row => <a title={str(row,"team_name")+" · "+display(row.ppg)+" pts/game"} aria-label={year+" "+str(row,"team_name")+" game log"}
          className={row.league==="ABA"?"aba-bar":"nba-bar"} href={href("person",id,{tab:"Game log",year,league:str(row,"league")})}
          key={str(row,"team_id")+str(row,"league")+str(row,"season_type")} style={{height:(Math.max(2,(num(row,"ppg")??0)/maximum*100))+"%"}}/>)}</div>
        <strong>{year.slice(2)}</strong><small>{[...new Set(selected.map(row=>str(row,"league")))].join(" · ")}</small></div>;
    })}
  </div><div className="chart-footer">Points per recorded game · bars show league and team observations</div></div>;
}

function Moves({rows,relationField,id,onRow}: {rows:Row[];relationField:string;id:string;onRow:(row:Row)=>void}) {
  return <Panel title="Recorded moves" action={<RecordsLink relation="bridge_transaction_party" column={relationField} value={id}/>}>
    {rows.length>120 && <p className="panel-caption">Most recent 120 party observations. The records browser contains the full history.</p>}
    <Table rows={rows.slice(0,120)} columns={[
      "transaction_date","league","kind",{field:"description",label:"Reported move",cell:row=><a className="text-link" href={href("transaction",str(row,"transaction_id"))}>{str(row,"description",str(row,"transaction_id"))}</a>},
      "role","party_count","source",
    ]} onRow={onRow}/>
  </Panel>;
}

export function TeamView({id,generation,parameters}: {id:string;generation:string;parameters:URLSearchParams}) {
  const team=useQuery<Team>({action:"team",id},generation);
  const [record,setRecord]=useState<Row>();
  const {hideScores}=useSpoilerControl();
  if (team.error) return <ErrorBox text={team.error}/>;
  if (!team.data) return <Pending/>;
  const t=team.data, tab=parameters.get("tab") ?? "Franchise";
  return <>
    <Trail>Franchise</Trail>
    <div className="profile-hero"><div><div className="profile-label">{[...new Set(t.seasons.map(row=>str(row,"league")))].join(" · ") || "Team record"}</div>
      <h1>{str(t.identity,"display_name")}</h1><p>Team {id}</p></div><div className="profile-kpis"><div><span>Published games</span><strong>{t.seasons.reduce((sum,row)=>sum+Number(row.games),0).toLocaleString()}</strong></div></div></div>
    <div className="inline-actions">
      <FollowButton kind="team" id={id} label={str(t.identity,"display_name")}/>
      <a className="control button-link" href={href("postseason","versus",{kind:"team",team:id})}>Compare team</a>
      <a className="control button-link" href={href("postseason","franchise",{team:id})}>Postseason history</a>
      <a className="control button-link" href={href("finder","leaders",{team:id,group:"career"})}>Franchise leaders</a>
      <a className="control button-link" href={href("front-office","payroll-explorer",{teamId:id})}>Payroll</a>
      <a className="control button-link" href={href("front-office","roster-acquisitions",{teamId:id})}>Roster acquisitions</a>
      <a className="control button-link" href={href("front-office","transaction-finder",{teamId:id})}>Find transactions</a>
    </div>
    <Tabs view="team" id={id} names={["Franchise","Game log","Coaching","Transactions","Identity"]} parameters={parameters}/>
    {tab==="Franchise" && <>
      <Panel title="League and name history" action={<RecordsLink relation="team_source_id" column="team_id" value={id}/>}>
        <div className="era-strip">{t.aliases.map(row=><div key={[row.team_name,row.league,row.first_season].join("-")}><small>{str(row,"league")} · {str(row,"first_season")}–{str(row,"last_season")}</small><strong>{str(row,"team_name")}</strong></div>)}</div>
        <Table rows={t.versions} columns={["full_name","valid_from","valid_to","city","arena","conference","division"]} onRow={setRecord}/>
      </Panel>
      {!hideScores && <><Panel title="Regular season standings"><Table rows={t.standings} columns={[
        {field:"season_year",label:"Season",cell:row=><a className="text-link" href={href("team",id,{tab:"Game log",year:str(row,"season_year"),league:str(row,"league")})}>{str(row,"season_year")}</a>},
        "league","games","wins","losses","points_for","points_against",
      ]} onRow={setRecord}/></Panel>
      <Panel title="Reported franchise summaries" action={<RecordsLink relation="fact_franchise_history" column="team_id" value={id}/>}>
        <p className="panel-caption">Source summaries can overlap. Each row retains its reported dates and totals.</p>
        <Table rows={t.franchise} columns={["team_name","team_city","start_year","end_year","games","wins","league_titles"]} onRow={setRecord}/>
      </Panel></>}
    </>}
    {tab==="Game log" && <GameLog entity="team" id={id} generation={generation} parameters={parameters} seasons={t.seasons}/>}
    {tab==="Coaching" && <Panel title="Season coaches" action={<RecordsLink relation="fact_coach_season" column="team_id" value={id}/>}>
      <Table rows={t.coaches} columns={["season_year","coach_name","wins","losses","coaches_in_season"]} onRow={setRecord}/>
    </Panel>}
    {tab==="Transactions" && <Moves rows={t.transactions} relationField="team_id" id={id} onRow={setRecord}/>}
    {tab==="Identity" && <>
      <Panel title="Team dimension"><Table rows={[t.identity]} onRow={setRecord}/></Panel>
      <Panel title="Provider aliases" action={<RecordsLink relation="team_source_id" column="team_id" value={id}/>}><Table rows={t.aliases} onRow={setRecord}/></Panel>
      {t.synthetic.length>0 && <Panel title="Archive-assigned team" action={<RecordsLink relation="synthetic_team" column="team_id" value={id}/>}><Table rows={t.synthetic} onRow={setRecord}/></Panel>}
    </>}
    {record && <RecordDrawer row={record} onClose={()=>setRecord(undefined)}/>}
  </>;
}

function GameLog({entity,id,generation,parameters,seasons=[]}: {entity:string;id:string;generation:string;parameters:URLSearchParams;seasons?:Row[]}) {
  const year=parameters.get("year") ?? "", league=parameters.get("league") ?? "";
  const offset=Math.max(0,Number(parameters.get("offset"))||0);
  const result=useQuery<Log>({action:"entity_games",entity,id,year,league,offset},generation);
  const path=(changed:Record<string,string>)=>href(entity,id,{tab:"Game log",year,league,...changed});
  const leagueOptions=[...new Set(seasons.map(row=>str(row,"league")))];
  const seasonOptions=[...new Set(seasons.filter(row=>!league || row.league===league).map(row=>str(row,"season_year")))].sort().reverse();
  return <Panel title="Game log" action={<CalendarDays size={16}/>}>
    {seasonOptions.length>0 && <div className="filters"><label>League<select className="control" value={league} onChange={event=>{window.location.hash=path({league:event.target.value,year:""});}}>
      <option value="">All leagues</option>{leagueOptions.map(value=><option key={value}>{value}</option>)}
    </select></label><label>Season<select className="control" value={year} onChange={event=>{window.location.hash=path({year:event.target.value});}}>
      <option value="">All seasons</option>{seasonOptions.map(value=><option key={value}>{value}</option>)}
    </select></label></div>}
    {result.error ? <ErrorBox text={result.error}/> : result.data ? <>
      {entity==="person"?<Table rows={result.data.games} columns={[
        "game_date","league",{field:"game_id",label:"Game",cell:row=><a className="text-link" href={href("game",str(row,"game_id"))}>{str(row,"away_name")} at {str(row,"home_name")}</a>},
        ...["pts","reb","ast","minutes","participation_status"].map(field=>({field,cell:(row:Row)=>display((row.player_line as Row|undefined)?.[field])})),
      ]}/>:<GameList games={result.data.games}/>}
      <div className="pagination"><a aria-disabled={!offset} href={offset?path({offset:String(Math.max(0,offset-30))}):undefined}>Previous</a>
        <span>{result.data.games.length?offset+1+"–"+(offset+result.data.games.length):"0 games"}</span>
        <a aria-disabled={!result.data.more} href={result.data.more?path({offset:String(offset+30)}):undefined}>Next</a></div>
    </> : <Pending/>}
  </Panel>;
}

export function DetailView({entity,id,generation,parameters}: {entity:string;id:string;generation:string;parameters:URLSearchParams}) {
  const view=useQuery<Row>({action:"detail",entity,id},generation);
  const [record,setRecord]=useState<Row>();
  if (view.error) return <ErrorBox text={view.error}/>;
  if (!view.data) return <Pending/>;
  return <><Trail>{pretty(entity)}</Trail><div className="headline"><div><h1>{str(view.data,"display_name")}</h1>
    {entity==="venue" && <p className="subhead"><MapPin size={13}/> {[view.data.city,view.data.state,view.data.country].filter(Boolean).join(", ")}</p>}</div></div>
    <Panel title="Directory record"><Table rows={[view.data]} onRow={setRecord}/></Panel>
    {entity==="venue" && <p className="policy-text">Games below have the same arena name in the game record. Venue text is incomplete across eras.</p>}
    <GameLog id={id} entity={entity} generation={generation} parameters={parameters}/>
    {record && <RecordDrawer row={record} onClose={()=>setRecord(undefined)}/>}
  </>;
}

export function TransactionView({id,generation}: {id:string;generation:string}) {
  const view=useQuery<{header:Row|null;parties:Row[]}>({action:"transaction",id},generation);
  const [record,setRecord]=useState<Row>();
  if (view.error) return <ErrorBox text={view.error}/>;
  if (!view.data) return <Pending/>;
  if (!view.data.header) return <Notice>Transaction not found.</Notice>;
  return <><Trail>Transaction</Trail><div className="headline"><div><h1>{pretty(str(view.data.header,"kind"))}</h1>
    <p className="subhead">{dateLabel(str(view.data.header,"transaction_date"))} · {str(view.data.header,"league")} · {str(view.data.header,"source")}</p></div></div>
    <div className="inline-actions"><a className="control button-link" href={href("front-office","trade-assets",{transactionId:id})}>Asset breakdown</a></div>
    <Panel title="Reported move" action={<RecordsLink relation="fact_transaction" column="transaction_id" value={id}/>}>
      <p>{str(view.data.header,"description")}</p>
    </Panel>
    <Panel title="Recorded parties" action={<RecordsLink relation="bridge_transaction_party" column="transaction_id" value={id}/>}>
      <Table rows={view.data.parties} columns={["position","role",{field:"label",label:"Party",cell:row=>row.person_id?<PersonLink row={row} name="person_name"/>:row.team_id?<TeamLink row={row}/>:display(row.label)}, "coach_key"]} onRow={setRecord}/>
    </Panel>
    {record && <RecordDrawer row={record} onClose={()=>setRecord(undefined)}/>}
  </>;
}
