import { ArrowLeft, ArrowRight, CalendarDays, Clock3, History } from "lucide-react";
import { type FormEvent } from "react";
import { dateLabel, display, href, type Row, str, timestampLabel, useQuery } from "./api";
import { useSpoilerControl } from "./score-preferences";
import { ErrorBox, Notice, Panel, Pending, RecordsLink, Table, TeamLink } from "./ui";
import "./schedule-density.css";

export type Archive = { summary: Row[]; seasons: Row[]; highlights: Row[]; schedule: Row[] };
type Season = { fixtures: Row[]; months: Row[]; calendar: Row[]; stages: Row[]; standings: Row[]; more: boolean };
type DensityOptions = { teams: Row[]; stages: Row[] };
type Density = { rows: Row[]; summary: Row[] };

const stages: Record<string, string> = {
  Regular: "Regular season", Playoffs: "Playoffs", Preseason: "Preseason", AllStar: "All-Star",
  PlayIn: "Play-in", Cup: "Cup", Exhibition: "Exhibition", Tiebreaker: "Tiebreaker",
};

export function GameList({ games, compact = false }: { games: Row[]; compact?: boolean }) {
  const { hidden } = useSpoilerControl();
  if (!games.length) return <Notice>No games are available for this selection.</Notice>;
  return <div className={compact ? "fixtures compact" : "fixtures"}>
    {games.map(game => <a className="fixture" href={href("game", str(game, "game_id"))} key={str(game, "game_id")}>
      <span className="fixture-date">{dateLabel(str(game, "game_date"), true)}</span>
      <span className="match"><span title={str(game, "away_name")}>{str(game, "away_name")}</span><span className="at">at</span><span title={str(game, "home_name")}>{str(game, "home_name")}</span></span>
      {hidden(str(game,"game_id")) ? <span className="caption">Score hidden</span> :
        <strong className="score-inline">{display(game.away_score)} <small>–</small> {display(game.home_score)}</strong>}
      <ArrowRight size={15} />
    </a>)}
  </div>;
}

export function Seasons({ generation, archive, parameters }: { generation: string; archive: Archive; parameters: URLSearchParams }) {
  const { hideScores } = useSpoilerControl();
  const league = parameters.get("league") ?? "";
  const options = [...new Set(archive.seasons.filter(row => !league || row.league === league).map(row => str(row, "season_year")))];
  const year = options.includes(parameters.get("year") ?? "") ? parameters.get("year")! : options[0];
  const showDensity = parameters.get("view") === "density";
  const month = parameters.get("month") ?? "";
  const stage = parameters.get("stage") ?? "";
  const day = parameters.get("day") ?? "";
  const offset = Math.max(0, Number(parameters.get("offset")) || 0);
  const details = useQuery<Season>(year && !showDensity ? { action: "season", year, league, month, day, stage, offset } : null, generation);
  const current = archive.seasons.filter(row => row.season_year === year && (!league || row.league === league));
  const densityLeague = league || (current.some(row => row.league === "NBA") ? "NBA" : str(current[0], "league"));
  const seasonCount = current.reduce((total, row) => total + Number(row.games), 0);
  const pageLink = (next: number) => href("seasons", undefined, { league, year, month, day, stage, offset: String(next) });
  const update = (params: Record<string, string>) => {
    const query: Record<string, string> = showDensity ? { league, year, view: "density" } : { league, year, month, day: "", stage };
    window.location.hash = href("seasons", undefined, { ...query, ...params });
  };

  return <>
    <div className="headline"><div><h1>Explore seasons</h1></div>
      <select aria-label="League" className="control" value={showDensity ? densityLeague : league} onChange={event => update({ league: event.target.value, year: "", month: "", stage: "" })}>
        {!showDensity && <option value="">All leagues</option>}<option>NBA</option><option>BAA</option><option>ABA</option>
      </select>
    </div>
    <div className="season-banner">
      <div><div className="season-overline"><CalendarDays size={15} /> {current.map(row => row.league).join(" · ")} season</div>
        <div className="season-title">{year}</div><div className="season-caption">{seasonCount.toLocaleString()} published games</div></div>
      <div className="season-nav">
        <button className="control" disabled={options.indexOf(year) >= options.length - 1} aria-label="Older season"
          onClick={() => update({ year: options[options.indexOf(year) + 1], month: "", stage: "" })}><ArrowLeft size={15} /></button>
        <select value={year} aria-label="Season" className="control" onChange={event => update({ year: event.target.value, month: "", stage: "" })}>
          {options.map(value => <option key={value}>{value}</option>)}
        </select>
        <button className="control" disabled={options.indexOf(year) <= 0} aria-label="Newer season"
          onClick={() => update({ year: options[options.indexOf(year) - 1], month: "", stage: "" })}><ArrowRight size={15} /></button>
      </div>
      <div className="court-lines" aria-hidden="true" />
    </div>
    <div className="archive-stats">{archive.summary.map(row => <button type="button" key={str(row, "league")} onClick={() => update({ league: str(row, "league"), year: "", month: "", stage: "" })}><span>{str(row, "league")}</span><strong>{Number(row.games).toLocaleString()} <small>games</small></strong></button>)}</div>
    {year && <nav className="filters score-nav" aria-label="Season tools">
      {showDensity
        ? <a className="control" href={href("seasons",undefined,{ league, year })}>Season results</a>
        : <a className="control" href={href("seasons",undefined,{ league: densityLeague, year, view: "density" })}>Schedule density</a>}
      <a className="control" href={href("scoreboard")}>Scoreboard</a>
      {!hideScores && <>
        <a className="control" href={href("finder","leaders",{league,season_from:year,season_to:year})}>Stat leaders</a>
        <a className="control" href={href("postseason","bracket",{league,year})}>Playoff bracket</a>
      </>}
    </nav>}
    {showDensity && year
      ? <ScheduleDensity key={densityLeague + year} league={densityLeague} year={year} generation={generation} parameters={parameters}/>
      : <div className="archive-grid">
      <Panel title="Results" action={<RecordsLink relation="game_all_leagues" column="season_year" value={year} />}>
        {details.error ? <ErrorBox text={details.error} /> : details.data ? <>
          <div className="filters">
            <select className="control" aria-label="Month" value={month} onChange={event => update({ month: event.target.value })}>
              <option value="">All months</option>
              {details.data.months.map(row => <option key={str(row,"month")} value={str(row,"month")}>{str(row,"month")} · {str(row,"games")} games</option>)}
            </select>
            <select className="control" aria-label="Season stage" value={stage} onChange={event => update({ stage: event.target.value })}>
              <option value="">All stages</option>
              {details.data.stages.map(row => <option key={str(row,"season_type")} value={str(row,"season_type")}>{stages[str(row,"season_type")] ?? str(row,"season_type")}</option>)}
            </select>
          </div>
          {month && <MonthCalendar month={month} activeDay={day} rows={details.data.calendar} onDay={value=>update({day:value})} />}
          <GameList games={details.data.fixtures} />
          <div className="pagination">
            <a aria-disabled={!offset} href={offset ? pageLink(offset - 50) : undefined}>Previous</a>
            <span>{details.data.fixtures.length ? (offset + 1) + "–" + (offset + details.data.fixtures.length) : "0 games"}</span>
            <a aria-disabled={!details.data.more} href={details.data.more ? pageLink(offset + 50) : undefined}>Next</a>
          </div>
        </> : <Pending />}
      </Panel>
      <aside className="side-panels">
        <Panel title="Standings" action={hideScores ? undefined : <RecordsLink relation={league==="ABA"?"aba_regular_standings":league?"fact_regular_standings":"regular_standings_all_leagues"} column="season_year" value={year}>Full standings</RecordsLink>}>
          {hideScores ? <Notice>Standings are hidden while Hide scores is on.</Notice> : details.data ? <>
            {details.data.standings.some(row => row.as_of_date) && <p className="panel-caption">As of {dateLabel(str(details.data.standings.find(row => row.as_of_date), "as_of_date"), true)}</p>}
            <Table rows={details.data.standings} label="Regular season standings" columns={[
              {field:"team_name",label:"Team",cell:row => <TeamLink row={row} />},
              {field:"wins",label:"W"}, {field:"losses",label:"L"},
            ]} />
          </> : details.error ? <Notice>Standings could not be read for this selection.</Notice> : <Pending />}
        </Panel>
        <Panel title="Before Tip" action={<Clock3 size={16} />}>
          {archive.schedule.length ? <div className="short-links">{archive.schedule.slice(0,4).map(row => <a key={str(row,"game_id")} href={href("replay",str(row,"game_id"))}>
            <span>{str(row,"away_abbr",str(row,"away_name"))} at {str(row,"home_abbr",str(row,"home_name"))}<small>{dateLabel(str(row,"game_date"),true)}</small></span><ArrowRight size={14} /></a>)}</div>
            : <Notice>No upcoming fixture captures.</Notice>}
        </Panel>
        <Panel title="From the archive" action={<History size={16} />}>
          <div className="short-links">{archive.highlights.map(row => <a key={str(row,"game_id")} href={href("game",str(row,"game_id"))}><span>{str(row,"away_abbr")} at {str(row,"home_abbr")}
            <small>{str(row,"league")} · {dateLabel(str(row,"game_date"),true)}</small></span><ArrowRight size={14} /></a>)}</div>
        </Panel>
      </aside>
    </div>}
  </>;
}

function ScheduleDensity({ league, year, generation, parameters }: { league: string; year: string; generation: string; parameters: URLSearchParams }) {
  const { hideScores } = useSpoilerControl();
  const includeScheduled = league === "NBA" && parameters.get("scheduled") !== "0";
  const selection = { league, year, include_scheduled: includeScheduled };
  const options = useQuery<DensityOptions>({ action: "feature", area: "schedule_density", query: { kind: "options", ...selection } }, generation);
  const selectedTeam = parameters.get("team") ?? "";
  const team = options.data?.teams.find(row => str(row, "team_id") === selectedTeam) ?? options.data?.teams[0];
  const teamId = str(team, "team_id");
  const stage = parameters.get("density_stage") ?? "";
  const from = parameters.get("from") ?? "";
  const to = parameters.get("to") ?? "";
  const density = useQuery<Density>(teamId
    ? { action: "feature", area: "schedule_density", query: { kind: "team", ...selection, team: teamId, stage, from, to } }
    : null, generation);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    window.location.hash = href("seasons",undefined,{
      league, year, view: "density", team: String(form.get("team")),
      density_stage: String(form.get("density_stage")), from: String(form.get("from")), to: String(form.get("to")),
      scheduled: form.has("scheduled") ? "1" : "0",
    });
  }

  const teamName = str(team, "team_name");
  const scheduleObservedAt = str(density.data?.rows.find(row => row.status === "Scheduled"), "schedule_observed_at");
  return <>
    <Panel title="Schedule density">
      <p className="panel-caption">Compare {league} teams on the dates they meet. The 4- and 7-day counts include the matchup date and draw from all stages of this season. Rest counts the calendar days between games on different dates.</p>
      {options.error ? <ErrorBox text={options.error}/>
        : !options.data ? <Pending/>
        : !teamId ? <Notice>No fixtures are available for this season.</Notice>
        : <form className="filters" onSubmit={apply} key={parameters.toString()}>
          <label>Team<select className="control" name="team" defaultValue={teamId}>
            {options.data.teams.map(row => <option key={str(row,"team_id")} value={str(row,"team_id")}>{str(row,"team_name")}</option>)}
          </select></label>
          <label>Stage<select className="control" name="density_stage" defaultValue={stage}>
            <option value="">All stages</option>
            {options.data.stages.map(row => <option key={str(row,"stage")} value={str(row,"stage")}>{stages[str(row,"stage")] ?? str(row,"stage")}</option>)}
          </select></label>
          <label>From date<input className="control" name="from" type="date" defaultValue={from}/></label>
          <label>Through date<input className="control" name="to" type="date" defaultValue={to}/></label>
          {league === "NBA" && <label className="control score-checkbox">
            <input type="checkbox" name="scheduled" defaultChecked={includeScheduled}/> Include scheduled fixtures
          </label>}
          <button className="control primary">Apply filters</button>
        </form>}
    </Panel>
    {teamId && <Panel title={teamName + " matchups"} className="schedule-density-matchups">
      {density.error ? <ErrorBox text={density.error}/> : !density.data ? <Pending/> : <>
        <p className="panel-caption">Played dates use recorded results. Rest and density use the fixtures available in the warehouse. A dash in the rest columns means the warehouse has no prior game on an earlier date in this season.</p>
        {scheduleObservedAt && <p className="panel-caption">Latest schedule capture {timestampLabel(scheduleObservedAt)}.</p>}
        <Table rows={density.data.rows} label="Schedule density matchups"
          research={{ key: "season:schedule-density", title: teamName + " schedule density", spoilerFields: ["result"] }}
          columns={[
            { field: "game_date", label: "Matchup date", cell: row => <a className="text-link" href={href(row.status === "Scheduled" ? "replay" : "game", str(row,"game_id"))}>{dateLabel(str(row,"game_date"),true)}</a> },
            { field: "opponent_name", label: "Opponent", cell: row => <TeamLink row={row} field="opponent_id" name="opponent_name"/> },
            { field: "team_rest_days", label: "Team rest (days)" },
            { field: "opponent_rest_days", label: "Opponent rest (days)" },
            { field: "team_games_4d", label: "Team games in 4 days" },
            { field: "opponent_games_4d", label: "Opponent games in 4 days" },
            { field: "status", label: "Date basis" },
            { field: "stage", label: "Stage", cell: row => stages[str(row,"stage")] ?? str(row,"stage") },
            { field: "rest_advantage_days", label: "Rest difference (days)" },
            { field: "team_games_7d", label: "Team games in 7 days" },
            { field: "opponent_games_7d", label: "Opponent games in 7 days" },
            { field: "team_back_to_back", label: "Team back-to-back" },
            { field: "opponent_back_to_back", label: "Opponent back-to-back" },
            { field: "team_three_in_four", label: "Team 3+ in 4 days" },
            { field: "opponent_three_in_four", label: "Opponent 3+ in 4 days" },
            ...(!hideScores ? [{ field: "result", label: "Result" }] : []),
          ]}/>
      </>}
    </Panel>}
    {density.data?.rows.some(row => row.status === "Played") && <Panel title="Results by rest pattern">
      {hideScores ? <Notice>Results are hidden while Hide scores is on.</Notice> : <>
        <p className="panel-caption">The 3+ games in 4 days group can overlap any rest group. Scheduled fixtures are excluded.</p>
        <Table rows={density.data.summary} label="Results by rest pattern"
          research={{ key: "season:schedule-density-records", title: teamName + " results by rest pattern", spoilerFields: ["wins","losses","ties"] }}
          columns={[{ field: "pattern", label: "Rest pattern" }, { field: "played", label: "Games" },
            { field: "wins", label: "Wins" }, { field: "losses", label: "Losses" },
            ...(density.data.summary.some(row => Number(row.ties) > 0) ? [{ field: "ties", label: "Ties" }] : [])]}/>
      </>}
    </Panel>}
  </>;
}

function MonthCalendar({month,activeDay,rows,onDay}: {month:string;activeDay:string;rows:Row[];onDay:(value:string)=>void}) {
  const start=new Date(month+"-01T00:00:00Z");
  if(Number.isNaN(start.valueOf()))return null;
  const count=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
  const days=new Map(rows.map(row=>[str(row,"game_date"),Number(row.games)]));
  return <div className="month-calendar" aria-label="Game calendar">
    <div className="calendar-heading"><strong>{new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric",timeZone:"UTC"}).format(start)}</strong>
    {activeDay && <button className="bare-button" onClick={()=>onDay("")}>All dates</button>}</div>
    <div className="calendar-grid">{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(day=><span key={day}>{day}</span>)}
      {Array.from({length:start.getUTCDay()},(_,index)=><i key={"space"+index}/>)}
      {Array.from({length:count},(_,index)=>{
        const key=month+"-"+String(index+1).padStart(2,"0");
        const games=days.get(key)??0;
        return <button key={key} title={dateLabel(key)+" · "+games+" games"} aria-label={dateLabel(key)+", "+games+" games"}
          aria-pressed={activeDay===key} disabled={!games} onClick={()=>onDay(activeDay===key?"":key)}>
          {index+1}{games>0&&<small>{games}</small>}</button>;
      })}
    </div>
  </div>;
}
