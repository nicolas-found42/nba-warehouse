import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { dateLabel, display, href, num, pretty, request, str, type Row, useQuery } from "./api";
import { historyLink, records, sections } from "./records";
import { collectOutputPages } from "./research-output";
import { ErrorBox, Panel, Pending, PersonLink, RecordDrawer, Table, TeamLink } from "./ui";

type Page = { columns: Row[]; rows: Row[]; more: boolean };
const navigationFields=["season_year","season_end_year","draft_year","game_date","transaction_date","league","display_name",
  "player_name","team_name","kind","award","arena_name","city","last_name","person_id","team_id","game_id"];
const linkMode:Record<string,string> = {person_id:"person",off_player_id:"person",def_player_id:"person",team_id:"team",home_team_id:"team",away_team_id:"team",winner_team_id:"team",official_id:"official",arena_id:"venue",game_id:"game",transaction_id:"transaction"};
const alphabetic=new Set(["dim_person","dim_team","dim_arena","dim_official","fact_draft_pick","fact_award_vote"]);
const recommended:Record<string,string> = {
  dim_person:"display_name",dim_team:"display_name",dim_arena:"arena_name",dim_official:"last_name",
  fact_draft_pick:"draft_year",fact_draft_combine:"player_name",fact_award_vote:"season_end_year",
  fact_transaction:"transaction_date",fact_player_salary:"season_end_year",fact_coach_season:"season_year",
};

export function LeagueHistory({slug,generation,parameters}: {slug:string;generation:string;parameters:URLSearchParams}) {
  const entry=Object.entries(records).find(([,spec])=>spec.slug===slug);
  if (entry) return <HistoryResults key={entry[0]} relation={entry[0]} generation={generation} parameters={parameters}/>;
  return <>
    <div className="headline"><div><h1>League history</h1><p className="subhead">Explore the people, places and milestones behind the game.</p></div></div>
    <div className="history-grid">{sections.map(section=><Panel key={section.title} title={section.title}>
      <p className="panel-caption">{section.description}</p>
      <div className="short-links">{section.links.map(link=><a key={link} href={historyLink(link)}>
        {records[link].title} <ArrowRight size={14}/></a>)}</div>
    </Panel>)}</div>
  </>;
}

function HistoryResults({relation,generation,parameters}: {relation:string;generation:string;parameters:URLSearchParams}) {
  const spec=records[relation];
  const q=parameters.get("q")??"";
  const requestedField=parameters.get("field")??"";
  const offset=Math.max(0,Number(parameters.get("offset"))||0);
  const sort=parameters.get("sort") ?? (alphabetic.has(relation)?recommended[relation]:"") ?? "";
  const descending=parameters.get("order")==="desc" || !parameters.has("order")&&["draft_year","season_end_year"].includes(sort);
  const exact=/^\d|^\d{4}-\d{2}$/.test(q) || !!requestedField && requestedField.endsWith("_id") || requestedField==="league";
  const query = {action:"record_page",name:relation,column:requestedField,filter:q,exact,sort,descending};
  const result=useQuery<Page>({...query,offset},generation);
  const [input,setInput]=useState(q);
  const [activeField,setActiveField]=useState(requestedField);
  const [details,setDetails]=useState<Row>();
  const fields=result.data?.columns.map(field=>str(field,"name"))??[];
  const allowed=fields.filter(field=>navigationFields.includes(field)||field===requestedField);
  const field=activeField || recommended[relation] || allowed[0] || "";
  const preview=spec.columns.filter(key=>fields.includes(key));
  const next=(params:Record<string,string>)=>href("history",spec.slug,{field:requestedField,q,sort,order:descending?"desc":"asc",...params});

  function apply(event:FormEvent) {
    event.preventDefault();
    window.location.hash=next({field,q:input.trim(),offset:""});
  }

  function cell(row:Row,key:string) {
    const value=row[key];
    if (value && typeof value==="object") return <button className="bare-button" onClick={()=>setDetails(row)}>Show stats</button>;
    const link=linkMode[key];
    if (key==="person_id" && value!=null && (row.display_name!=null||row.player_name!=null)) {
      return <PersonLink row={row} name={row.display_name!=null?"display_name":"player_name"}/>;
    }
    if (key==="team_id" && value!=null && row.team_name!=null) return <TeamLink row={row}/>;
    if (key==="player_name" && row.person_id!=null) return <PersonLink row={row} name="player_name"/>;
    if (key==="display_name" && relation==="dim_person") return <PersonLink row={row}/>;
    if (key==="display_name" && relation==="dim_team") return <TeamLink row={row} name="display_name"/>;
    if (key==="arena_name" && relation==="dim_arena") return <a className="text-link" href={href("venue",str(row,"arena_id"))}>{display(value)}</a>;
    if (key==="last_name" && relation==="dim_official") return <a className="text-link" href={href("official",str(row,"official_id"))}>{display(value)}</a>;
    if (key==="description" && relation==="fact_transaction") return <a className="text-link" href={href("transaction",str(row,"transaction_id"))}>{display(value)}</a>;
    if (key==="overall_pick" && (num(row,key)??0)<=0) return "Unranked";
    if (key==="salary_usd" && value!=null) return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(Number(value));
    if (link && value!=null) return <a className="text-link" href={href(link,String(value))}>{str(row.labels as Row|undefined,key,display(value))}</a>;
    if (key.endsWith("_date") && value!=null) return dateLabel(String(value),true);
    return display(value);
  }

  return <>
    <div className="crumbs"><a className="text-link" href={href("history")}><ArrowLeft size={14}/> League history</a></div>
    <div className="headline"><div><h1>{spec.title}</h1>{spec.description&&<p className="subhead">{spec.description}</p>}</div></div>
    <Panel title={relation==="dim_person"?"Players":relation==="dim_arena"?"Venues":"Results"}>
      {result.data && fields.length>0 && <>
        {allowed.length>0&&<form className="filters" onSubmit={apply}>
          <label>Find by<select className="control" value={field} onChange={event=>setActiveField(event.target.value)}>
            {allowed.map(name=><option key={name} value={name}>{fieldName(name)}</option>)}
          </select></label>
          <label>{fieldName(field)}<input className="control" type="search" value={input} onChange={event=>setInput(event.target.value)}/></label>
          <button className="control primary"><Search size={14}/> Find</button>
          {q&&<a className="control button-link" href={next({field:"",q:"",offset:""})} onClick={()=>setInput("")}>Clear</a>}
        </form>}
        <div className="inline-actions">
          {sort&&<a className="control button-link" href={next({order:descending?"asc":"desc",offset:""})}>{descending?<ArrowDown size={13}/>:<ArrowUp size={13}/>} {pretty(sort)}</a>}
        </div>
      </>}
      {result.error?<ErrorBox text={result.error}/>:result.data?<>
        <Table rows={result.data.rows} columns={fields.map(key=>({field:key,label:fieldName(key),cell:row=>cell(row,key)}))} onRow={setDetails}
          research={{key:`history:${relation}`,title:spec.title,source:`core.${relation}`,preferred:preview,
            allRows:()=>collectOutputPages(pageOffset=>request<Page>({...query,offset:pageOffset,generation}))}}
          sort={{field:sort,descending,onChange:key=>{window.location.hash=next({sort:key,order:sort===key&&descending?"asc":"desc",offset:""});}}}/>
        <div className="pagination">
          <a aria-disabled={!offset} href={offset?next({offset:String(Math.max(0,offset-50))}):undefined}>Previous</a>
          <span>{result.data.rows.length?offset+1+"–"+(offset+result.data.rows.length):"No matches"}</span>
          <a aria-disabled={!result.data.more} href={result.data.more?next({offset:String(offset+50)}):undefined}>Next</a>
        </div>
      </>:<Pending/>}
    </Panel>
    {details&&<RecordDrawer row={details} fields={fields} onClose={()=>setDetails(undefined)}/>}
  </>;
}

function fieldName(field:string) {
  const names:Record<string,string> = {person_id:"Player",team_id:"Team",home_team_id:"Home team",away_team_id:"Away team",winner_team_id:"Winner",off_player_id:"Offensive player",def_player_id:"Defender",official_id:"Referee"};
  return names[field] ?? pretty(field);
}
