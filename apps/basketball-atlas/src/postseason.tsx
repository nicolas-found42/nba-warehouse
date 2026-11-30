import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, display, href, pretty, str, type Row, useQuery } from "./api";
import { GameList } from "./seasons";
import { ErrorBox, Notice, Panel, Pending, Table } from "./ui";
import "./postseason.css";

type PageProps = { id: string; generation: string; parameters: URLSearchParams };
type Kind = "player" | "team";
type Pick = { kind: Kind; id: string; from: string; through: string; label?: string };
type Series = {
  key: string;
  round: string;
  order: number;
  round_evidence: string;
  team_a_id: string;
  team_b_id: string;
  team_a_name: string;
  team_b_name: string;
  wins_a: number;
  wins_b: number;
  winner_team_id: string | null;
  missing_results: number;
  sequence_gaps: boolean;
  advances_to: string | null;
  games: Row[];
};
type Bracket = { league: string; season_year: string; series: Series[]; special: Row[] };
type TeamYear = Row & { series: Series[] };
type PlayerYear = {
  league: string;
  season_year: string;
  entries: Array<{ team_id: string; series: Series; games: Row[] }>;
  special: Row[];
};
type Champion = { league: string; season_year: string; championship_verified: boolean; final_series: Series | null };
type LookupRow = { entity_id: string; display_name: string; subtitle: string };
type VersusData = { entities: LookupRow[]; rows: Row[]; meetings: Row[]; meeting_count: number };

const titles = {
  bracket: "Postseason brackets",
  champions: "League champions",
  franchise: "Franchise postseason history",
  player: "Player postseason history",
  versus: "Versus comparison",
};
type View = keyof typeof titles;

function path(view: View, parameters?: Record<string, string>) {
  return href("postseason", view, parameters);
}

function usePostseason<T>(mode: string, query: Row | null, generation: string) {
  return useQuery<T>(query ? { action: "feature", area: "postseason", query: { mode, ...query } } : null, generation);
}

export function Postseason({ id, generation, parameters }: PageProps) {
  const view = Object.hasOwn(titles, id) ? id as View : "bracket";
  const catalog = usePostseason<Row[]>("catalog", {}, generation);
  const years = catalog.data ?? [];
  return <>
    <div className="headline"><h1>{titles[view]}</h1>
      {view === "versus" && <a className="control button-link" href={href("competition-finder", undefined, { league: "WNBA", mode: "player_versus" })}>WNBA versus</a>}
    </div>
    <nav className="tabs" aria-label="Historical analysis">
      {(Object.keys(titles) as View[]).map(mode =>
        <a key={mode} className={view === mode ? "selected" : undefined} aria-current={view === mode ? "page" : undefined}
          href={mode === view ? path(mode, Object.fromEntries(parameters)) : path(mode)}>{titles[mode]}</a>)}
    </nav>
    {catalog.error ? <ErrorBox text={catalog.error}/> : null}
    {view === "bracket" && <BracketView years={years} loaded={!!catalog.data} generation={generation} parameters={parameters}/>}
    {view === "champions" && <ChampionsView generation={generation} parameters={parameters}/>}
    {view === "franchise" && <FranchiseView generation={generation} parameters={parameters}/>}
    {view === "player" && <PlayerPostseason generation={generation} parameters={parameters}/>}
    {view === "versus" && <VersusView years={years} generation={generation} parameters={parameters} key={parameters.toString()}/>}
  </>;
}

function scope(parameters: URLSearchParams) {
  return { league: parameters.get("league") ?? "", year: parameters.get("year") ?? "" };
}

function LeagueChoice({ value, change }: { value: string; change: (league: string) => void }) {
  return <label>League<select className="control" value={value} onChange={event => change(event.target.value)}>
    <option value="">All leagues</option><option>NBA</option><option>BAA</option><option>ABA</option>
  </select></label>;
}

function BracketView({ years, loaded, generation, parameters }: Omit<PageProps, "id"> & { years: Row[]; loaded: boolean }) {
  const { league, year: selected } = scope(parameters);
  const seasonOptions = [...new Set(years.filter(row => Number(row.playoff_games) > 0 && (!league || row.league === league)).map(row => str(row, "season_year")))];
  const year = selected || seasonOptions[0];
  const match = parameters.get("match");
  const result = usePostseason<Bracket[]>("bracket", year ? { league, year } : null, generation);
  useEffect(() => {
    if (match && result.data) {
      document.getElementById("series-" + match)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [match, result.data]);
  return <>
    <div className="filters">
      <LeagueChoice value={league} change={value => { window.location.hash = path("bracket", { league: value }); }}/>
      <label>Season<select className="control" value={year ?? ""} disabled={!seasonOptions.length}
        onChange={event => { window.location.hash = path("bracket", { league, year: event.target.value }); }}>
        {year && !seasonOptions.includes(year) ? <option>{year}</option> : null}
        {seasonOptions.map(value => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    {result.error ? <ErrorBox text={result.error}/> : !result.data ? loaded && !year ? <Notice>No postseason fixtures are available.</Notice> : <Pending/> :
      result.data.length ? result.data.map(bracket => <BracketSeason key={bracket.league + bracket.season_year} bracket={bracket} match={match}/>) :
        <Notice>No postseason games have been published for this selection.</Notice>}
  </>;
}

function BracketSeason({ bracket, match }: { bracket: Bracket; match: string | null }) {
  const { league, season_year: year, series, special } = bracket;
  const columns = [1, 2, 3, 4, 5].map(order => ({ order, entries: series.filter(item => item.order === order) })).filter(column => column.entries.length);
  const pools = series.filter(item => item.order === 0);
  return <>
    <Panel title={year + " " + league + " bracket"}>
      {columns.length ? <div className="postseason-bracket" aria-label={league + " bracket rounds"}>
        {columns.map(({ order, entries }) => {
          const labels = [...new Set(entries.map(item => item.round))];
          const heading = labels.length === 1 ? labels[0] :
            order === 5 ? "Round unconfirmed" : ["", "First round", "Second round", "Semifinals", "Finals"][order];
          return <section className="postseason-round" key={order} aria-label={heading}>
            <h3>{heading}</h3>
            {entries.map(item => <SeriesCard key={item.key} series={item} league={league} year={year} focus={match === item.key}/>)}
          </section>;
        })}
      </div> : <Notice>No series have been identified.</Notice>}
    </Panel>
    {pools.length > 0 && <Panel title="Round-robin pools">
      {[...new Set(pools.map(item => item.round))].map(round => <Pool key={round} round={round} series={pools.filter(item => item.round === round)}/>)}
    </Panel>}
    {special.some(game => game.season_type === "PlayIn" || game.season_type === "Tiebreaker") && <Panel title="Play-in and seeding tiebreakers">
      <GameList games={special.filter(game => game.season_type === "PlayIn" || game.season_type === "Tiebreaker")} compact/>
    </Panel>}
    {special.some(game => game.season_type !== "PlayIn" && game.season_type !== "Tiebreaker") && <Panel title="Other fixtures in the postseason archive">
      <p className="panel-caption">The fixture’s postseason stage or team assignment is unconfirmed.</p>
      <GameList games={special.filter(game => game.season_type !== "PlayIn" && game.season_type !== "Tiebreaker")} compact/>
    </Panel>}
  </>;
}

function Pool({ round, series }: { round: string; series: Series[] }) {
  const records = new Map<string, Row>();
  for (const item of series) {
    for (const [id, name, wins, losses] of [
      [item.team_a_id, item.team_a_name, item.wins_a, item.wins_b],
      [item.team_b_id, item.team_b_name, item.wins_b, item.wins_a],
    ] as const) {
      const existing = records.get(id);
      records.set(id, { team_id: id, team_name: name, wins: Number(existing?.wins ?? 0) + wins, losses: Number(existing?.losses ?? 0) + losses });
    }
  }
  return <details className="postseason-pool" open>
    <summary>{round}</summary>
    <Table label={round + " standings"} rows={[...records.values()].sort((a, b) => Number(b.wins) - Number(a.wins))}
      columns={[{ field: "team_name", label: "Team", cell: row => <a className="text-link" href={path("franchise", { team: str(row, "team_id") })}>{str(row, "team_name")}</a> }, "wins", "losses"]}/>
    <GameList games={series.flatMap(item => item.games).sort((a,b) => str(a, "game_date").localeCompare(str(b, "game_date")))} compact/>
  </details>;
}

function bracketLink(league: string, year: string, match?: string) {
  return path("bracket", { league, year, ...(match ? { match } : {}) });
}

function SeriesCard({ series, league, year, focus }: { series: Series; league: string; year: string; focus: boolean }) {
  return <details className="postseason-series" id={"series-" + series.key} open={focus || undefined}>
    <summary>
      <span className="postseason-series-teams">
        <span className={series.winner_team_id === series.team_a_id ? "series-winner" : undefined}>{series.team_a_name}<strong>{series.wins_a}</strong></span>
        <span className={series.winner_team_id === series.team_b_id ? "series-winner" : undefined}>{series.team_b_name}<strong>{series.wins_b}</strong></span>
      </span>
    </summary>
    <div className="postseason-series-body">
      <p className="panel-caption">{series.round} · {series.round_evidence}</p>
      {series.missing_results > 0 ? <p className="panel-caption">{series.missing_results} game results unavailable.</p> : null}
      {series.sequence_gaps ? <p className="panel-caption">Recorded series game numbers have gaps.</p> : null}
      <GameList games={series.games} compact/>
      <div className="inline-actions">
        <a className="text-link" href={path("franchise", { team: series.team_a_id })}>{series.team_a_name} history</a>
        <a className="text-link" href={path("franchise", { team: series.team_b_id })}>{series.team_b_name} history</a>
        {series.advances_to && <a className="text-link" href={bracketLink(league, year, series.advances_to)}>Next round</a>}
      </div>
    </div>
  </details>;
}

function ChampionsView({ generation, parameters }: Omit<PageProps, "id">) {
  const { league } = scope(parameters);
  const result = usePostseason<Champion[]>("champions", { league }, generation);
  const rows: Row[] = (result.data ?? []).slice().sort((a, b) => b.season_year.localeCompare(a.season_year) || a.league.localeCompare(b.league)).map(item => {
    const series = item.final_series;
    const aWon = series?.winner_team_id === series?.team_a_id;
    return {
      ...item,
      team_id: item.championship_verified && series ? aWon ? series.team_a_id : series.team_b_id : null,
      champion: item.championship_verified && series ? aWon ? series.team_a_name : series.team_b_name : "Unconfirmed",
      opponent: series && item.championship_verified ? aWon ? series.team_b_name : series.team_a_name : null,
      series_score: series ? (aWon ? series.wins_a : series.wins_b) + "–" + (aWon ? series.wins_b : series.wins_a) : null,
    };
  });
  return <>
    <div className="filters"><LeagueChoice value={league} change={value => { window.location.hash = path("champions", { league: value }); }}/></div>
    <Panel title="Championship series">
      {result.error ? <ErrorBox text={result.error}/> : !result.data ? <Pending/> :
        <Table label="Championship series" rows={rows} columns={[
          { field: "season_year", label: "Season", cell: row => <a className="text-link" href={bracketLink(str(row, "league"), str(row, "season_year"), (row.final_series as Series | null)?.key)}>{str(row, "season_year")}</a> },
          "league",
          { field: "champion", label: "Champion", cell: row => row.team_id ? <a className="text-link" href={path("franchise", { team: str(row, "team_id") })}>{str(row, "champion")}</a> : str(row, "champion") },
          "opponent", { field: "series_score", label: "Recorded finals score" },
        ]}/>}
    </Panel>
  </>;
}

function EntitySearch({ kind, generation, select, label }: { kind: Kind; generation: string; select: (entry: LookupRow) => void; label: string }) {
  const [value, setValue] = useState("");
  const [needle, setNeedle] = useState("");
  const result = usePostseason<LookupRow[]>("lookup", needle ? { kind, needle } : null, generation);
  return <div className="postseason-lookup">
    <div className="filters">
      <label>{label}<input type="search" className="control" value={value} onChange={event => setValue(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); setNeedle(value.trim()); } }}/></label>
      <button type="button" className="control" disabled={!value.trim()} onClick={() => setNeedle(value.trim())}>Search</button>
    </div>
    {result.error ? <ErrorBox text={result.error}/> : needle && !result.data ? <Pending/> : result.data ?
      result.data.length ? <ul className="postseason-results" aria-label="Matching names">
        {result.data.map(row => <li key={row.entity_id}><button type="button" className="control" onClick={() => { select(row); setValue(""); setNeedle(""); }}>
          {row.display_name}{row.subtitle ? " · " + row.subtitle : ""}
        </button></li>)}
      </ul> : <Notice>No matching names.</Notice> : null}
  </div>;
}

function FranchiseView({ generation, parameters }: Omit<PageProps, "id">) {
  const team = parameters.get("team") ?? "";
  const { league, year } = scope(parameters);
  const result = usePostseason<{ identity: LookupRow; years: TeamYear[] }>("franchise", team ? { team, league, year } : null, generation);
  return <>
    <EntitySearch kind="team" generation={generation} label="Find a franchise" select={row => { window.location.hash = path("franchise", { team: row.entity_id }); }}/>
    {!team ? <Notice>Choose a franchise to see its seasons and postseason results.</Notice> : result.error ? <ErrorBox text={result.error}/> :
      !result.data ? <Pending/> : <Panel title={result.data.identity.display_name}
        action={<a className="record-link" href={href("team", team)}>Franchise profile</a>}>
        <Table label="Franchise seasons" rows={result.data.years} columns={[
          { field: "season_year", label: "Season", cell: row => <a className="text-link" href={href("seasons", undefined, { league: str(row, "league"), year: str(row, "season_year") })}>{str(row, "season_year")}</a> },
          "league", { field: "historical_name", label: "Name at the time" },
          "wins", "losses", "coaches", { field: "finish", label: "Postseason finish" },
          { field: "series", label: "Series", cell: row => <div className="postseason-series-links">{(row as TeamYear).series.map(series =>
            <a key={series.key} className="text-link" href={bracketLink(str(row, "league"), str(row, "season_year"), series.key)}>{seriesSummary(series, team)}</a>)}</div> },
        ]}/>
      </Panel>}
  </>;
}

function seriesSummary(series: Series, team: string) {
  const sideA = series.team_a_id === team;
  return (sideA ? series.team_b_name : series.team_a_name) + " " + (sideA ? series.wins_a : series.wins_b) + "–" + (sideA ? series.wins_b : series.wins_a);
}

function PlayerPostseason({ generation, parameters }: Omit<PageProps, "id">) {
  const person = parameters.get("person") ?? "";
  const { league, year } = scope(parameters);
  const result = usePostseason<{ identity: LookupRow; years: PlayerYear[] }>("player", person ? { person, league, year } : null, generation);
  return <>
    <EntitySearch kind="player" generation={generation} label="Find a player" select={row => { window.location.hash = path("player", { person: row.entity_id }); }}/>
    {!person ? <Notice>Choose a player to see postseason series and game participation.</Notice> : result.error ? <ErrorBox text={result.error}/> :
      !result.data ? <Pending/> : <>
        <div className="headline"><h2>{result.data.identity.display_name}</h2><a className="record-link" href={href("person", person)}>Player profile</a></div>
        {!result.data.years.length && <Notice>No postseason participation is recorded for this selection.</Notice>}
        {result.data.years.map(season => <Panel key={season.league + season.season_year} title={season.season_year + " " + season.league}
          action={<a className="record-link" href={bracketLink(season.league, season.season_year)}>Season bracket</a>}>
          {season.entries.map(({ team_id, series, games }) => <details className="postseason-player-series" key={series.key + team_id}>
            <summary><span>{series.round} · {team_id === series.team_a_id ? series.team_a_name : series.team_b_name}</span>
              <strong>{seriesSummary(series, team_id)}</strong></summary>
            <ParticipationTable rows={games}/>
          </details>)}
          {season.special.length > 0 && <details className="postseason-player-series">
            <summary>Play-in and qualifying games</summary><ParticipationTable rows={season.special}/>
          </details>}
        </Panel>)}
      </>}
  </>;
}

function ParticipationTable({ rows }: { rows: Row[] }) {
  return <Table label="Series appearances" rows={rows} columns={[
    { field: "game_date", label: "Game", cell: row => <a className="text-link" href={href("game", str(row, "game_id"))}>{dateLabel(str(row, "game_date"), true)}</a> },
    { field: "winner_team_id", label: "Team result", cell: row => !row.winner_team_id ? "Result unavailable" : row.team_id === row.winner_team_id ? "Win" : "Loss" },
    { field: "participation_status", label: "Participation", cell: row => row.participation_status === "played" ? "Played" :
      row.participation_status === "dnp" ? "Recorded DNP" : row.participation_status ? pretty(str(row, "participation_status")) : "No box entry" },
    { field: "pts", label: "PTS" }, { field: "reb", label: "REB" }, { field: "ast", label: "AST" },
  ]}/>;
}

function readPicks(parameters: URLSearchParams): Pick[] {
  try {
    const parsed: unknown = JSON.parse(parameters.get("participants") ?? "null");
    if (Array.isArray(parsed) && parsed.length >= 2 && parsed.length <= 6 &&
      parsed.every(pick => typeof pick === "object" && pick !== null && (pick.kind === "player" || pick.kind === "team") &&
        typeof pick.id === "string" && typeof pick.from === "string" && typeof pick.through === "string")) {
      return parsed;
    }
  } catch {
    // Invalid bookmarked input falls back to the comparison form.
  }
  const kind = parameters.get("kind") === "team" ? "team" : "player";
  const seed = parameters.get(kind === "team" ? "team" : "person") ?? "";
  return [{ kind, id: seed, from: "", through: "" }, { kind, id: "", from: "", through: "" }];
}

const metrics = [
  ["games", "Recorded games"], ["wins", "Wins"], ["losses", "Losses"],
  ["points", "Points", "points_games"], ["ppg", "Points per game", "points_games"],
  ["rebounds", "Rebounds", "rebound_games"], ["rpg", "Rebounds per game", "rebound_games"],
  ["assists", "Assists", "assist_games"], ["apg", "Assists per game", "assist_games"],
  ["spg", "Steals per game", "steal_games"], ["bpg", "Blocks per game", "block_games"],
  ["fg_rate", "FG%", "fg_games"], ["three_point_rate", "3PT%", "three_point_games"], ["ft_rate", "FT%", "ft_games"],
];

function VersusView({ years, generation, parameters }: Omit<PageProps, "id"> & { years: Row[] }) {
  const [picks, setPicks] = useState(() => readPicks(parameters));
  const [stage, setStage] = useState(parameters.get("stage") ?? "Regular");
  const [league, setLeague] = useState(parameters.get("league") ?? "");
  const [meetings, setMeetings] = useState(parameters.get("meetings") === "yes");
  const applied = readPicks(parameters);
  const offset = Math.max(0, Number(parameters.get("offset")) || 0);
  const appliedMeetings = parameters.get("meetings") === "yes";
  const result = usePostseason<VersusData>("versus", applied.every(p => p.id) ? {
    league: parameters.get("league") ?? "",
    stage: parameters.get("stage") ?? "Regular",
    meetings: appliedMeetings,
    participants: applied,
    offset,
  } : null, generation);
  const seasonOptions = [...new Set(years.filter(row => !league || row.league === league).map(row => str(row, "season_year")))];
  const update = (index: number, delta: Partial<Pick>) => setPicks(picks.map((pick, i) => i === index ? { ...pick, ...delta } : pick));
  const apply = (event: FormEvent) => {
    event.preventDefault();
    window.location.hash = path("versus", { participants: JSON.stringify(picks), stage, league, meetings: meetings ? "yes" : "" });
  };
  const valid = picks.every(pick => pick.id && (!pick.from || !pick.through || pick.from <= pick.through));
  return <>
    <Panel title="Build a comparison">
      <form onSubmit={apply}>
        <div className="filters">
          <LeagueChoice value={league} change={setLeague}/>
          <label>Season stage<select className="control" value={stage} onChange={event => setStage(event.target.value)}>
            <option value="Regular">Regular season</option><option value="Playoffs">Playoffs</option><option value="">Regular season and playoffs</option>
          </select></label>
          <label className="postseason-toggle"><input type="checkbox" checked={meetings} disabled={picks.length !== 2}
            onChange={event => setMeetings(event.target.checked)}/> Only head-to-head games</label>
        </div>
        <div className="postseason-picks">
          {picks.map((pick, index) =>
            <fieldset key={index} className="postseason-pick">
              <legend>Participant {index + 1}</legend>
              <div className="filters">
                <label>Entity type<select className="control" value={pick.kind} onChange={event => update(index, { kind: event.target.value as Kind, id: "", label: "" })}>
                  <option value="player">Player</option><option value="team">Franchise</option>
                </select></label>
                {picks.length > 2 && <button className="control" type="button" onClick={() => setPicks(picks.filter((_, i) => i !== index))}>Remove participant {index + 1}</button>}
              </div>
              <PickEntity pick={pick} index={index} generation={generation} update={delta => update(index, delta)}/>
              <div className="filters">
                <SeasonBoundary label="First season" value={pick.from} years={seasonOptions} change={value => update(index, { from: value })}/>
                <SeasonBoundary label="Last season" value={pick.through} years={seasonOptions} change={value => update(index, { through: value })}/>
              </div>
            </fieldset>)}
        </div>
        <div className="inline-actions">
          <button className="control primary" disabled={!valid}>Compare</button>
          {picks.length < 6 && <button type="button" className="control" onClick={() => { setMeetings(false); setPicks([...picks, { kind: "player", id: "", from: "", through: "" }]); }}>Add a participant</button>}
        </div>
      </form>
    </Panel>
    {result.error ? <ErrorBox text={result.error}/> : result.data ?
      <VersusResults result={result.data} picks={applied} meetings={appliedMeetings} offset={offset} parameters={parameters}/> :
      applied.every(pick => pick.id) ? <Pending/> : null}
  </>;
}

function PickEntity({ pick, index, generation, update }: { pick: Pick; index: number; generation: string; update: (delta: Partial<Pick>) => void }) {
  const result = usePostseason<LookupRow[]>("lookup", pick.id && !pick.label ? { kind: pick.kind, needle: pick.id } : null, generation);
  const label = pick.label || result.data?.find(row => row.entity_id === pick.id)?.display_name || pick.id;
  return pick.id ? <div className="postseason-pick-name">
    <a className="text-link" href={href(pick.kind === "player" ? "person" : "team", pick.id)}>{label}</a>
    <button type="button" className="control" onClick={() => update({ id: "", label: "" })}>Change</button>
  </div> : <EntitySearch key={pick.kind} kind={pick.kind} generation={generation} label={"Find participant " + (index + 1)}
    select={row => update({ id: row.entity_id, label: row.display_name })}/>;
}

function SeasonBoundary({ label, value, years, change }: { label: string; value: string; years: string[]; change: (year: string) => void }) {
  return <label>{label}<select className="control" value={value} onChange={event => change(event.target.value)}>
    <option value="">Any season</option>
    {value && !years.includes(value) ? <option>{value}</option> : null}
    {years.map(year => <option key={year}>{year}</option>)}
  </select></label>;
}

function VersusResults({ result, picks, meetings, offset, parameters }: { result: VersusData; picks: Pick[]; meetings: boolean; offset: number; parameters: URLSearchParams }) {
  const summary = new Map(result.rows.filter(row => row.is_total).map(row => [Number(row.slot), row]));
  const rows = metrics.map(([key, label, coverage]) => {
    const row: Row = { metric: label };
    result.entities.forEach((_, slot) => {
      const observed = summary.get(slot);
      const value = observed?.[key];
      const shown = typeof value === "number" && key.endsWith("_rate") ? new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(value) : display(value);
      const count = coverage && observed ? Number(observed[coverage]) : 0;
      row[slot] = coverage && observed && count < Number(observed.games) ? shown + " · " + count + "/" + observed.games + " games" : shown;
    });
    return row;
  });
  const next = (start: number) => path("versus", { ...Object.fromEntries(parameters), offset: String(start) });
  return <>
    <Panel title={meetings ? "Head-to-head comparison" : "Selected ranges"}>
      {result.rows.length ? <Table label="Comparison metrics" rows={rows} columns={[
        { field: "metric", label: "Metric" },
        ...result.entities.map((entity, index) => {
          const pick = picks[index];
          const range = pick.from || pick.through ? pick.from === pick.through ? pick.from : (pick.from || "First season") + " to " + (pick.through || "Latest season") : "All seasons";
          return { field: String(index), label: entity.display_name + " · " + range };
        }),
      ]}/> : <Notice>{meetings ? "No opposing appearances match both selections." : "No recorded games match this selection."}</Notice>}
    </Panel>
    {meetings ? <Panel title={"Games in common · " + result.meeting_count}>
      <GameList games={result.meetings} compact/>
      <div className="pagination">
        <a aria-disabled={!offset} href={offset ? next(Math.max(0, offset - 30)) : undefined}>Previous</a>
        <span>{result.meetings.length ? (offset + 1) + "–" + (offset + result.meetings.length) : "0 games"}</span>
        <a aria-disabled={offset + 30 >= result.meeting_count} href={offset + 30 < result.meeting_count ? next(offset + 30) : undefined}>Next</a>
      </div>
    </Panel> : result.entities.map((entity, index) =>
      <Panel key={index} title={entity.display_name + " season lines"}><Table rows={result.rows.filter(row => !row.is_total && row.slot === index)}
        columns={["season_year", "league", "games", "wins", "losses", "points", "ppg", "rpg", "apg", { field: "points_games", label: "Games with points recorded" }]}/></Panel>)}
  </>;
}
