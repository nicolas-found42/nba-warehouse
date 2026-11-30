import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { display, href, num, pretty, str, type Row, useQuery } from "./api";
import { ErrorBox, Notice, Panel, Pending, PersonLink, RecordDrawer, RecordsLink, Table, TeamLink } from "./ui";

type Index = { tracking: Row[]; estimated: Row[]; matchup: Row[] };
type Result = { summary: Row; rows: Row[]; relation: string };
type Bounds = { minX:string;maxX:string;minY:string;maxY:string };
type TaggedRow = { row:Row; cohort:string; second:boolean };
const analysisSources:Record<string,string> = {tracking:"fact_tracking_season",estimated:"fact_player_season_estimated",matchup:"fact_season_matchup"};
const blank: Bounds = {minX:"",maxX:"",minY:"",maxY:""};
const metricLabels: Record<string,string> = {
  PASSES_MADE:"Passes made", POTENTIAL_AST:"Potential assists", GP:"Games", AST:"Assists",
  e_pace:"Estimated pace", e_net_rating:"Estimated net rating",
  matchup_fga:"Matchup FGA", matchup_fg_pct:"Matchup FG%", partial_poss:"Partial possessions",
};

const unique = (values:string[]) => [...new Set(values)];
const fieldLabel = (field:string) => metricLabels[field] ?? pretty(field);

function readBounds(parameters: URLSearchParams): Bounds {
  const value = (key: string) => {
    const bound = parameters.get(key) ?? "";
    return bound && Number.isFinite(Number(bound)) ? bound : "";
  };
  return {minX:value("minX"),maxX:value("maxX"),minY:value("minY"),maxY:value("maxY")};
}

function pointId({ row, cohort }: TaggedRow): string {
  return JSON.stringify([cohort, row.person_id, row.team_id, row.off_player_id, row.def_player_id, row.label, row.x, row.y]);
}

export function Workbench({ generation,parameters }: {generation:string;parameters:URLSearchParams}) {
  const index=useQuery<Index>({action:"workbench"},generation);
  if (index.error) return <ErrorBox text={index.error}/>;
  if (!index.data) return <Pending/>;
  return <Cohorts index={index.data} generation={generation} parameters={parameters}/>;
}

function Cohorts({index,generation,parameters}: {index:Index;generation:string;parameters:URLSearchParams}) {
  const mode=parameters.get("mode") ?? "tracking";
  const source=mode==="matchup"?index.matchup:mode==="estimated"?index.estimated:index.tracking;
  const yearKey=mode==="matchup"?"season_id":"season_year";
  const years=unique(source.map(row=>str(row,yearKey)));
  const year=parameters.get("year") || (years.includes("2025-26") ? "2025-26" : years[0] ?? "");
  const scoped=source.filter(row=>row[yearKey]===year);
  const stageKey=mode==="matchup"?"matchup_type":"season_type";
  const stages=unique(scoped.map(row=>str(row,stageKey)).filter(Boolean));
  const stage=stages.includes(parameters.get("stage")??"") ? parameters.get("stage")! : stages.includes("Regular")?"Regular":stages[0]??"";
  const entity=parameters.get("entity")||"player";
  const measures=unique(scoped.filter(row=>row.season_type===stage&&row.entity===entity).map(row=>str(row,"measure")));
  const measure=measures.includes(parameters.get("measure")??"")?parameters.get("measure")!:measures.includes("Passing")?"Passing":measures[0]??"";
  const minimum=parameters.get("minimum") ?? (mode==="matchup"?"30":mode==="tracking"&&measure==="Passing"?"25":"0");
  const minimumX=parameters.get("x_min") ?? (mode==="tracking"&&measure==="Passing"?"500":"");
  const person=parameters.get("person")??"";
  const comparison=parameters.get("comparison")??"";
  const bounds=readBounds(parameters);
  const requestedOffset=Number(parameters.get("offset"));
  const offset=Number.isSafeInteger(requestedOffset)&&requestedOffset>0?requestedOffset:0;
  const [record,setRecord]=useState<Row>();
  const cohort={ mode, year, stage, entity, measure, x:"",y:"", min_sample:Math.max(0,Math.floor(Number(minimum)||0)), min_x:minimumX===""?null:Number(minimumX), person };
  const metrics=useQuery<Row[]>(year?{action:"metric_fields",cohort}:null,generation);
  const names=metrics.data?.map(row=>str(row,"name"))??[];
  const preferred = mode==="matchup"?["matchup_fga","matchup_fg_pct"]:mode==="estimated"?["e_pace","e_net_rating"]:measure==="Passing"?["PASSES_MADE","POTENTIAL_AST"]:["GP","MIN"];
  const choose=(key:string,favorite:string,other:string) => {
    const requested=parameters.get(key)??"";
    return names.includes(requested)?requested:names.includes(favorite)?favorite:other;
  };
  const x=choose("x",preferred[0],names[0]??"");
  const y=choose("y",preferred[1],names.find(field=>field!==x)??x);
  const ready=!!(x&&y&&year);
  const result=useQuery<Result>(ready?{action:"compare",cohort:{...cohort,x,y}}:null,generation);
  const other=useQuery<Result>(ready&&comparison?{action:"compare",cohort:{...cohort,year:comparison,x,y}}:null,generation);
  const rows:TaggedRow[]=[...(result.data?.rows??[]).map(row=>({row,cohort:year,second:false})),...(other.data?.rows??[]).map(row=>({row,cohort:comparison,second:true}))];
  const selectedPoint=parameters.get("point");
  const selected=selectedPoint?rows.find(item=>pointId(item)===selectedPoint):undefined;
  const hasBrush=Object.values(bounds).some(Boolean);
  const inRange=(value:number,start:string,end:string)=> (!start||value>=Number(start))&&(!end||value<=Number(end));
  const filtered=rows.filter(item=>inRange(Number(item.row.x),bounds.minX,bounds.maxX)&&inRange(Number(item.row.y),bounds.minY,bounds.maxY));
  const page=filtered.slice(offset,offset+40);
  const taggedByRow=new Map(rows.map(item=>[item.row,item]));
  const primary=result.data?.summary;
  const labelX=fieldLabel(x),labelY=fieldLabel(y);
  const rate = x==="PASSES_MADE"&&y==="POTENTIAL_AST";
  const averageLabel=rate?"Potential assists per pass":"Unweighted mean Y";
  const averageValue=rate?(Number(primary?.total_x)>0?(Number(primary?.total_y)/Number(primary?.total_x)*100).toFixed(2)+"%":"—"):display(primary?.average_y);
  const hasAllRows=!!result.data&&Number(primary?.eligible)<=result.data.rows.length&&
    (!comparison||!!other.data&&Number(other.data.summary.eligible)<=other.data.rows.length);
  const update=(changes:Record<string,string>, replace=false)=>{
    const updated = {...Object.fromEntries(parameters),mode,year,stage,entity,measure,minimum,x_min:minimumX,person,comparison,x,y,...changes};
    const next = href("workbench",undefined,Object.fromEntries(Object.entries(updated).filter(([,value])=>value!=="")));
    if (next === window.location.hash) return;
    if (replace) {
      window.history.replaceState(window.history.state,"",next);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } else window.location.hash=next;
  };
  const change=(changes:Record<string,string>)=>update({...blank,offset:"",point:"",...changes});
  const setBrush=(next:Bounds)=>update({...next,offset:""},true);
  const setOffset=(next:number)=>update({offset:next?String(next):""},true);
  const point=(item:TaggedRow)=>{update({point:pointId(item)},true);setRecord(item.row);};
  return <>
    <div className="headline"><div><h1>Compare stats</h1><p className="subhead">Compare seasons, teams, players and matchups.</p></div><ChartNoAxesCombined size={29}/></div>
    <div className="tabs">{[["tracking","Tracking & hustle"],["estimated","Estimated ratings"],["matchup","Player matchups"]].map(([value,label])=>
      <a key={value} aria-current={mode===value?"page":undefined} href={href("workbench",undefined,{mode:value})}>{label}</a>
    )}</div>
    <div className="panel filters workbench-filters">
      <label>{mode==="matchup"?"Provider season":"Season"}<select className="control" value={year} onChange={event=>change({year:event.target.value,comparison:""})}>
        {years.map(value=><option key={value}>{value}</option>)}
      </select></label>
      {mode==="tracking" && <>
        <label>Stage<select className="control" value={stage} onChange={event=>change({stage:event.target.value})}>{stages.map(value=><option key={value}>{value}</option>)}</select></label>
        <label>Players or teams<select className="control" value={entity} onChange={event=>change({entity:event.target.value})}><option value="player">Players</option><option value="team">Teams</option></select></label>
        <label>Measure<select className="control" value={measure} onChange={event=>change({measure:event.target.value,x:"",y:"",x_min:"",minimum:"0"})}>
          {measures.map(value=><option key={value}>{value}</option>)}
        </select></label>
      </>}
      {mode!=="matchup" && <label>Compare season<select className="control" value={comparison} onChange={event=>change({comparison:event.target.value})}>
        <option value="">None</option>{years.filter(value=>value!==year).map(value=><option key={value}>{value}</option>)}
      </select></label>}
      {mode==="matchup" && <label>Player ID (optional)<input className="control numeric-control" type="number" min="0" key={person}
        defaultValue={person} onBlur={event=>{if (person!==event.target.value) change({person:event.target.value});}} onKeyDown={event=>{if (event.key==="Enter") event.currentTarget.blur();}}/></label>}
      <label>{mode==="matchup"?"Minimum matchup FGA":"Minimum games"}<input className="control numeric-control" type="number" min="0" step="1" key={minimum}
        defaultValue={minimum} onBlur={event=>{if (minimum!==event.target.value) change({minimum:event.target.value});}} onKeyDown={event=>{if (event.key==="Enter") event.currentTarget.blur();}}/></label>
      <label>Minimum {labelX || "X value"}<input className="control numeric-control" type="number" step="any" key={minimumX} defaultValue={minimumX}
        onBlur={event=>{if (minimumX!==event.target.value) change({x_min:event.target.value});}} onKeyDown={event=>{if (event.key==="Enter") event.currentTarget.blur();}}/></label>
    </div>
    {mode==="matchup" && <p className="policy-text">Directional offense–defense season summaries. Percentages are undefined when their matching attempt count is zero.</p>}
    {mode==="estimated" && <p className="policy-text">Provider estimates are season–player–team observations. These records carry no postseason selector.</p>}
    {metrics.error ? <ErrorBox text={metrics.error}/> : metrics.data ? names.length ? <>
      <div className="filters">
        <label>X axis<select className="control" value={x} onChange={event=>change({x:event.target.value,x_min:""})}>{names.map(name=><option value={name} key={name}>{fieldLabel(name)}</option>)}</select></label>
        <label>Y axis<select className="control" value={y} onChange={event=>change({y:event.target.value})}>{names.map(name=><option value={name} key={name}>{fieldLabel(name)}</option>)}</select></label>
      </div>
      {result.error ? <ErrorBox text={result.error}/> : result.data ? <>
        {other.error && <ErrorBox text={other.error}/>}
        <div className="metric-strip">
          <div><span>Observed in scope</span><strong>{Number(primary?.observed??0).toLocaleString()}</strong></div>
          <div><span>Eligible for both axes</span><strong>{Number(primary?.eligible??0).toLocaleString()}</strong></div>
          <div><span>{averageLabel}</span><strong>{averageValue}</strong></div>
          {other.data && <div><span>{comparison} eligible</span><strong>{Number(other.data.summary.eligible).toLocaleString()}</strong></div>}
        </div>
        <Panel title="Stat comparison" action={<RecordsLink relation={analysisSources[mode] ?? result.data.relation} column={mode==="matchup"?"season_id":"season_year"} value={year}/>}>
          {rows.length ? <>
            <Scatter rows={rows} highlighted={filtered} xLabel={labelX} yLabel={labelY} bounds={bounds} selected={selected} onBrush={setBrush} onPoint={point}/>
            <div className="chart-footer"><span><i className="legend-mark home"/>{year}</span>{other.data&&<span><i className="legend-mark away"/>{comparison}</span>}
              <span>{filtered.length.toLocaleString()} selected · {rows.length.toLocaleString()} plotted</span>
              <span className="push">Drag to select · click a point to inspect</span>
            </div>
            {Number(primary?.eligible)>result.data.rows.length && <p className="panel-caption">Plot capped at {result.data.rows.length.toLocaleString()} primary observations, ordered by sample size. Browse the source relation to reach the full cohort.</p>}
            <div className="filters bounds-form">{([["minX","X from"],["maxX","X to"],["minY","Y from"],["maxY","Y to"]] as const).map(([key,label])=>
              <label key={key}>{label}<input type="number" step="any" className="control numeric-control" value={bounds[key]} onChange={event=>setBrush({...bounds,[key]:event.target.value})}/></label>
            )}<button className="control" disabled={!hasBrush} onClick={()=>setBrush(blank)}>Clear selection</button></div>
          </> : <Notice>No observations meet both metric and sample requirements.</Notice>}
        </Panel>
        <Panel title={mode==="matchup"?"Matched player pairs":"Players and teams in view"} action={<span className="caption">{filtered.length.toLocaleString()} rows in view</span>}>
          <Table rows={page.map(item=>item.row)} columns={[
            {field:"cohort",label:"Season",cell:row=>taggedByRow.get(row)?.cohort},
            {field:"label",label:mode==="matchup"?"Offense → defense":"Observation",cell:row=>mode==="matchup"?<>
              <PersonLink row={row} field="off_player_id" name="offense_name"/> <ArrowRight size={11}/> <PersonLink row={row} field="def_player_id" name="defender_name"/>
            </>:row.person_id?<PersonLink row={row} name="label"/>:<TeamLink row={row} name="label"/>},
            {field:"x",label:labelX},{field:"y",label:labelY},{field:"sample",label:mode==="matchup"?"FGA":"Games"},
          ]} onRow={row=>{const item=taggedByRow.get(row);if(item)point(item);}}
          research={{key:`workbench:${mode}`,title:"Stat comparison",source:`core.${analysisSources[mode] ?? result.data.relation}`,
            allRows:hasAllRows?()=>filtered.map(item=>item.row):undefined,
            summary:[["X metric",labelX],["Y metric",labelY],["Observed in scope",String(primary?.observed ?? 0)],
              ["Eligible for both axes",String(primary?.eligible ?? 0)],[averageLabel,averageValue],["Selected points",String(filtered.length)]],
            exportValue:(row,field)=>field==="cohort"?taggedByRow.get(row)?.cohort:row[field]}}/>
          <div className="pagination"><button className="control" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-40))}>Previous</button>
            <span>{page.length?offset+1+"–"+(offset+page.length):"0 rows"}</span><button className="control" disabled={offset+40>=filtered.length} onClick={()=>setOffset(offset+40)}>Next</button></div>
        </Panel>
      </> : <Pending/>}
    </> : <Notice>No numeric metrics are available for this cohort.</Notice> : <Pending text="Loading metric definitions…"/>}
    {record&&<RecordDrawer row={record} onClose={()=>setRecord(undefined)}/>}
  </>;
}

function Scatter({rows,highlighted,bounds,selected,xLabel,yLabel,onBrush,onPoint}:{
  rows:TaggedRow[];highlighted:TaggedRow[];bounds:Bounds;selected?:TaggedRow;xLabel:string;yLabel:string;
  onBrush:(bounds:Bounds)=>void;onPoint:(row:TaggedRow)=>void;
}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const drag=useRef<{x:number;y:number} | undefined>(undefined);
  const width=900,height=330,left=65,right=875,top=17,bottom=280;
  const lowerX = Math.min(...rows.map(item=>Number(item.row.x)));
  const lowerY = Math.min(...rows.map(item=>Number(item.row.y)));
  const upperX = Math.max(...rows.map(item=>Number(item.row.x)));
  const upperY = Math.max(...rows.map(item=>Number(item.row.y)));
  const [minX,maxX]=lowerX===upperX?[lowerX-1,upperX+1]:[lowerX,upperX];
  const [minY,maxY]=lowerY===upperY?[lowerY-1,upperY+1]:[lowerY,upperY];
  const xx=(value:number)=>left+(value-minX)/(maxX-minX)*(right-left);
  const yy=(value:number)=>bottom-(value-minY)/(maxY-minY)*(bottom-top);
  const valueX=(pixel:number)=>minX+(Math.max(left,Math.min(right,pixel))-left)/(right-left)*(maxX-minX);
  const valueY=(pixel:number)=>minY+(bottom-Math.max(top,Math.min(bottom,pixel)))/(bottom-top)*(maxY-minY);
  useEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    const scale=Math.min(2,Math.max(1,window.devicePixelRatio));
    element.width=width*scale;element.height=height*scale;
    const ctx=element.getContext("2d");
    if(!ctx)return;
    ctx.scale(scale,scale);ctx.font='11px "Geist Variable",sans-serif';
    ctx.fillStyle="#665e55";ctx.strokeStyle="#ded4c7";
    for(let tick=0;tick<=5;tick++){
      const x=minX+(maxX-minX)*tick/5,y=minY+(maxY-minY)*tick/5;
      ctx.beginPath();ctx.moveTo(xx(x),top);ctx.lineTo(xx(x),bottom);ctx.moveTo(left,yy(y));ctx.lineTo(right,yy(y));ctx.stroke();
      ctx.textAlign="center";ctx.fillText(display(x),xx(x),bottom+17);ctx.textAlign="right";ctx.fillText(display(y),left-7,yy(y)+4);
    }
    if(Object.values(bounds).some(Boolean)){
      const x1=xx(bounds.minX===""?minX:Number(bounds.minX)),x2=xx(bounds.maxX===""?maxX:Number(bounds.maxX));
      const y1=yy(bounds.minY===""?minY:Number(bounds.minY)),y2=yy(bounds.maxY===""?maxY:Number(bounds.maxY));
      ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
      ctx.fillStyle="#a34b2e17";ctx.fillRect(x1,y2,x2-x1,y1-y2);
      ctx.strokeStyle="#a34b2e70";ctx.strokeRect(x1,y2,x2-x1,y1-y2);ctx.restore();
    }
    const visible=new Set(highlighted);
    rows.forEach(item=>{
      const active=selected?.row.label===item.row.label&&selected?.cohort===item.cohort;
      ctx.globalAlpha=visible.has(item)?(active?1:.71):.13;
      ctx.fillStyle=item.second?"#28686e":"#a63824";ctx.beginPath();
      ctx.arc(xx(Number(item.row.x)),yy(Number(item.row.y)),active?6:3.2,0,Math.PI*2);ctx.fill();
    });
    ctx.globalAlpha=1;ctx.fillStyle="#484037";ctx.textAlign="center";ctx.fillText(xLabel,(left+right)/2,height-9);
    ctx.save();ctx.translate(14,(top+bottom)/2);ctx.rotate(-Math.PI/2);ctx.fillText(yLabel,0,0);ctx.restore();
  });
  function local(event:PointerEvent<HTMLCanvasElement>){
    const box=event.currentTarget.getBoundingClientRect();
    return {x:(event.clientX-box.left)/box.width*width,y:(event.clientY-box.top)/box.height*height};
  }
  function finish(event:PointerEvent<HTMLCanvasElement>){
    if(!drag.current)return;
    const start=drag.current,end=local(event);drag.current=undefined;
    if(Math.hypot(start.x-end.x,start.y-end.y)>7){
      onBrush({minX:String(valueX(Math.min(start.x,end.x))),maxX:String(valueX(Math.max(start.x,end.x))),
        minY:String(valueY(Math.max(start.y,end.y))),maxY:String(valueY(Math.min(start.y,end.y)))});
    }else{
      let nearest:TaggedRow|undefined,distance=10;
      for(const item of rows){
        const delta=Math.hypot(xx(Number(item.row.x))-end.x,yy(Number(item.row.y))-end.y);
        if(delta<distance){distance=delta;nearest=item;}
      }
      if(nearest)onPoint(nearest);
    }
  }
  return <canvas ref={canvas} className="scatter" role="img" aria-label={xLabel+" versus "+yLabel+". Use the numeric range controls or record table for keyboard access."}
    onPointerDown={event=>{drag.current=local(event);event.currentTarget.setPointerCapture(event.pointerId);}} onPointerUp={finish} onPointerCancel={()=>{drag.current=undefined;}}/>;
}
