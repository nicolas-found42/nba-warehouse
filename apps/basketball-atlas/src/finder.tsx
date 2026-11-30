import { Search } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { dateLabel, display, href, request, str, type Row, useQuery } from "./api";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, Table, TeamLink } from "./ui";
import { collectOutputPages } from "./research-output";
import { PlayerContextFields, readPlayerContext } from "./finder-player-context";

const modes = {
  games: "Game finder", counts: "Qualifying game counts", totals: "Seasons & careers", season_counts: "Qualifying seasons", streak: "Streaks", span: "Game spans",
  period: "Quarters & halves", published: "Advanced seasons", ask: "Ask a question", leaders: "Leaderboards", records: "Single-game records",
} as const;
type Mode = keyof typeof modes;

const gameMetrics = [
  ["points", "Points"], ["rebounds", "Rebounds"], ["offensive_rebounds", "Offensive rebounds"],
  ["defensive_rebounds", "Defensive rebounds"], ["assists", "Assists"], ["steals", "Steals"],
  ["blocks", "Blocks"], ["turnovers", "Turnovers"], ["fouls", "Personal fouls"], ["minutes", "Minutes"],
  ["field_goals", "Field goals made"], ["field_goal_attempts", "Field goal attempts"],
  ["two_pointers", "Two-pointers made"], ["two_point_attempts", "Two-point attempts"],
  ["threes", "Three-pointers made"], ["three_point_attempts", "Three-point attempts"],
  ["free_throws", "Free throws made"], ["free_throw_attempts", "Free throw attempts"],
  ["wins", "Wins"], ["field_goal_pct", "Field goal percentage"], ["two_point_pct", "Two-point percentage"],
  ["three_point_pct", "Three-point percentage"], ["free_throw_pct", "Free throw percentage"],
  ["effective_field_goal_pct", "Effective field goal percentage"], ["true_shooting_pct", "True shooting percentage"],
  ["margin", "Scoring margin"],
];
const playerGameMetrics = [...gameMetrics, ["plus_minus", "Plus/minus"],
  ["double_doubles", "Double-doubles"], ["triple_doubles", "Triple-doubles"]];
const teamGameMetrics = [...gameMetrics, ["opponent_points", "Opponent points"]];
const publishedMetrics = [
  ["ws","Win Shares"], ["ows","Offensive Win Shares"], ["dws","Defensive Win Shares"], ["ws_48","Win Shares per 48 minutes"],
  ["bpm","Box Plus/Minus"], ["obpm","Offensive Box Plus/Minus"], ["dbpm","Defensive Box Plus/Minus"], ["vorp","Value Over Replacement Player"],
  ["per","Player Efficiency Rating"], ["usg_percent","Usage percentage"], ["ts_percent","True shooting percentage"],
  ["pts_per_100_poss","Points per 100 team possessions"], ["trb_per_100_poss","Rebounds per 100 team possessions"],
  ["ast_per_100_poss","Assists per 100 team possessions"], ["stl_per_100_poss","Steals per 100 team possessions"],
  ["blk_per_100_poss","Blocks per 100 team possessions"], ["tov_per_100_poss","Turnovers per 100 team possessions"],
  ["o_rtg","Offensive rating"], ["d_rtg","Defensive rating"],
];
const fixtureMetrics = [["points", "Higher team score"], ["margin", "Winning margin"], ["combined_points", "Combined points"]];
const stages = [
  ["Regular", "Regular season"], ["Playoffs", "Playoffs"], ["", "All stages"], ["PlayIn", "Play-in"],
  ["Preseason", "Preseason"], ["AllStar", "All-Star"], ["Cup", "Cup"], ["Exhibition", "Exhibition"], ["Tiebreaker", "Tiebreaker"],
];
const periods = [
  ["q1", "First quarter"], ["q2", "Second quarter"], ["q3", "Third quarter"], ["q4", "Fourth quarter"],
  ["any_quarter", "Each regulation quarter"], ["first_half", "First half"], ["second_half", "Second half"], ["overtime", "Overtime"],
];
const playerPeriodMetrics = [
  ["points", "Points"], ["rebounds", "Rebounds"], ["assists", "Assists"],
  ["field_goals", "Field goals made"], ["field_goal_attempts", "Field goal attempts"],
  ["free_throw_attempts", "Free throw attempts"], ["threes", "Three-pointers made"],
];
const teamPeriodMetrics = [["points", "Points"], ["opponent_points", "Opponent points"], ["margin", "Scoring margin"]];
const maxAdditionalConditions = 5;
const playoffRounds = [
  ["", "Any round"], ["first_round", "First round"], ["semifinals", "Conference or division semifinals"],
  ["subdivision_finals", "Conference or division finals"], ["finals", "Finals"], ["round_robin", "Round robin"],
];

type StatCondition = { metric: string; minimum?: number | null; maximum?: number | null };
type ConditionInput = { metric: string; minimum: string; maximum: string };
type GameScope = Record<string, string | number | null | StatCondition[]> & {
  conditions: StatCondition[]; game_filter_conditions: StatCondition[];
};

type Result = {
  rows: Row[]; mode: Exclude<Mode,"ask">; subject: string; metric: string; interpreted: string | null;
  count_by: string;
  period_report: string;
  matching: number; covered: number; more: boolean; total: number | null; average: number | null; limit: number; offset: number;
  condition_columns: { field: string; label: string; metric: string }[]; game_scope: GameScope | null;
};

function readConditions(parameters: URLSearchParams, prefix = "condition"): ConditionInput[] {
  return Array.from({length:maxAdditionalConditions}, (_, index) => {
    const slot = index + 1;
    return {
      metric: parameters.get(prefix + "_metric_" + slot) ?? "",
      minimum: parameters.get(prefix + "_minimum_" + slot) ?? "",
      maximum: parameters.get(prefix + "_maximum_" + slot) ?? "",
    };
  }).filter(condition => condition.metric || condition.minimum || condition.maximum);
}

function conditionParameters(conditions: (ConditionInput | StatCondition)[], prefix = "condition"): Record<string,string> {
  const parameters: Record<string,string> = {};
  conditions.forEach(({metric,minimum,maximum}, index) => {
    const slot = index + 1;
    parameters[prefix + "_metric_" + slot] = metric;
    if (minimum != null && minimum !== "") parameters[prefix + "_minimum_" + slot] = String(minimum);
    if (maximum != null && maximum !== "") parameters[prefix + "_maximum_" + slot] = String(maximum);
  });
  return parameters;
}

function conditionQuery(conditions: ConditionInput[]): StatCondition[] {
  return conditions.map(({metric,minimum,maximum})=>({
    metric, minimum:minimum === "" ? undefined : Number(minimum), maximum:maximum === "" ? undefined : Number(maximum),
  }));
}

function StatConditions({ drafts, metrics, onChange, label, addLabel }: {
  drafts: ConditionInput[]; metrics: string[][]; onChange: (drafts: ConditionInput[])=>void;
  label: string; addLabel: string;
}) {
  const update = (index: number, change: Partial<ConditionInput>) =>
    onChange(drafts.map((condition, at) => at === index ? {...condition,...change} : condition));
  return <>
    {drafts.map((condition,index)=>{
      const name = label + " " + (index + 1);
      return <div className="filters" key={index}>
        <label>{name} metric<select className="control" aria-label={name + " metric"} required
          value={metrics.some(([value])=>value === condition.metric) ? condition.metric : ""}
          onChange={event=>update(index,{metric:event.target.value})}>
          <option value="">Choose a metric</option>
          {metrics.map(([value,option])=><option key={value} value={value}>{option}</option>)}
        </select></label>
        <label>{name} minimum<input className="control" type="number" step="any" value={condition.minimum}
          required={condition.maximum === ""} onChange={event=>update(index,{minimum:event.target.value})}/></label>
        <label>{name} maximum<input className="control" type="number" step="any" value={condition.maximum}
          required={condition.minimum === ""} onChange={event=>update(index,{maximum:event.target.value})}/></label>
        <button className="control" type="button" aria-label={"Remove " + name.toLowerCase()}
          onClick={()=>onChange(drafts.filter((_,at)=>at !== index))}>Remove</button>
      </div>;
    })}
    {drafts.length < maxAdditionalConditions && <button className="control" type="button"
      onClick={()=>onChange([...drafts,{metric:"",minimum:"",maximum:""}])}>{addLabel}</button>}
  </>;
}

export function Finder({ id, generation, parameters }: { id:string; generation:string; parameters:URLSearchParams }) {
  const mode:Mode = Object.hasOwn(modes,id) ? id as Mode : "games";
  return <>
    <div className="headline"><div><h1>Find stats</h1></div>
      <a className="control button-link" href={href("competition-finder")}>WNBA &amp; college finders</a>
    </div>
    <nav className="tabs" aria-label="Stat finders">
      {Object.entries(modes).map(([key,label]) => <a key={key} href={href("finder",key)}
        className={mode === key ? "active" : undefined} aria-current={mode === key ? "page" : undefined}>{label}</a>)}
    </nav>
    {mode === "published"
      ? <PublishedSeasons key={parameters.toString()} generation={generation} parameters={parameters}/>
      : <FinderContent key={mode + parameters.toString()} mode={mode} generation={generation} parameters={parameters}/>}
  </>;
}

function PublishedSeasons({generation,parameters}:{generation:string;parameters:URLSearchParams}) {
  const values = Object.fromEntries(parameters);
  const appliedConditions = readConditions(parameters);
  const [drafts,setDrafts] = useState(appliedConditions);
  const [metric,setMetric] = useState(values.metric ?? "ws");
  const [group,setGroup] = useState(values.group ?? "season");
  const [calculation,setCalculation] = useState(values.calculation ?? "total");
  const additive = ["ws","ows","dws","vorp"];
  const canCombine = additive.includes(metric) && drafts.every(condition=>!condition.metric || additive.includes(condition.metric));
  const career = group === "career" && canCombine;
  const metrics = calculation === "per75" && !career
    ? publishedMetrics.map(([key,label])=>[key,label.replace("per 100", "per 75")])
    : publishedMetrics;
  const value = (field:string) => values[field] ? Number(values[field]) : undefined;
  const query = values.run ? {
    mode:"published", league:"NBA", stage:"Regular",
    season_from:values.season_from ?? "", season_to:values.season_to ?? "",
    person:values.person ?? "", team:values.team ?? "", group:values.group ?? "season",
    metric:values.metric ?? "ws", minimum:value("minimum"), maximum:value("maximum"),
    qualification:value("qualification"), order:values.order ?? "desc",
    calculation:values.calculation ?? "total",
    conditions:conditionQuery(appliedConditions), offset:value("offset") ?? 0,
  } : null;
  const result = useQuery<Result>(query ? {action:"feature",area:"finder",query} : null,generation);
  const data = result.data;
  const apply = (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Array.from(new FormData(event.currentTarget),([key,field])=>[key,String(field).trim()]);
    window.location.hash = href("finder","published",{...Object.fromEntries(fields),...conditionParameters(drafts),run:"1"});
  };
  const select = (field:string,label:string,options:string[][],fallback = "") =>
    <label>{label}<select className="control" name={field} aria-label={label} defaultValue={values[field] ?? fallback}>
      {options.map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select></label>;
  const collect = query && data ? () => {
    if (data.matching > 10_000) throw new Error("This selection exceeds 10,000 rows. Narrow the filters or export the current page.");
    return collectOutputPages(offset=>request<Result>({action:"feature",area:"finder",query:{...query,offset},generation}));
  } : undefined;
  return <>
    <Panel title="Advanced NBA player seasons">
      <form onSubmit={apply}>
        <div className="filters">
          <label>From season<input className="control" name="season_from" placeholder="2023-24" defaultValue={values.season_from}/></label>
          <label>Through season<input className="control" name="season_to" placeholder="2023-24" defaultValue={values.season_to}/></label>
          <label>Player<input className="control" name="person" placeholder="Name or Atlas ID" defaultValue={values.person}/></label>
          <label>Team<input className="control" name="team" placeholder="Name, abbreviation or ID" defaultValue={values.team}/></label>
          <label>Group by<select className="control" name="group" aria-label="Group by" value={career ? "career" : group === "career" ? "season" : group}
            onChange={event=>setGroup(event.target.value)}>
            <option value="season">Single seasons</option><option value="team_season">Team-season splits</option>
            {canCombine && <option value="career">Selected seasons combined</option>}
          </select></label>
        </div>
        <div className="filters">
          <label>Metric<select className="control" name="metric" aria-label="Metric" value={metric} onChange={event=>setMetric(event.target.value)}>
            {metrics.map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Minimum value<input className="control" name="minimum" type="number" step="any" defaultValue={values.minimum}/></label>
          <label>Maximum value<input className="control" name="maximum" type="number" step="any" defaultValue={values.maximum}/></label>
          <label>Minimum games<input className="control" name="qualification" type="number" min="0" defaultValue={values.qualification ?? "1"}/></label>
          {!career && <label>Possession rates<select className="control" name="calculation" aria-label="Possession rates" value={calculation}
            onChange={event=>setCalculation(event.target.value)}>
            <option value="total">Per 100 team possessions</option><option value="per75">Per 75 team possessions</option>
          </select></label>}
          {select("order","Order",[["desc","Highest value"],["asc","Lowest value"]],"desc")}
        </div>
        <StatConditions drafts={drafts} metrics={career ? metrics.filter(([key])=>additive.includes(key)) : metrics}
          onChange={setDrafts} label="Condition" addLabel="Add stat condition"/>
        <div className="inline-actions"><button className="control primary"><Search size={15}/> Find</button></div>
      </form>
      <p className="panel-caption">Published Basketball Reference stats for completed NBA regular seasons. A team filter uses that team’s recorded stints.</p>
    </Panel>
    {result.error ? <ErrorBox text={result.error}/> : result.data ?
      <FinderResults result={result.data} mode="published" parameters={parameters} collect={collect}/> :
      query ? <Pending/> : <Notice>Choose a metric and search the published season records.</Notice>}
  </>;
}

function FinderContent({ mode,generation,parameters }: { mode:Mode; generation:string; parameters:URLSearchParams }) {
  const get = (key:string,fallback = "") => parameters.get(key) ?? fallback;
  const initialSubject = get("subject",mode === "period" ? "team" : "player");
  const [subject,setSubject] = useState(initialSubject);
  const initialPeriod = get("period",mode === "period" ? "q1" : "");
  const [period,setPeriod] = useState(initialPeriod);
  const [periodReport,setPeriodReport] = useState(get("period_report","details"));
  const periodResults = mode === "period" || mode === "records" && period !== "" && subject !== "fixture";
  const aggregate = mode === "totals" || mode === "leaders" || mode === "season_counts";
  const gameContextMode = (mode === "games" || mode === "counts" || mode === "records" || aggregate) && !periodResults;
  const initialMetric = get("metric",initialPeriod && initialSubject === "player" ? "threes" : "points");
  const [selectedMetric,setSelectedMetric] = useState(initialMetric);
  const [details,setDetails] = useState<Row>();
  const compoundMode = mode !== "ask" && mode !== "records" && mode !== "period";
  const knownAppearancesOnly = mode === "games" && get("known_appearances_only") === "1";
  const savedConditions = compoundMode ? readConditions(parameters) : [];
  const [conditionDrafts,setConditionDrafts] = useState(savedConditions);
  const savedGameFilters = aggregate ? readConditions(parameters,"game_filter") : [];
  const [gameFilterDrafts,setGameFilterDrafts] = useState(savedGameFilters);
  const savedSpanConditions = mode === "span" ? readConditions(parameters,"span_game") : [];
  const [spanDrafts,setSpanDrafts] = useState(savedSpanConditions);
  const metrics = periodResults ? subject === "player" ? playerPeriodMetrics : teamPeriodMetrics
    : subject === "fixture" ? fixtureMetrics : subject === "player" ? playerGameMetrics : teamGameMetrics;
  const metric = metrics.some(([key])=>key === selectedMetric) ? selectedMetric : metrics[0][0];
  const groups = mode === "streak" || mode === "span" ?
    [["season","Within one season"],["career","Across seasons"],["stint","Within each franchise stint"]] :
    [["season","Single seasons"],["career","Selected seasons combined"],["team_season","Team-season splits"]];
  const consecutive = mode === "streak" || mode === "span";
  const numeric = (key:string,fallback?:number) => get(key) ? Number(get(key)) : fallback;
  const submitted = ["run","team","season_from","person"].some(key=>parameters.has(key));
  const query = submitted ? {
    mode, subject:initialSubject, league:get("league"), stage:get("stage","Regular"),
    season_from:get("season_from"),season_to:get("season_to"),date_from:get("date_from"),date_to:get("date_to"),
    person:get("person"),team:get("team"),opponent:get("opponent"),side:get("side"),outcome:get("outcome"),metric:initialMetric,
    team_season_result:get("team_season_result"),
    ...readPlayerContext(parameters),
    count_by:get("count_by","entity"),
    game_ordinal:numeric("game_ordinal"),game_ordinal_through:numeric("game_ordinal_through"),ordinal_scope:get("ordinal_scope"),
    playoff_round:get("playoff_round"),series_game_number:numeric("series_game_number"),
    playoff_seed:numeric("playoff_seed"),opponent_seed:numeric("opponent_seed"),venue_status:get("venue_status"),game_duration:get("game_duration"),
    through_quarter:numeric("through_quarter"),quarter_margin_min:numeric("quarter_margin_min"),quarter_margin_max:numeric("quarter_margin_max"),
    minimum:numeric("minimum"),maximum:numeric("maximum"),qualification:numeric("qualification",1),
    conditions:conditionQuery(savedConditions),game_filter_conditions:conditionQuery(savedGameFilters),
    span_game_conditions:conditionQuery(savedSpanConditions),
    span_min_matches:mode === "span" ? numeric("span_min_matches") : undefined,
    known_appearances_only:knownAppearancesOnly,
    qualification_kind:get("qualification_kind","games"),group:get("group","season"),calculation:get("calculation","total"),
    order:get("order","desc"),length:numeric("length",3),anchor:get("anchor","rolling"),period:initialPeriod,period_report:get("period_report","details"),
    offset:numeric("offset",0),question:get("question"),
  } : null;
  const result = useQuery<Result>(query ? {action:"feature",area:"finder",query} : null,generation);
  const data = result.data;
  const collect = query && data ? () => {
    if (data.matching > 10_000) throw new Error("This selection exceeds 10,000 rows. Narrow the filters or export the current page.");
    return collectOutputPages(offset=>request<Result>({action:"feature",area:"finder",query:{...query,offset},generation}));
  } : undefined;

  function apply(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!fields.get("game_ordinal") && !fields.get("game_ordinal_through")) fields.delete("ordinal_scope");
    if (["playoff_round","series_game_number","playoff_seed","opponent_seed"].some(key=>fields.get(key))) fields.set("stage","Playoffs");
    // Empty stage explicitly requests all stages and must survive the URL round trip.
    const values = Array.from(fields).filter(([key,value])=>typeof value === "string" && (key === "stage" || value.trim() !== ""));
    window.location.hash = href("finder",mode,{
      ...Object.fromEntries(values),...conditionParameters(compoundMode ? conditionDrafts : []),
      ...conditionParameters(aggregate ? gameFilterDrafts : [],"game_filter"),
      ...conditionParameters(mode === "span" ? spanDrafts : [],"span_game"),run:"1",
    });
  }
  function select(name:string,label:string,options:string[][],fallback = "") {
    return <label>{label}<select className="control" name={name} defaultValue={get(name,fallback)}>
      {options.map(([key,option])=><option value={key} key={key}>{option}</option>)}
    </select></label>;
  }
  function input(name:string,label:string,options:{type?:string;min?:number;max?:number;step?:number|"any";
    fallback?:string;placeholder?:string;required?:boolean} = {}) {
    return <label>{label}<input className="control" name={name} type={options.type ?? "text"} defaultValue={get(name,options.fallback)}
      min={options.min} max={options.max} step={options.step} placeholder={options.placeholder} required={options.required}/></label>;
  }
  return <>
    <Panel title={modes[mode]}>
      <form onSubmit={apply}>
        {mode === "ask" ? <>
          <div className="filters">
            {input("question","Basketball question",{placeholder:"Stephen Curry last 10 games",required:true})}
            <button className="control primary"><Search size={15}/> Ask</button>
          </div>
          <div className="inline-actions" aria-label="Example questions">
            {["Stephen Curry last 10 games","Stephen Curry average assists vs Lakers in 2023-24",
              "Stephen Curry 40+ points since 2024-01-01","Most games with 30+ points and 10+ assists in 2023-24"].map(example=>
              <a className="control button-link" key={example} href={href("finder","ask",{question:example,run:"1"})}>{example}</a>)}
          </div>
        </> : <>
          {knownAppearancesOnly && <input type="hidden" name="known_appearances_only" value="1"/>}
          <div className="filters">
            <label>Results for<select className="control" name="subject" value={subject} onChange={event=>setSubject(event.target.value)}>
              <option value="player">Players</option><option value="team">Teams</option>
              {(mode === "games" || mode === "records") && <option value="fixture">Fixtures</option>}
            </select></label>
            <label>Metric<select className="control" name="metric" value={metric} onChange={event=>setSelectedMetric(event.target.value)}>
              {metrics.map(([key,label])=><option value={key} key={key}>{label}</option>)}
            </select></label>
            {select("league","League",[["","NBA, BAA & ABA"],["NBA","NBA"],["BAA","BAA"],["ABA","ABA"]])}
            {select("stage","Stage",stages,"Regular")}
            {input("season_from","From season",{placeholder:"2023-24"})}
            {input("season_to","Through season",{placeholder:"2023-24"})}
          </div>
          <div className="filters">
            {subject === "player" && input("person","Player",{placeholder:"Name or Atlas ID"})}
            {input("team","Team",{placeholder:"Name, abbreviation or ID"})}
            {input("opponent",subject === "fixture" ? "Other team" : "Opponent",{placeholder:"Name, abbreviation or ID"})}
            {subject !== "fixture" && select("side",consecutive ? "Sequence side" : "Side",[["","Either"],["home","Designated home"],["away","Designated away"]])}
            {subject !== "fixture" && select("outcome",consecutive ? "Result in every game" : "Result",[["","Either"],["win","Win"],["loss","Loss"]])}
            {input("date_from","From date",{type:"date"})}
            {input("date_to","Through date",{type:"date"})}
          </div>
          {subject === "player" && (gameContextMode || aggregate) && <PlayerContextFields parameters={parameters}/>}
          {subject !== "fixture" && (gameContextMode || aggregate) && <div className="filters">
            {select("team_season_result","Team’s season result",[["","Any"],["playoffs","Played in playoffs"],["missed","Missed verified NBA playoff field"],
              ["finalist","Reached a verified final"],["champion","Won a verified championship"]])}
          </div>}
          {gameContextMode && <details className="panel-caption" open={["game_ordinal","game_ordinal_through","playoff_round","series_game_number","playoff_seed","opponent_seed","venue_status","game_duration","through_quarter"].some(key=>get(key))}>
            <summary>Game number, playoffs, venue and scoring margin</summary>
            <div className="filters">
              {subject !== "fixture" && <>
                {input("game_ordinal","Game number",{type:"number",min:1})}
                {input("game_ordinal_through","Through game number",{type:"number",min:1})}
                {select("ordinal_scope","Count game numbers within",subject === "player" ?
                  [["season","Season"],["career","Career"]] : [["season","Season"]],"season")}
              </>}
              {select("playoff_round","Published playoff round",playoffRounds)}
              {input("series_game_number","Game number in series",{type:"number",min:1,max:7})}
              {input("playoff_seed",subject === "fixture" ? "Either team’s published seed" : "Team’s published seed",{type:"number",min:1,max:16})}
              {subject !== "fixture" && input("opponent_seed","Opponent’s published seed",{type:"number",min:1,max:16})}
              {select("venue_status","Recorded venue status",[["","Any"],["neutral","Neutral site"],["non_neutral","Non-neutral site"]])}
              {select("game_duration","Game length",[["","Any"],["regulation","Regulation"],["overtime","Overtime"]])}
            </div>
            {subject !== "fixture" && <div className="filters">
              {select("through_quarter","Score through quarter",[["","Any"],...periods.slice(0,4).map(([key,label])=>[key.slice(1),label])])}
              {input("quarter_margin_min","Minimum margin through quarter",{type:"number"})}
              {input("quarter_margin_max","Maximum margin through quarter",{type:"number"})}
            </div>}
            <p>Game numbers count recorded appearances or team results within each league and stage before other filters. Add a through number to search a range. Round, series number and seed search the playoffs.</p>
          </details>}
          <div className="filters">
            {mode === "counts" && select("count_by","Count by",[["entity",subject === "player" ? "Player" : "Team"],
              ["entity_season",subject === "player" ? "Player and season" : "Team and season"],
              ...(subject === "player" ? [["team_season","Team games within a season"],["team_game","Players in each team game"],
                ["players_team_season","Distinct players by team and season"],["players_league_season","Distinct players by league and season"]] : []),
              ["league_season","League games within a season"]],"entity")}
            {(mode === "period" || mode === "records" && subject !== "fixture") &&
              <label>Period<select className="control" name="period" value={period} onChange={event=>setPeriod(event.target.value)}>
                {mode === "records" && <option value="">Full game</option>}
                {periods.map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select></label>}
            {mode === "period" && <label>Report<select className="control" name="period_report" value={periodReport}
              onChange={event=>setPeriodReport(event.target.value)}>
              <option value="details">Individual periods</option>
              <option value="counts">Count qualifying periods</option>
            </select></label>}
            {mode === "period" && periodReport === "counts" &&
              select("group","Count by",[["season","Season"],["career","All selected seasons"]],"season")}
            {(aggregate && mode !== "season_counts" || mode === "span" || mode === "streak") && select("group","Group by",groups,"season")}
            {(aggregate || mode === "span") && select("calculation","Calculation",[
              ["total","Total"],["average","Per game"],
              ...(subject === "player" ? [["per36","Per 36 minutes"],["per48","Per 48 minutes"]] : []),
            ],"total")}
            {aggregate && select("qualification_kind","Qualification",[["games","Atlas minimum appearances"],["opportunities","Atlas minimum attempts"],
              ...(mode === "leaders" ? [["nba_shooting","NBA full-season shooting minimums"]] : [])],"games")}
            {aggregate && input("qualification","Minimum to qualify",{type:"number",min:0,fallback:"1"})}
            {mode === "span" && select("anchor","Window",[["rolling","Any consecutive games"],["first","First games"],["last","Most recent games"]],"rolling")}
            {mode === "streak" && select("anchor","Streak starts or ends",[["rolling","Anywhere in the scope"],["first","At the start"],["last","At the end"]],"rolling")}
            {(mode === "span" || mode === "streak") && input("length",mode === "streak" ? "Minimum streak length" : "Games per span",
              {type:"number",min:1,max:82,fallback:"3",required:true})}
            {input("minimum",mode === "streak" ? "Minimum per game" : "Minimum value",{type:"number",step:"any"})}
            {input("maximum",mode === "streak" ? "Maximum per game" : "Maximum value",{type:"number",step:"any"})}
            {mode !== "streak" && select("order","Order",mode === "counts" ?
              [["desc","Most qualifying games"],["asc","Fewest qualifying games"]] : mode === "games" ?
              [["desc","Highest value"],["asc","Lowest value"],["recent","Most recent"]] :
              [["desc","Highest value"],["asc","Lowest value"]],"desc")}
            {!compoundMode && <button className="control primary"><Search size={15}/> Find</button>}
          </div>
          {compoundMode && <>
            <StatConditions drafts={conditionDrafts} metrics={metrics} onChange={setConditionDrafts}
              label={aggregate ? "Aggregate condition" : "Condition"} addLabel={aggregate ? "Add aggregate condition" : "Add stat condition"}/>
            {aggregate && <details className="panel-caption" open={savedGameFilters.length > 0}>
              <summary>Filter games before aggregating</summary>
              <StatConditions drafts={gameFilterDrafts} metrics={metrics} onChange={setGameFilterDrafts}
                label="Game filter" addLabel="Add game filter"/>
            </details>}
            {mode === "span" && <details className="panel-caption" open={Boolean(savedSpanConditions.length || get("span_min_matches"))}>
              <summary>Qualifying games within each span</summary>
              <p>Count games that meet every per-game condition, such as at least 10 points and 10 rebounds.</p>
              <div className="filters">
                {input("span_min_matches","Minimum qualifying games",{type:"number",min:1,max:82,required:spanDrafts.length > 0})}
              </div>
              <StatConditions drafts={spanDrafts} metrics={metrics} onChange={setSpanDrafts} label="Per-game condition" addLabel="Add per-game condition"/>
            </details>}
            <button className="control primary"><Search size={15}/> Find</button>
          </>}
        </>}
      </form>
      {mode === "period" && <p className="panel-caption">Overtime uses the verified number of periods. Special event formats have separate rules in Game Lab.</p>}
      {periodResults && subject === "player" &&
        <p className="panel-caption">Atlas checks attributed stats against the full-game box. Assists require typed credits, and most zero values require a recorded player action in the selected period.</p>}
      {consecutive && <p className="panel-caption">Side and opponent define which games are consecutive. Each included game must meet the selected result. Known DNPs are skipped.</p>}
      {mode === "streak" && <p className="panel-caption">Every included game must meet all stat thresholds. Missing required stats or unresolved appearances break a streak.</p>}
      {mode === "span" && <p className="panel-caption">Spans require a recorded value for every included game.</p>}
      {mode === "leaders" && <p className="panel-caption">NBA shooting minimums apply to a completed 82-game NBA regular season. Atlas qualifications apply to the selected scope.</p>}
      {compoundMode && mode !== "streak" && conditionDrafts.length > 0 && <p className="panel-caption">
        {aggregate || mode === "span" ? "Aggregate thresholds require coverage in every game in the group." : "A game qualifies when every stat condition is met."}
      </p>}
    </Panel>
    {result.error ? <ErrorBox text={result.error}/> : result.data ?
      <FinderResults result={result.data} mode={mode} onDetails={setDetails} parameters={parameters} collect={collect}/> :
      query ? <Pending/> : <Notice>{mode === "ask" ? "Choose an example or enter a basketball question." : "Choose a scope and metric to see the ranked results."}</Notice>}
    {details && (Array.isArray(details.stats) ?
      <FinderEvidence rows={details.stats as Row[]} metric={data?.metric ?? "Value"} onClose={()=>setDetails(undefined)}/> :
      <RecordDrawer row={details} onClose={()=>setDetails(undefined)}/>)}
  </>;
}

function FinderEvidence({rows,metric,onClose}:{rows:Row[];metric:string;onClose:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{ dialog.current?.showModal(); },[]);
  return <dialog ref={dialog} className="drawer" onCancel={onClose}>
    <header className="drawer-header"><h2>Games in this result</h2><button className="control" onClick={onClose}>Close</button></header>
    <Table rows={rows} label="Games in result" columns={[
      {field:"game_date",label:"Game",cell:(row:Row)=><GameLink row={row}/>},
      {field:"value",label:metric,cell:(row:Row)=>
        typeof row.value === "number" ? row.value.toLocaleString(undefined,{maximumFractionDigits:2}) : "Unavailable"},
      "source",
    ]}/>
  </dialog>;
}

function GameLink({row,field = "game_id",date = "game_date"}:{row:Row;field?:string;date?:string}) {
  return <a className="text-link" href={href("game",str(row,field))}>{dateLabel(str(row,date),true)}</a>;
}

function FinderResults({result,mode,onDetails,parameters,collect}:{result:Result;mode:Mode;onDetails?:(row:Row)=>void;
  parameters:URLSearchParams;collect?:()=>Promise<Row[]>}) {
  const isAggregate = result.mode === "totals" || result.mode === "leaders";
  const isRange = result.mode === "streak" || result.mode === "span";
  const isCount = result.mode === "counts";
  const isSeasonCount = result.mode === "season_counts";
  const isPeriodCount = result.mode === "period" && result.period_report === "counts";
  const groupedTeam = isCount && ["team_season","team_game","players_team_season"].includes(result.count_by);
  const groupedLeague = isCount && ["league_season","players_league_season"].includes(result.count_by);
  const teamGame = isCount && result.count_by === "team_game";
  const countPlayers = teamGame || isCount && result.count_by.startsWith("players_");
  const subject = result.subject;
  const pagination = (offset:number) => href("finder",mode,{...Object.fromEntries(parameters),offset:String(offset)});
  const entity = {field:"entity_name",label:groupedLeague ? "League" : groupedTeam ? "Team" : subject === "fixture" ? "Matchup" : subject === "player" ? "Player" : "Team",cell:(row:Row)=>{
    if (groupedTeam) return <TeamLink row={row} name="entity_name"/>;
    if (groupedLeague) return display(row.entity_name);
    const person = mode === "published" ? row.person_id : row.person_id ?? (subject === "player" ? row.entity_id : null);
    if (person != null) return <PersonLink row={{...row,person_id:person}} name="entity_name"/>;
    const team = subject === "team" ? row.team_id ?? row.entity_id : null;
    return team != null ? <TeamLink row={{...row,team_id:team}} name="entity_name"/> : <>{display(row.entity_name)}</>;
  }};
  const rank = {field:"value_rank",label:"Rank",cell:(row:Row)=>row.value == null ? "—" : display(row.value_rank)};
  const number = (value:number) => value.toLocaleString(undefined,{maximumFractionDigits:2});
  const statValue = (value: unknown, label: string) =>
    typeof value === "number" ? number(value) + (label.endsWith("percentage") ? "%" : "") : "Unavailable";
  const measured = {field:"value",label:result.metric,cell:(row:Row)=>{
    const text = statValue(row.value,result.metric);
    if (isPeriodCount && row.entity_id != null) {
      const periodScope = str(row,"period_scope");
      const source = href("finder","period",{
        ...Object.fromEntries(parameters),league:str(row,"league"),offset:"0",period_report:"details",run:"1",
        ...(periodScope ? {season_from:periodScope,season_to:periodScope} : {}),
        [subject === "player" ? "person" : "team"]:String(row.entity_id),
      });
      return <a className="text-link" aria-label={text + " qualifying periods for " + str(row,"entity_name")} href={source}>{text}</a>;
    }
    if (!result.game_scope || teamGame || row.entity_id == null && !groupedTeam && !groupedLeague) return text;
    const {conditions,game_filter_conditions,...scope} = result.game_scope;
    const scopeParameters = Object.fromEntries(Object.entries(scope).filter(([,value])=>value != null)
      .map(([key,value])=>[key,String(value)]));
    const playerOrTeam = subject === "player" ? "person" : "team";
    const destination = isSeasonCount ? "totals" : "games";
    const selectedScope: Record<string,string> = isSeasonCount ? {group:"season",league:str(row,"league")} : {known_appearances_only:"1"};
    if (row.season_year != null) Object.assign(selectedScope,{league:str(row,"league"),season_from:str(row,"season_year"),season_to:str(row,"season_year")});
    if (groupedTeam) selectedScope.team = str(row,"team_id");
    if (row.entity_id != null) selectedScope[playerOrTeam] = String(row.entity_id);
    const unit = isSeasonCount ? "seasons" : countPlayers ? "players" : "games";
    return <a className="text-link" aria-label={text + " qualifying " + unit + " for " + str(row,"entity_name")}
      href={href("finder",destination,{...scopeParameters,...conditionParameters(conditions),
        ...conditionParameters(game_filter_conditions,"game_filter"),...selectedScope,run:"1"})}>{text}</a>;
  }};
  const additional = (result.condition_columns ?? []).filter((column,index,all) =>
    column.label !== result.metric && all.findIndex(other=>other.metric === column.metric) === index);
  const conditionColumns = additional.map(({field,label})=>({field,label,cell:(row:Row)=>statValue(row[field],label)}));
  const comparedMetrics = new Set([result.metric.toLowerCase(),...additional.map(column=>column.metric)]);
  const game = {field:"game_date",label:"Game",cell:(row:Row)=><GameLink row={row}/>};
  const gameContextColumns = [
    ...(parameters.get("game_ordinal") || parameters.get("game_ordinal_through") ? [{field:"game_ordinal",label:"Observed game number"}] : []),
    ...(parameters.get("playoff_round") || parameters.get("series_game_number") ? [
      {field:"playoff_round",label:"Published playoff round",cell:(row:Row)=>
        playoffRounds.find(([key])=>key && key === row.playoff_round)?.[1] ?? "—"},
      {field:"series_game_number",label:"Series game"},
    ] : []),
    ...(parameters.get("playoff_seed") || parameters.get("opponent_seed") ? [
      {field:"home_playoff_seed",label:"Home seed"},{field:"away_playoff_seed",label:"Away seed"},
    ] : []),
    ...(parameters.get("venue_status") ? [{field:"neutral_site",label:"Neutral site"}] : []),
    ...(parameters.get("game_duration") ? [{field:"is_overtime",label:"Overtime"}] : []),
    ...(parameters.get("through_quarter") ? [{field:"quarter_margin",label:"Margin through Q" + parameters.get("through_quarter")}] : []),
  ];
  const columns = isPeriodCount ?
    [rank,entity,"league",{field:"period_scope",label:"Season",cell:(row:Row)=>str(row,"period_scope") || "All selected seasons"},
      measured,{field:"verified_periods",label:"Verified periods"},{field:"candidate_periods",label:"Candidate periods"}] : isCount ?
    [rank,entity,...(teamGame ? [game] : result.count_by !== "entity" ? ["season_year"] : []),measured,
      {field:"evaluated_games",label:countPlayers ? "Players with all stats" : "Games with all stats"},
      {field:"appearances",label:countPlayers ? "Known players" : "Games with recorded appearances"}] :
    isSeasonCount ? [rank,entity,"league",measured,{field:"seasons",label:"Seasons in scope"}] :
    mode === "published" ? [rank,entity,{field:"scope",label:"Season",cell:(row:Row)=>{
      const first = str(row,"first_season");
      const last = str(row,"last_season");
      return first && last ? first === last ? first : first + " to " + last : str(row,"scope");
    }},"team_name","games","minutes",measured,...conditionColumns] :
    isAggregate ? [rank,entity,"league","scope","games",measured,...conditionColumns,"observations","opportunities"] : isRange ?
    [entity,"league","games",measured,
      {field:"first_date",label:"First game",cell:(row:Row)=><GameLink row={row} field="first_game_id" date="first_date"/>},
      {field:"last_date",label:"Last game",cell:(row:Row)=><GameLink row={row} field="last_game_id" date="last_date"/>},
      ...(result.mode === "span" ? conditionColumns : []),
      ...(result.mode === "span" && parameters.has("span_min_matches") ? [
        {field:"span_qualifying_games",label:"Qualifying games"},{field:"span_evaluated_games",label:"Games with all required stats"},
      ] : []),
      ...(result.mode === "streak" ? [{field:"current",label:"Current in scope",cell:(row:Row)=>row.current ? "Yes" : "—"}] : [])] :
    [rank,game,entity,"league","season_type","team_name","opponent_name",
      ...gameContextColumns,
      ...(subject === "player" && result.mode !== "period" ? ["participation","minutes","points","rebounds","assists"]
        .filter(key=>!comparedMetrics.has(key)) : []),
      ...(subject === "fixture" ? ["home_score","away_score"] : []),
      ...(result.mode === "period" ? [{field:"period_label",label:"Period"},"observed_periods","expected_periods"] : []),measured,...conditionColumns,
      {field:"source",label:"Source",cell:(row:Row)=>
        row.game_id ? <a className="text-link" href={href("game",str(row,"game_id"),{tab:"Game sources"})}>{display(row.source)}</a> : display(row.source)}];
  const reportSummary = result.mode === "games" || result.mode === "records" || result.mode === "period";
  return <Panel title={result.interpreted ?? "Results"} action={<span className="caption">{result.matching.toLocaleString()} {result.matching === 1 ? "match" : "matches"}</span>}>
    {isPeriodCount ? <p className="panel-caption">Only periods with a verified {parameters.get("metric")?.replaceAll("_"," ") ?? "stat"} can qualify. Select a count to see the periods.</p> :
    isCount ? <p className="panel-caption">Only known appearances with all required stats can qualify. {teamGame ? "Select the game to open its box score." : "Select a count to see the matching records."}</p> :
    mode !== "published" && <p className="panel-caption">{result.covered.toLocaleString()} of {result.matching.toLocaleString()} have a {result.metric.toLowerCase()} value.
      {reportSummary && result.total !== null && " Total " + number(result.total) + "."}
      {reportSummary && result.average !== null && " Average " + number(result.average) + "."}
    </p>}
    <Table rows={result.rows} columns={columns} onRow={onDetails} label={modes[mode] + " results"}
      research={{key:"finder:" + mode,title:modes[mode] + " results",source:mode === "published" ? "Basketball Reference season statistics" : "Local warehouse games and box scores",allRows:collect,
        spoilerFields:["value","value_rank","wins","home_score","away_score","margin","combined_points",...conditionColumns.map(column=>column.field)],
        preferred:columns.map(column=>typeof column === "string" ? column : column.field)}}/>
    {(result.offset > 0 || result.offset + result.rows.length < result.matching) && <nav className="pagination" aria-label="Finder result pages">
      <a aria-disabled={!result.offset} href={result.offset ? pagination(Math.max(0,result.offset-result.limit)) : undefined}>Previous</a>
      <span>{result.rows.length ? (result.offset+1) + "–" + (result.offset+result.rows.length) : "No rows"}</span>
      <a aria-disabled={result.offset+result.rows.length >= result.matching}
        href={result.offset+result.rows.length < result.matching ? pagination(result.offset+result.limit) : undefined}>Next</a>
    </nav>}
  </Panel>;
}
