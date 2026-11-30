import { Activity, ArrowRight, Bookmark, BookOpen, CalendarDays, Eye, EyeOff, History, Layers3, RefreshCw, Search, SlidersHorizontal, UsersRound, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { dateLabel, href, request, timestampLabel, type Release, type Row, str, useQuery } from "./api";
import { LeagueHistory } from "./history";
import { Replay } from "./replay";
import { Workbench } from "./workbench";
import { DetailView, Directory, PlayerView, TeamView, TransactionView } from "./people";
import { Seasons, type Archive } from "./seasons";
import { Scoreboard, useScoreAlerts, useScoreAlertsEnabled, useSpoilerControl } from "./scoreboard";
import { Research } from "./research";
import { ResearchOutputProvider, ResearchTools, researchDefaultHref } from "./research-output";
import { ErrorBox, Notice, Panel, Pending } from "./ui";
import brand from "../src-tauri/icons/icon.png";

const GameView = lazy(() => import("./game").then(module => ({ default: module.GameView })));
const CompetitionFinder = lazy(() => import("./competition-finder").then(module => ({ default: module.CompetitionFinder })));
const EventFinder = lazy(() => import("./event-finder").then(module => ({ default: module.EventFinder })));
const Finder = lazy(() => import("./finder").then(module => ({ default: module.Finder })));
const Lineups = lazy(() => import("./lineups").then(module => ({ default: module.Lineups })));
const Shooting = lazy(() => import("./shooting").then(module => ({ default: module.Shooting })));
const Postseason = lazy(() => import("./postseason").then(module => ({ default: module.Postseason })));
const FrontOffice = lazy(() => import("./front-office").then(module => ({ default: module.FrontOffice })));

const nav = [
  [CalendarDays,"Seasons","seasons"],
  [Activity,"Games","scoreboard"],
  [UsersRound,"People & Teams","directory"],
  [SlidersHorizontal,"Research","research"],
  [Layers3,"Compare stats","workbench"],
  [History,"League history","history"],
] as const;

function readRoute() {
  const hash = window.location.hash || researchDefaultHref("seasons") || "#seasons";
  const [route, query] = hash.slice(1).split("?",2);
  const [view, id] = route.split("/",2);
  let decoded = "";
  try { decoded = decodeURIComponent(id ?? ""); } catch { /* malformed bookmark */ }
  return {view:view || "seasons", id:decoded, parameters:new URLSearchParams(query)};
}

export function App() {
  const [route,setRoute] = useState(readRoute);
  const [release,setRelease] = useState<Release>();
  const [refreshing,setRefreshing] = useState(true);
  const [error,setError] = useState("");
  const [search,openSearch] = useState(false);
  const [status,openStatus] = useState(false);
  const [saved,openSaved] = useState(false);
  const [bookmarks,setBookmarks] = useState<BookmarkItem[]>(readBookmarks);
  const workspace = useRef<HTMLElement>(null);
  const generation = release?.generation;
  const archive = useQuery<Archive>(release && route.view === "seasons" ? {action:"home"} : null, generation);
  const spoiler = useSpoilerControl();
  const alertsEnabled = useScoreAlertsEnabled();
  useScoreAlerts(generation);
  useEffect(() => {
    const change = () => { openSearch(false); openSaved(false); setRoute(readRoute()); };
    window.addEventListener("hashchange",change);
    window.addEventListener("atlas-presets",change);
    return () => {
      window.removeEventListener("hashchange",change);
      window.removeEventListener("atlas-presets",change);
    };
  },[]);
  useEffect(() => { workspace.current?.scrollTo(0,0); }, [route.view,route.id]);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); openSearch(true);
      }
    };
    window.addEventListener("keydown",keyboard);
    return () => window.removeEventListener("keydown",keyboard);
  },[]);
  async function refresh(force: boolean) {
    setRefreshing(true); setError("");
    try { setRelease(await request<Release>({action:"release",refresh:force})); }
    catch (caught) { setError(String(caught)); }
    finally { setRefreshing(false); }
  }
  useEffect(() => { void refresh(false); },[]);
  useEffect(() => {
    if (!alertsEnabled) return;
    let stopped = false;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const next = await request<Release>({ action: "release", refresh: true });
        if (!stopped) setRelease(current => current?.generation === next.generation ? current : next);
      } catch {
        // The current snapshot remains available while a warehouse writer finishes.
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void check(),60_000);
    const checkOnFocus = () => void check();
    window.addEventListener("focus",checkOnFocus);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus",checkOnFocus);
    };
  },[alertsEnabled]);
  const active = ["person","team","venue","official","transaction"].includes(route.view) ? "directory" :
    ["game","replay"].includes(route.view) ? "scoreboard" :
    ["finder","competition-finder","event-finder","lineups","shooting","postseason","front-office"].includes(route.view) ? "research" : route.view;
  const props = { id: route.id, generation: generation ?? "", parameters: route.parameters };
  const hideGame = route.view === "game" && route.id && spoiler.hidden(route.id);

  function changeBookmarks(next:BookmarkItem[]) {
    setBookmarks(next);
    try { localStorage.setItem("atlas-bookmarks",JSON.stringify(next)); } catch { /* session memory remains available */ }
  }
  function savePage() {
    const location=window.location.hash || href("seasons");
    if(bookmarks.some(item=>item.location===location))return;
    const heading=spoiler.hideScores && route.view === "game" ? "" : workspace.current?.querySelector("h1")?.textContent;
    const title=heading || (route.view==="game" ? "Game "+route.id : route.id || "Basketball Atlas");
    changeBookmarks([{location,title},...bookmarks]);
  }

  return <ResearchOutputProvider release={release} hideScores={spoiler.hideScores}><div className="app">
    <aside className="sidebar">
      <a className="brand" href={href("seasons")}><img src={brand} width={33} height={33} alt="" /><div>Basketball<br /><strong>Atlas</strong></div></a>
      <nav aria-label="Explore">{nav.map(([Icon,name,id]) => <a className={active===id ? "nav-item selected" : "nav-item"} key={id} href={researchDefaultHref(id) ?? href(id)} aria-current={active===id ? "page" : undefined}>
        <Icon size={17}/>{name}
      </a>)}</nav>
      <div className="sidebar-bottom"><BookOpen size={16}/> NBA · BAA · ABA</div>
    </aside>
    <main className="workspace" ref={workspace}>
      <header className="toolbar">
        <button className="search" onClick={() => openSearch(true)} disabled={!release}><Search size={16}/> Search games, players, or teams <kbd>⌘ K</kbd></button>
        <div className="warehouse-status">
          <button className="bare-button" aria-label="Hide scores" aria-pressed={spoiler.hideScores} title="Hide scores"
            onClick={()=>spoiler.setHideScores(!spoiler.hideScores)}>{spoiler.hideScores ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
          <button className="bare-button" aria-label="Bookmarks" onClick={()=>openSaved(true)}><Bookmark size={16}/></button>
          <ResearchTools route={window.location.hash || researchDefaultHref("seasons") || href("seasons")}/>
          <button className="connection bare-button" title={release?.source_path} disabled={!release} onClick={()=>openStatus(true)}><i className={release ? undefined : "offline"} />{refreshing ? "Connecting…" : release?.mode === "snapshot" ? "Local snapshot" : release ? "Read-only warehouse" : "Warehouse unavailable"}</button>
          <button className="bare-button" aria-label="Refresh warehouse" disabled={refreshing} onClick={() => void refresh(true)}><RefreshCw size={14} className={refreshing ? "spin" : ""}/></button>
        </div>
      </header>
      <section className="body">
        {error && <ErrorBox text={error} onRetry={() => void refresh(true)}/>}
        <Suspense fallback={<Pending text="Opening view…"/>}>
          {!release ? refreshing ? <Pending text="Opening the local warehouse…"/> : null :
            route.view === "seasons" ? archive.data ? <Seasons generation={release.generation} archive={archive.data} parameters={route.parameters}/> : archive.error ? <ErrorBox text={archive.error}/> : <Pending/> :
            route.view === "scoreboard" || route.view === "game" && !route.id ? <Scoreboard {...props}/> :
            route.view === "game" ? hideGame ? <HiddenGame onReveal={()=>spoiler.revealGame(route.id)}/> : <GameView {...props}/> :
            route.view === "research" ? <Research/> :
            route.view === "finder" ? <Finder {...props}/> :
            route.view === "competition-finder" ? <CompetitionFinder {...props} hideScores={spoiler.hideScores}/> :
            route.view === "event-finder" ? <EventFinder {...props}/> :
            route.view === "lineups" ? <Lineups {...props}/> :
            route.view === "shooting" ? <Shooting {...props}/> :
            route.view === "postseason" ? <Postseason {...props}/> :
            route.view === "front-office" ? <FrontOffice {...props}/> :
            route.view === "history" ? <LeagueHistory slug={route.id} parameters={route.parameters} generation={release.generation}/> :
            route.view === "workbench" ? <Workbench generation={release.generation} parameters={route.parameters}/> :
            route.view === "replay" ? <Replay key={route.id} id={route.id} parameters={route.parameters} generation={release.generation}/> :
            route.view === "directory" ? <Directory generation={release.generation} onSearch={()=>openSearch(true)}/> :
            route.view === "person" ? <PlayerView key={route.id} id={route.id} generation={release.generation} parameters={route.parameters}/> :
            route.view === "team" ? <TeamView key={route.id} id={route.id} generation={release.generation} parameters={route.parameters}/> :
            ["venue","official"].includes(route.view) ? <DetailView key={route.id} id={route.id} entity={route.view} generation={release.generation} parameters={route.parameters}/> :
            route.view === "transaction" ? <TransactionView key={route.id} id={route.id} generation={release.generation}/> :
            <Notice>Select a game or season from the archive.</Notice>}
        </Suspense>
      </section>
    </main>
    {search && release && <SearchDialog generation={release.generation} onClose={() => openSearch(false)}/>}
    {status && release && <SnapshotStatus release={release} onClose={()=>openStatus(false)}/>}
    {saved && <BookmarkList items={bookmarks} hideScores={spoiler.hideScores} onSave={savePage} onRemove={location=>changeBookmarks(bookmarks.filter(item=>item.location!==location))} onClose={()=>openSaved(false)}/>}
  </div></ResearchOutputProvider>;
}

function HiddenGame({onReveal}:{onReveal:()=>void}) {
  return <>
    <div className="headline"><h1>Game</h1></div>
    <Panel title="Score and game details hidden">
      <button type="button" className="control primary" onClick={onReveal}><Eye size={16}/> Reveal this game</button>
    </Panel>
  </>;
}

type BookmarkItem = { location:string; title:string };

function readBookmarks():BookmarkItem[] {
  try {
    const stored:unknown=JSON.parse(localStorage.getItem("atlas-bookmarks") || "[]");
    return Array.isArray(stored) ? stored.filter(item=>item && typeof item.location==="string" && item.location.startsWith("#") && typeof item.title==="string") : [];
  } catch { return []; }
}

function BookmarkList({items,hideScores,onSave,onRemove,onClose}:{items:BookmarkItem[];hideScores:boolean;onSave:()=>void;onRemove:(location:string)=>void;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className="drawer" onCancel={onClose}>
    <header className="drawer-header"><h2>Bookmarks</h2><button className="control" onClick={onClose}>Close</button></header>
    <div className="modal-content"><button className="control primary" onClick={onSave}><Bookmark size={14}/> Save this view</button>
      {items.length ? <div className="saved-views">{items.map(item=>{
        const title = hideScores && item.location.startsWith("#game/") ? "Saved game" : item.title;
        return <div key={item.location}><a className="text-link" href={item.location} onClick={onClose}>{title}</a>
          <button className="bare-button" aria-label={"Remove bookmark "+title} onClick={()=>onRemove(item.location)}><X size={14}/></button></div>;
      })}</div>
        : <Notice>Saved views appear here.</Notice>}</div>
  </dialog>;
}

function SnapshotStatus({release,onClose}:{release:Release;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const status=useQuery<Row>({action:"freshness"},release.generation);
  const stats=status.data;
  return <dialog ref={dialog} className="drawer" onCancel={onClose}>
    <header className="drawer-header"><h2>Warehouse snapshot</h2><button className="control" onClick={onClose}>Close</button></header>
    <dl className="fields">
      <div><dt>Source</dt><dd>{release.source_path}</dd></div>
      <div><dt>Source file modified</dt><dd>{timestampLabel(release.source_modified)}</dd></div>
      <div><dt>Reader generation</dt><dd>{release.generation}</dd></div>
      {stats && <>
        <div><dt>Completed games through</dt><dd>{dateLabel(str(stats,"completed_through"))}</dd></div>
        <div><dt>Schedule observed at</dt><dd>{timestampLabel(str(stats,"schedule_observed_at"))}</dd></div>
        <div><dt>Latest injury report</dt><dd>{timestampLabel(str(stats,"injury_report_time"))}</dd></div>
        <div><dt>Coverage ledger through</dt><dd>{dateLabel(str(stats,"ledger_through"))}</dd></div>
        <div><dt>Finals awaiting ledger entries</dt><dd>{str(stats,"finals_without_ledger")}</dd></div>
      </>}
    </dl>
    {!status.data && <div className="modal-content">{status.error ? <ErrorBox text={status.error}/> : <Pending text="Reading source timestamps…"/>}</div>}
  </dialog>;
}

const resultGroups = [
  ["Games","games","game","game_id"],
  ["Before Tip","upcoming","replay","game_id"],
  ["Players","people","person","person_id"],
  ["Teams","teams","team","team_id"],
  ["Venues","venues","venue","arena_id"],
  ["Officials","officials","official","official_id"],
] as const;

function SearchDialog({ generation,onClose }: {generation:string;onClose:()=>void}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [needle,setNeedle] = useState("");
  const [applied,setApplied] = useState("");
  useEffect(() => { modal.current?.showModal(); },[]);
  useEffect(() => {
    const timer=window.setTimeout(() => setApplied(needle.trim()),190);
    return () => window.clearTimeout(timer);
  },[needle]);
  const result = useQuery<Record<string,Row[]>>(applied.length ? {action:"search",needle:applied} : null,generation);
  const any = resultGroups.some(([,bucket]) => result.data?.[bucket]?.length);

  return <dialog className="search-modal" ref={modal} onCancel={onClose}>
    <div className="search-field"><Search size={23}/><input autoFocus type="search" aria-label="Search the archive" placeholder="Team, player, date, or game ID" value={needle} onChange={event => setNeedle(event.target.value)}/>
      <button className="bare-button" aria-label="Close search" onClick={onClose}><X size={20}/></button></div>
    {result.error ? <ErrorBox text={result.error}/> : result.data ? any ? <div className="search-results">
      {resultGroups.map(([label,bucket,view,key]) => {
        const rows = result.data?.[bucket] ?? [];
        return rows.length > 0 && <section key={bucket}><h2>{label}</h2>{rows.map(row => {
          const title = key === "game_id" ? str(row,"away_name") + " at " + str(row,"home_name") :
            key === "official_id" ? str(row,"first_name") + " " + str(row,"last_name") : str(row,"display_name",str(row,"arena_name"));
          const description = key === "game_id" ? dateLabel(str(row,"game_date"),true) : key === "person_id" ? [str(row,"from_year"),str(row,"to_year"),str(row,key)].filter(Boolean).join(" · ") : str(row,"city",str(row,key));
          return <a key={str(row,key)} href={href(view,str(row,key))} onClick={onClose}>
            <span>{title}<small>{description}</small></span><ArrowRight size={15}/>
          </a>;
        })}</section>;
      })}
    </div> : <Notice>No archive matches for {applied}.</Notice> : applied ? <Pending text="Searching the archive…"/> :
      <p className="search-hint">Try a player, a team, or a date like 1946-11-01.</p>}
  </dialog>;
}
