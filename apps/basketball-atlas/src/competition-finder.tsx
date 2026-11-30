import { Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { dateLabel, display, href, request, str, type Row, useQuery } from "./api";
import { collectOutputPages } from "./research-output";
import { ErrorBox, Notice, Panel, Pending, Table } from "./ui";

const leagues = { WNBA: "WNBA", NCAAM: "Men’s Division I", NCAAW: "Women’s Division I" };
const searches = {
  player_games: "Player games", team_games: "Team games",
  player_seasons: "Player seasons", team_seasons: "Team seasons",
  player_careers: "Player careers", team_careers: "Combined school seasons",
  player_counts: "Player game counts", team_counts: "Team game counts",
  player_career_counts: "Player career game counts", team_career_counts: "School game counts across seasons",
  team_player_counts: "Qualifying players by team and game",
  player_streaks: "Player streaks", team_streaks: "Team streaks",
  player_spans: "Player spans", team_spans: "Team spans",
  player_versus: "Player versus", team_versus: "Team versus",
};
const countingStats = [
  ["pts", "Points"], ["reb", "Rebounds"], ["ast", "Assists"], ["stl", "Steals"],
  ["blk", "Blocks"], ["tov", "Turnovers"], ["pf", "Fouls"], ["minutes", "Minutes"],
  ["fgm", "Field goals made"], ["fga", "Field goal attempts"], ["fg3m", "Three-pointers made"],
  ["fg3a", "Three-point attempts"], ["ftm", "Free throws made"], ["fta", "Free throw attempts"],
  ["oreb", "Offensive rebounds"], ["dreb", "Defensive rebounds"],
  ["opponent_pts", "Opponent points"], ["margin", "Scoring margin"], ["plus_minus", "Plus/minus"],
];
const percentages = [["fg_pct", "Field goal %"], ["three_pct", "Three-point %"], ["ft_pct", "Free throw %"]];
const seasonStats = [["games", "Games"], ["wins", "Wins"], ["losses", "Losses"]];
const collegeStages = ["Regular season conference", "Regular season non-conference", "Conference tournament", "NCAA Tournament", "Other postseason"];
const collegeRounds = ["Opening Round", "First Four", "Round of 64", "Round of 32", "Sweet 16", "Elite 8", "Final Four", "National Championship"];
const collegeFinishes = [
  ["made", "Made the tournament"], ["missed", "Missed the tournament"], ["round32", "Reached the Round of 32"],
  ["sweet16", "Reached the Sweet 16"], ["elite8", "Reached the Elite 8"], ["finalfour", "Reached the Final Four"],
  ["title", "Reached the title game"], ["lost_title", "Lost the title game"], ["champion", "Won the title"],
];
const source = "SportsDataverse · WNBA Stats and NCAA records · CC BY 4.0";
const maxConditions = 6;
const maxComparisons = 6;
const compactStats: Record<string, string> = { pts: "PTS", reb: "REB", ast: "AST", stl: "STL", blk: "BLK", tov: "TOV", pf: "PF",
  fgm: "FGM", fga: "FGA", fg3m: "3PM", fg3a: "3PA", ftm: "FTM", fta: "FTA", oreb: "OREB", dreb: "DREB", minutes: "MIN", plus_minus: "+/−" };
const statColumns = [...countingStats, ...percentages].map(([field, label]) => ({ field, label: compactStats[field] ?? label }));

type League = keyof typeof leagues;
type Mode = keyof typeof searches;
function reportGroups(mode: Mode) {
  switch (mode) {
    case "player_seasons": return [
      ["player", "Qualifying seasons per player"],
      ["season", "Qualifying players per season"],
      ["team_season", "Qualifying players per team-season"],
    ];
    case "player_careers": return [["team", "Qualifying career players per team"]];
    case "player_counts": return [
      ["team_season", "Games with a qualifying player per team-season"],
      ["team_season_appearances", "Qualifying player games per team-season"],
      ["season", "Qualifying player games per league-season"],
    ];
    case "team_counts": return [["season", "Qualifying team games per league-season"]];
    default: return [];
  }
}

type Condition = { stat: string; min: string; max: string };
type Coverage = { installed: boolean; revision: string; seasons: { league: League; season: number; first_game: string; last_game: string; games: number; ap_games: number }[] };
type Results = {
  installed: boolean; revision: string; rows: Row[]; matching: number; offset: number; limit: number; more: boolean;
  coverage: { games: number; games_with_boxes: number; games_with_detail: number; unidentified_boxes: number; espn_games: number; ap_games: number;
    career_linkage?: { candidate_boxes: number; linked_boxes: number } };
};
type Box = { installed: boolean; revision: string; game: Row; rows: Row[]; sources: { kind: string; url: string }[] };

const route = (query: Record<string, string>) => href("competition-finder", undefined, query);
const known = <T extends object>(dict: T, key: string): key is keyof T & string => Object.hasOwn(dict, key);
const parameterNumber = (value: string | undefined) => value ? Number(value) : undefined;
const readConditions = (values: Record<string, string>) => Array.from({ length: maxConditions }, (_, index) => ({
  stat: values["stat" + index] ?? "", min: values["min" + index] ?? "", max: values["max" + index] ?? "",
})).filter(condition => condition.stat);
const formatSeason = (league: League, year: number) => league === "WNBA" ? String(year) : (year - 1) + "–" + String(year).slice(-2);
const wnbaReport = (mode: Mode) => /_(streaks|spans|versus)$/.test(mode);
const apLabel = (value: unknown) => value === 0 ? "Unranked" : value == null ? "Unavailable" : "No. " + String(value);

function tournamentFinish(row: Row, prefix: string) {
  if (row[prefix + "tournament_champion"] === true) return "Champion";
  if (row[prefix + "lost_title_game"] === true) return "Title game runner-up";
  const round = Number(row[prefix + "tournament_finish_round"]);
  if (round) return ["", "Opening round", "Round of 64", "Round of 32", "Sweet 16", "Elite 8", "Final Four", "Title game"][round] ?? "Made the tournament";
  return row[prefix + "made_tournament"] === true ? "Made the tournament" : row[prefix + "made_tournament"] === false ? "Missed the tournament" : "—";
}

function ApRankFields({ prefix, title, values }: { prefix: string; title: string; values: Record<string, string> }) {
  const [rank, setRank] = useState(values[prefix] || (values[prefix + "_min"] || values[prefix + "_max"] ? "ranked" : ""));
  return <>
    <label>{title} AP rank<select className="control" name={prefix} aria-label={title + " AP rank"} value={rank} onChange={event => setRank(event.target.value)}>
      <option value="">Any rank</option><option value="ranked">Ranked</option><option value="unranked">Unranked</option>
    </select></label>
    {rank === "ranked" && <>
      <label>{title} AP rank from<input className="control" name={prefix + "_min"} type="number" min="1" max="25" defaultValue={values[prefix + "_min"]}/></label>
      <label>{title} AP rank through<input className="control" name={prefix + "_max"} type="number" min="1" max="25" defaultValue={values[prefix + "_max"]}/></label>
    </>}
  </>;
}

export function CompetitionFinder({ generation, parameters, hideScores }: { generation: string; parameters: URLSearchParams; hideScores: boolean }) {
  return <CompetitionSearch key={parameters.toString()} generation={generation} values={Object.fromEntries(parameters)} hideScores={hideScores}/>;
}

function CompetitionSearch({ generation, values, hideScores }: { generation: string; values: Record<string, string>; hideScores: boolean }) {
  const league: League = known(leagues, values.league) ? values.league : "WNBA";
  const mode: Mode = known(searches, values.mode) ? values.mode : "player_games";
  const [draftLeague, setDraftLeague] = useState(league);
  const [draftMode, setDraftMode] = useState(mode);
  const grouping = reportGroups(mode).find(([key]) => values.group_by === key)?.[0] ?? "";
  const [draftGrouping, setDraftGrouping] = useState(grouping);
  const [draftOrganization, setDraftOrganization] = useState<string | undefined>(values.organization_id);
  const [conditions, setConditions] = useState<Condition[]>(() => readConditions(values));
  const [comparisonSlots, setComparisonSlots] = useState(() => Math.max(2, ...Array.from({ length: maxComparisons }, (_, index) =>
    values["compare" + index] ? index + 1 : 0)));
  const coverage = useQuery<Coverage>({ action: "feature", area: "competition_finder", query: { mode: "coverage" } }, generation);
  const installed = coverage.data?.installed;
  const versus = mode.endsWith("versus");
  const career = mode.endsWith("careers") || mode.endsWith("career_counts");
  const draftCareers = draftMode.endsWith("careers") || draftMode.endsWith("career_counts");
  const sequence = mode.endsWith("streaks") || mode.endsWith("spans");
  const seasons = mode.endsWith("seasons") || mode.endsWith("careers") || versus && values.show_games !== "on";
  const draftSeasons = draftMode.endsWith("seasons") || draftMode.endsWith("careers");
  const draftVersus = draftMode.endsWith("versus");
  const draftSequence = draftMode.endsWith("streaks") || draftMode.endsWith("spans");
  const draftStreak = draftMode.endsWith("streaks");
  const counts = mode.endsWith("counts");
  const draftCounts = draftMode.endsWith("counts");
  const teamPlayerCounts = mode === "team_player_counts";
  const seasonSummary = seasons || counts && !teamPlayerCounts || sequence;
  const draftPlayer = draftMode.startsWith("player") || draftMode === "team_player_counts";
  const availableStats = [...countingStats, ...percentages].filter(([id]) => draftLeague === "WNBA" || id !== "plus_minus");
  const supportedStats = [...availableStats, ...(draftSeasons || draftSequence || draftVersus ? seasonStats : [])];
  const query = {
    league, mode, name: values.name, team: values.team, opponent: values.opponent, entity_id: values.entity_id, career_id: values.career_id,
    group_by: grouping, organization_id: values.organization_id,
    season_from: parameterNumber(values.season_from), season_to: parameterNumber(values.season_to),
    date_from: values.date_from, date_to: values.date_to, stage: values.stage, side: values.side, result: values.result,
    venue: values.venue, overtime: values.overtime, conference: values.conference, opponent_conference: values.opponent_conference,
    round: values.round, region: values.region, seed_min: parameterNumber(values.seed_min), seed_max: parameterNumber(values.seed_max),
    opponent_seed_min: parameterNumber(values.opponent_seed_min), opponent_seed_max: parameterNumber(values.opponent_seed_max),
    ap: values.ap, ap_min: parameterNumber(values.ap_min), ap_max: parameterNumber(values.ap_max),
    opponent_ap: values.opponent_ap, opponent_ap_min: parameterNumber(values.opponent_ap_min), opponent_ap_max: parameterNumber(values.opponent_ap_max),
    tournament_finish: values.tournament_finish, opponent_tournament_finish: values.opponent_tournament_finish,
    compare: Array.from({ length: maxComparisons }, (_, index) => values["compare" + index]).filter(Boolean),
    head_to_head: values.head_to_head === "on", separate_seasons: values.separate_seasons === "on", show_games: values.show_games === "on",
    length: parameterNumber(values.length), cross_season: values.cross_season === "on", anchor: values.anchor,
    basis: values.basis, division_one_opponents: values.division_one_opponents === "on",
    minimum_games: parameterNumber(values.minimum_games),
    sort: versus && values.show_games === "on" && seasonStats.some(([id]) => id === values.sort) ? "game_date" : values.sort,
    offset: parameterNumber(values.offset) ?? 0,
    thresholds: readConditions(values).map(({ stat, min, max }) => ({ stat, min: parameterNumber(min), max: parameterNumber(max) })),
  };
  const result = useQuery<Results>(installed && values.run && !values.game_id ? { action: "feature", area: "competition_finder", query } : null, generation);
  const data = result.data;
  const archive = coverage.data?.seasons.filter(row => row.league === draftLeague) ?? [];
  const first = archive.at(0);
  const last = archive.at(-1);
  const pollSeasons = archive.filter(row => row.ap_games > 0);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filters: Record<string, string> = {};
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) filters[key] = value.trim();
    }
    conditions.forEach(({ stat, min, max }, index) => {
      filters["stat" + index] = stat;
      if (min) filters["min" + index] = min;
      if (max) filters["max" + index] = max;
    });
    window.location.hash = route({ ...filters, run: "1" });
  }

  function setMode(next: Mode) {
    setDraftMode(next);
    setDraftGrouping("");
    if (next.endsWith("games") || next.endsWith("counts")) {
      setConditions(current => current.filter(condition => !seasonStats.some(([id]) => id === condition.stat)));
    }
  }
  const changeCondition = (index: number, patch: Partial<Condition>) =>
    setConditions(current => current.map((condition, at) => at === index ? { ...condition, ...patch } : condition));
  const cleanValues = Object.fromEntries(Object.entries(values).filter(([key]) => (counts || mode.endsWith("streaks") || !/^(?:stat|min|max)\d+$/.test(key)) &&
    !["offset", "sort", "basis", "minimum_games", "game_id", "entity_id", "career_id", "name", "length", "anchor", "cross_season", "group_by"].includes(key)));
  function qualifierDetails(row: Row) {
    const filters = { ...values, group_by: "", offset: "", run: "1", league,
      season_from: str(row, "season", str(row, "first_season")),
      season_to: str(row, "season", str(row, "last_season")) };
    if (grouping === "player") {
      return route({ ...filters, career_id: str(row, "entity_id"), entity_id: "", name: str(row, "display_name") });
    }
    const scope = grouping === "season" ? filters : {
      ...filters, organization_id: str(row, "entity_id"), organization_name: str(row, "display_name"),
    };
    if (!counts) return route(scope);
    return route({ ...scope, minimum_games: "",
      mode: mode === "team_counts" ? "team_games" : grouping === "team_season" ? "team_player_counts" : "player_games" });
  }
  function seasonGames(row: Row) {
    const filters = { ...cleanValues, run: "1", league,
      season_from: str(row, "season", str(row, "first_season")), season_to: str(row, "season", str(row, "last_season")) };
    if (versus && query.head_to_head) return route({ ...filters, show_games: "on" });
    return route({ ...filters, mode: mode.startsWith("player") ? "player_games" : "team_games",
      ...(sequence ? { date_from: str(row, "first_date"), date_to: str(row, "last_date") } : {}),
      [career || query.career_id ? "career_id" : "entity_id"]: str(row, "entity_id"), name: str(row, "display_name") });
  }
  const allRows = () => {
    if (!data || data.matching > 10_000) throw new Error("Narrow the results to export all rows.");
    return collectOutputPages(offset => request<Results>({
      action: "feature", area: "competition_finder", generation, query: { ...query, offset, revision: data.revision },
    }));
  };

  if (values.game_id) {
    const back = { ...values };
    delete back.game_id;
    return <CompetitionBox generation={generation} league={league} gameId={values.game_id} back={route(back)} hideScores={hideScores}/>;
  }
  const groupLabel = reportGroups(mode).find(([key]) => key === grouping)?.[1];
  const label = leagues[league] + " " + (groupLabel ?? searches[mode]).toLowerCase();
  const qualifyingLabel = !counts ? grouping === "player" ? "Qualifying seasons" : "Qualifying players" :
    grouping === "team_season" ? "Qualifying games" : mode === "team_counts" ? "Qualifying team games" : "Qualifying player games";
  const seasonCell = (row: Row) => row.season ? formatSeason(league, Number(row.season)) :
    row.first_season === row.last_season ? formatSeason(league, Number(row.first_season)) :
      formatSeason(league, Number(row.first_season)) + " to " + formatSeason(league, Number(row.last_season));

  return <>
    <div className="headline"><h1>WNBA &amp; college finders</h1></div>
    {coverage.error ? <ErrorBox text={coverage.error}/> : !coverage.data ? <Pending text="Opening competition archives…"/> :
      !installed ? <Panel title="Competition data"><Notice>
        Import the local competition archive to enable these finders. The Basketball Atlas README includes the import command.
      </Notice></Panel> : <>
        <Panel title="Game &amp; season filters">
          <form onSubmit={apply}>
            <div className="filters">
              <label>Competition<select className="control" name="league" value={draftLeague} onChange={event => {
                const next = event.target.value as League;
                setDraftLeague(next);
                setDraftOrganization(undefined);
                if (next !== "WNBA") {
                  if (wnbaReport(draftMode)) setMode("player_games");
                  setConditions(current => current.filter(condition => condition.stat !== "plus_minus"));
                }
              }}>
                {Object.entries(leagues).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
              </select></label>
              <label>Report<select className="control" name="mode" value={draftMode} onChange={event => setMode(event.target.value as Mode)}>
                {Object.entries(searches).filter(([key]) => draftLeague === "WNBA" || !wnbaReport(key as Mode))
                  .map(([key, title]) => <option value={key} key={key}>{title}</option>)}
              </select></label>
              {reportGroups(draftMode).length > 0 && <label>Group results<select className="control" name="group_by" value={draftGrouping}
                onChange={event => setDraftGrouping(event.target.value)}>
                <option value="">Individual {draftCounts ? "counts" : draftCareers ? "careers" : "seasons"}</option>
                {reportGroups(draftMode).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
              </select></label>}
              {draftOrganization && <>
                <input type="hidden" name="organization_id" value={draftOrganization}/>
                <input type="hidden" name="organization_name" value={values.organization_name}/>
              </>}
              {draftPlayer && !draftVersus && <label>Player<input className="control" name="name" defaultValue={values.name} placeholder="Any player"/></label>}
              {!draftVersus && <label>Team<input className="control" name="team" defaultValue={values.team}
                placeholder={draftOrganization ? values.organization_name : "Any team"} onChange={() => setDraftOrganization(undefined)}/></label>}
              <label>Opponent<input className="control" name="opponent" defaultValue={values.opponent} placeholder="Any opponent"/></label>
              {draftOrganization && <button className="control" type="button" onClick={() => setDraftOrganization(undefined)}>
                Clear team scope{values.organization_name ? " for " + values.organization_name : ""}
              </button>}
            </div>
            {draftVersus && <>
              <div className="filters">
                {Array.from({ length: comparisonSlots }, (_, index) => <label key={index}>{draftPlayer ? "Full player name" : "Full team name"} {index + 1}
                  <input className="control" name={"compare" + index} required={index < 2} defaultValue={values["compare" + index]}/>
                </label>)}
                <button className="control" type="button" disabled={comparisonSlots === maxComparisons}
                  onClick={() => setComparisonSlots(slots => slots + 1)}>Add {draftPlayer ? "player" : "team"}</button>
              </div>
              <div className="filters">
                <label><span><input type="checkbox" name="head_to_head" defaultChecked={query.head_to_head}/> Head-to-head games only (two subjects)</span></label>
                <label><span><input type="checkbox" name="separate_seasons" defaultChecked={query.separate_seasons}/> Separate seasons</span></label>
                <label><span><input type="checkbox" name="show_games" defaultChecked={query.show_games}/> Show game logs</span></label>
              </div>
            </>}
            <div className="filters">
              <label>From season<input className="control" name="season_from" type="number" min={first?.season ?? 1939} max="2200" defaultValue={values.season_from} placeholder={first ? String(first.season) : undefined}/></label>
              <label>Through season<input className="control" name="season_to" type="number" min={first?.season ?? 1939} max="2200" defaultValue={values.season_to} placeholder={last ? String(last.season) : undefined}/></label>
              <label>From date<input className="control" name="date_from" type="date" defaultValue={values.date_from}/></label>
              <label>Through date<input className="control" name="date_to" type="date" defaultValue={values.date_to}/></label>
              <label>Designated side<select className="control" name="side" defaultValue={values.side ?? ""}>
                <option value="">Either side</option><option value="home">Home</option><option value="away">Away</option>
              </select></label>
              <label>Team result<select className="control" name="result" defaultValue={values.result ?? ""}>
                <option value="">All results</option><option value="win">Win</option><option value="loss">Loss</option>
              </select></label>
              <label>Stage<select key={draftLeague} className="control" name="stage" defaultValue={values.stage ?? ""}>
                <option value="">All stages</option>
                {(draftLeague === "WNBA" ? ["Regular season", "Playoffs"] : collegeStages).map(stage => <option key={stage}>{stage}</option>)}
              </select></label>
            </div>
            {draftLeague !== "WNBA" && <details className="finder-conditions" open={Boolean(values.round || values.region || values.seed_min || values.seed_max ||
              values.opponent_seed_min || values.opponent_seed_max || values.conference || values.opponent_conference || values.venue || values.overtime || values.division_one_opponents ||
              values.ap || values.ap_min || values.ap_max || values.opponent_ap || values.opponent_ap_min || values.opponent_ap_max ||
              values.tournament_finish || values.opponent_tournament_finish)}>
              <summary>College game context</summary>
              <div className="filters">
                <label>Team conference<input className="control" name="conference" defaultValue={values.conference}/></label>
                <label>Opponent conference<input className="control" name="opponent_conference" defaultValue={values.opponent_conference}/></label>
                <label>Venue<select className="control" name="venue" defaultValue={values.venue ?? ""}>
                  <option value="">Any venue</option><option value="neutral">Neutral site</option><option value="nonneutral">Non-neutral site</option>
                </select></label>
                <label>Game length<select className="control" name="overtime" defaultValue={values.overtime ?? ""}>
                  <option value="">Any length</option><option value="regulation">Regulation</option><option value="overtime">Overtime</option>
                </select></label>
                <label><span><input type="checkbox" name="division_one_opponents" defaultChecked={values.division_one_opponents === "on"}/> Division I opponents only</span></label>
              </div>
              <div className="filters">
                <label>NCAA tournament round<select className="control" name="round"
                  defaultValue={values.round === "1st Round" ? "Round of 64" : values.round === "2nd Round" ? "Round of 32" : values.round ?? ""}>
                  <option value="">Any round</option>{collegeRounds.map(round => <option key={round}>{round}</option>)}
                </select></label>
                <label>NCAA tournament region<input className="control" name="region" defaultValue={values.region}/></label>
                {[["seed_min", "Team seed from"], ["seed_max", "Team seed through"], ["opponent_seed_min", "Opponent seed from"],
                  ["opponent_seed_max", "Opponent seed through"]].map(([name, title]) =>
                  <label key={name}>{title}<input className="control" name={name} type="number" min="1" max="16" defaultValue={values[name]}/></label>)}
              </div>
              <div className="filters">
                <ApRankFields prefix="ap" title="Team" values={values}/>
                <ApRankFields prefix="opponent_ap" title="Opponent" values={values}/>
                {[["tournament_finish", "Team NCAA season outcome"], ["opponent_tournament_finish", "Opponent NCAA season outcome"]].map(([name, title]) =>
                  <label key={name}>{title}<select className="control" name={name} defaultValue={values[name] ?? ""}>
                    <option value="">Any outcome</option>
                    {collegeFinishes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select></label>)}
              </div>
              {pollSeasons.length > 0 && <p className="panel-caption">
                Dated NCAA AP polls span {formatSeason(draftLeague, pollSeasons[0].season)} to {formatSeason(draftLeague, pollSeasons.at(-1)!.season)}. Rank is withheld when a poll’s release timing is uncertain.
              </p>}
            </details>}
            <div className="filters">
              {draftSequence && <>
                <label>{draftStreak ? "Minimum consecutive games" : "Games per span"}
                  <input className="control" name="length" type="number" min="2" max="9999" defaultValue={values.length} placeholder={draftStreak ? "2" : "5"}/></label>
                <label>Sequence position<select className="control" name="anchor" defaultValue={values.anchor ?? ""}>
                  <option value="">Anywhere</option><option value="first">At the start</option><option value="last">At the end</option>
                  <option value="active">At the end of the latest observed season</option>
                </select></label>
                <label><span><input type="checkbox" name="cross_season" defaultChecked={query.cross_season}/> Allow across seasons</span></label>
              </>}
              {(draftSeasons || draftSequence || draftVersus) && <>
                <label>Stat basis<select className="control" name="basis" defaultValue={values.basis ?? "total"}>
                  <option value="total">Totals</option><option value="per_game">Per game</option>
                </select></label>
              </>}
              {(draftSeasons || draftCounts) && <label>{draftMode === "team_player_counts" ? "Minimum qualifying players" :
                draftCounts ? draftGrouping === "team_season_appearances" || draftGrouping === "season" && draftPlayer ? "Minimum qualifying player games" : "Minimum qualifying games" : "Minimum games"}
                <input className="control" name="minimum_games" type="number" min="1" defaultValue={values.minimum_games}/></label>}
              {!draftCounts && !draftGrouping && <label>Sort by<select key={draftMode} className="control" name="sort" defaultValue={values.sort ?? (draftStreak || draftVersus ? "games" : "pts")}>
                {supportedStats.map(([id, title]) => <option value={id} key={id}>{title}</option>)}
                {!draftSeasons && !draftSequence && !draftVersus && <option value="game_date">Most recent game</option>}
              </select></label>}
              <button className="control" type="button" disabled={conditions.length === maxConditions}
                onClick={() => setConditions(current => [...current, { stat: "", min: "", max: "" }])}>Add stat condition</button>
              <button className="control primary"><Search size={15}/> {draftVersus ? "Compare" : "Find " +
                (draftCounts ? "counts" : draftCareers ? draftPlayer ? "careers" : "schools" :
                  draftSeasons ? "seasons" : draftSequence ? draftStreak ? "streaks" : "spans" : "games")}</button>
            </div>
            {conditions.map((condition, index) => <div className="filters" key={index}>
              <label>Stat {index + 1}<select className="control" aria-label={"Stat " + (index + 1)} required value={condition.stat} onChange={event => changeCondition(index, { stat: event.target.value })}>
                <option value="">Choose a stat</option>
                {(draftStreak || draftVersus ? availableStats : supportedStats).map(([value, title]) => <option value={value} key={value}>{title}</option>)}
              </select></label>
              <label>Minimum {index + 1}<input className="control" type="number" step="any" required={!condition.max} value={condition.min}
                onChange={event => changeCondition(index, { min: event.target.value })}/></label>
              <label>Maximum {index + 1}<input className="control" type="number" step="any" required={!condition.min} value={condition.max}
                onChange={event => changeCondition(index, { max: event.target.value })}/></label>
              <button className="control" type="button" aria-label={"Remove stat condition " + (index + 1)}
                onClick={() => setConditions(current => current.filter((_, at) => at !== index))}>Remove</button>
            </div>)}
          </form>
          <p className="panel-caption">
            {first && last ? <>Imported seasons {formatSeason(draftLeague, first.season)} through {formatSeason(draftLeague, last.season)}. Latest game {dateLabel(last.last_game)}. </> :
              "This competition has no imported seasons. "}
            {draftLeague !== "WNBA" && <>College season filters use the ending year. Home and away follow the published matchup. </>}
            {draftSeasons && <>Season stats use recorded games matching the filters. Percentages use total makes and attempts.</>}
            {draftGrouping === "team" && <> Career thresholds use each player’s recorded games for that team.</>}
            {draftMode === "player_seasons" && draftGrouping === "player" && <> This report counts seasons with linked player identities.</>}
            {draftCounts && <>Counts apply stat conditions to each game and require an identified {draftPlayer ? "player" : "team"}.</>}
            {draftCareers && <>Combined results use recorded games with a verified career or school identifier.</>}
            {draftSequence && <>The sequence uses published {draftPlayer ? "player appearances" : "team games"} in this scope.
              {draftStreak ? " A game with an unmet or unavailable stat breaks the streak." : " Span conditions apply to the full window."}</>}
          </p>
        </Panel>
        {result.error ? <ErrorBox text={result.error}/> : !data ? values.run ? <Pending/> : null :
          <Panel title={label}>
            <p className="panel-caption">{data.matching.toLocaleString()} matching {grouping ? data.matching === 1 ? "group" : "groups" : sequence ? mode.endsWith("streaks") ? "streaks" : "spans" :
              versus && seasonSummary ? "comparison rows" : career ? mode.startsWith("player") ? "careers" : "schools" :
                seasonSummary ? "seasons" : teamPlayerCounts ? "team games" : "box scores"}. Boxes cover {data.coverage.games_with_boxes.toLocaleString()} of {data.coverage.games.toLocaleString()} games in the selected scope.
              {league !== "WNBA" && <> {data.coverage.espn_games.toLocaleString()} have scores matched to ESPN. Other scores come from the NCAA play-by-play archive.</>}
              {data.coverage.games_with_detail < data.coverage.games_with_boxes && <> Detailed box statistics are available in {data.coverage.games_with_detail.toLocaleString()} games.</>}
              {data.coverage.unidentified_boxes > 0 && <> {data.coverage.unidentified_boxes.toLocaleString()} boxes in this game scope lack an entity identifier{seasons ? " and are excluded from season totals" : ""}.</>}
              {data.coverage.career_linkage && <> A career or school identifier links {data.coverage.career_linkage.linked_boxes.toLocaleString()} of {data.coverage.career_linkage.candidate_boxes.toLocaleString()} matching source boxes.</>}
              {(query.ap || query.opponent_ap || query.ap_min || query.ap_max || query.opponent_ap_min || query.opponent_ap_max) &&
                <> AP filters use only ranks established by dated NCAA record-book polls.</>}
            </p>
            <Table rows={data.rows} label={label} columns={grouping ? [
              ...grouping === "season" ? [] : [{ field: "display_name", label: grouping === "player" ? "Player" : "Team" }],
              { field: "season", label: grouping === "player" || grouping === "team" ? "Qualifying season range" : "Season", cell: seasonCell },
              { field: "qualifying", label: qualifyingLabel, cell: row => <a className="text-link" href={qualifierDetails(row)}
                aria-label={str(row, "qualifying") + " " + qualifyingLabel.toLowerCase()}>{str(row, "qualifying")}</a> },
            ] : [
              { field: "display_name", label: mode.startsWith("player") ? "Player" : "Team",
                cell: row => seasonSummary ? <a className="text-link" href={seasonGames(row)}>{str(row, "display_name")}</a> : str(row, "display_name") },
              { field: "season", label: career ? "Recorded seasons" : "Season", cell: seasonCell },
              ...career && seasons && mode.startsWith("player") ? [{ field: "schools", label: "Teams" }] : [],
              ...sequence ? [
                { field: "first_date", label: "First game", cell: (row: Row) => <a className="text-link"
                  href={route({ ...values, league, game_id: str(row, "first_game") })}>{dateLabel(str(row, "first_date"), true)}</a> },
                { field: "last_date", label: "Last game", cell: (row: Row) => <a className="text-link"
                  href={route({ ...values, league, game_id: str(row, "last_game") })}>{dateLabel(str(row, "last_date"), true)}</a> },
              ] : [],
              ...seasonSummary ? [{ field: "games", label: counts ? "Qualifying games" : "Games", cell: (row: Row) => <a className="text-link" href={seasonGames(row)} aria-label={str(row, "games") + " source games"}>{str(row, "games")}</a> },
                ...hideScores || counts ? [] : ["wins", "losses"]] :
                [{ field: "game_date", label: "Box score", cell: (row: Row) => <a className="text-link"
                  href={route({ ...values, league, game_id: str(row, "game_id") })} aria-label={str(row, "team_name", str(row, "display_name")) + " vs " + str(row, "opponent_name") + " box score on " + str(row, "game_date")}>{dateLabel(str(row, "game_date"), true)}</a> },
                  ...mode.startsWith("player") ? [{ field: "team_name", label: "Team" }] : [],
                  { field: "opponent_name", label: "Opponent" }, "side",
                  ...league === "WNBA" ? ["stage"] : ["stage", { field: "tournament_round", label: "NCAA round" },
                    { field: "seed", label: "Team seed" }, "opponent_seed", "neutral_site", "score_source",
                    ...hideScores ? [] : [
                      { field: "made_tournament", label: "Team season outcome", cell: (row: Row) => tournamentFinish(row, ""), },
                      { field: "opponent_made_tournament", label: "Opponent season outcome", cell: (row: Row) => tournamentFinish(row, "opponent_"), },
                    ],
                    { field: "ap_rank", label: "Team AP rank", cell: (row: Row) => apLabel(row.ap_rank) },
                    { field: "opponent_ap_rank", label: "Opponent AP rank", cell: (row: Row) => apLabel(row.opponent_ap_rank) },
                    { field: "ap_poll_date", label: "AP poll", cell: (row: Row) => row.ap_poll_date ? dateLabel(str(row, "ap_poll_date"), true) : "—" }],
                  ...teamPlayerCounts ? [{ field: "games", label: "Qualifying players" }] :
                    hideScores ? [] : [{ field: "won", label: "Result", cell: (row: Row) => row.won ? "Win" : "Loss" }]],
              ...counts ? [] : statColumns.filter(({ field }) => (league === "WNBA" || field !== "plus_minus") &&
                (!hideScores || !["pts", "margin", "opponent_pts", "plus_minus"].includes(field))),
            ]} research={{ key: "competition:" + mode + (grouping ? ":" + grouping : ""), title: label, source: source + " · Imported " + data.revision, allRows,
              preferred: ["display_name", "season", "qualifying", "schools", "game_date", "first_date", "last_date", "team_name", "opponent_name", "games", "won", "wins", "losses", "pts", "reb", "ast", "fg3m", "minutes",
                ...query.sort === "plus_minus" || query.thresholds.some(bound => bound.stat === "plus_minus") ? ["plus_minus"] : [],
                ...query.sort === "opponent_pts" || query.thresholds.some(bound => bound.stat === "opponent_pts") ? ["opponent_pts"] : [],
                ...query.round ? ["tournament_round"] : [], ...query.seed_min || query.seed_max ? ["seed"] : [],
                ...query.opponent_seed_min || query.opponent_seed_max ? ["opponent_seed"] : [],
                ...query.ap || query.ap_min || query.ap_max ? ["ap_rank", "ap_poll_date"] : [],
                ...query.opponent_ap || query.opponent_ap_min || query.opponent_ap_max ? ["opponent_ap_rank", "ap_poll_date"] : [],
                ...query.tournament_finish ? ["made_tournament"] : [],
                ...query.opponent_tournament_finish ? ["opponent_made_tournament"] : []],
              exportValue: (row, field) => grouping && field === "season" ? seasonCell(row) : field === "made_tournament" ? tournamentFinish(row, "") :
                field === "opponent_made_tournament" ? tournamentFinish(row, "opponent_") : row[field] }}/>
            {data.matching > data.limit && <nav className="pagination" aria-label="Competition finder pages">
              <a aria-disabled={data.offset === 0} href={data.offset ? route({ ...values, offset: String(Math.max(0, data.offset - data.limit)) }) : undefined}>Previous</a>
              <span>{data.rows.length ? (data.offset + 1).toLocaleString() + "–" + (data.offset + data.rows.length).toLocaleString() + " of " : ""}{data.matching.toLocaleString()}</span>
              <a aria-disabled={!data.more} href={data.more ? route({ ...values, offset: String(data.offset + data.limit) }) : undefined}>Next</a>
            </nav>}
          </Panel>}
        <p className="panel-caption"><a className="text-link" href="https://github.com/sportsdataverse/sportsdataverse-data">Data from SportsDataverse</a>
          {" · "}<a className="text-link" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></p>
      </>}
  </>;
}

function CompetitionBox({ generation, league, gameId, back, hideScores }: {
  generation: string; league: League; gameId: string; back: string; hideScores: boolean;
}) {
  const box = useQuery<Box>({ action: "feature", area: "competition_finder", query: { mode: "box", league, game_id: gameId } }, generation);
  const data = box.data;
  const game = data?.game;
  const columns = statColumns.filter(({ field }) => countingStats.some(([id]) => id === field) &&
    field !== "margin" && field !== "opponent_pts" && (league === "WNBA" || field !== "plus_minus") &&
    (!hideScores || !["pts", "plus_minus"].includes(field)));
  return <>
    <div className="headline"><h1>{game ? str(game, "away_name") + " at " + str(game, "home_name") : "Competition box score"}</h1>
      <a className="control button-link" href={back}>Back to finder</a></div>
    {box.error ? <ErrorBox text={box.error}/> : !data ? <Pending/> : !game ? <Notice>The competition archive is unavailable.</Notice> : <>
      <p className="panel-caption">{leagues[league]} · {dateLabel(str(game, "game_date"))}
        {game.tournament_round ? <> · {str(game, "tournament_round")}</> : game.stage ? <> · {str(game, "stage")}</> : null}
        {!hideScores && <> · {display(game.away_points)}–{display(game.home_points)}</>} · {str(game, "score_source")}</p>
      {game.ap_poll_date != null && <p className="panel-caption">AP poll dated {dateLabel(str(game, "ap_poll_date"))} · {str(game, "away_name")} {apLabel(game.away_ap_rank)} · {str(game, "home_name")} {apLabel(game.home_ap_rank)}</p>}
      {(["away", "home"] as const).map(side => {
        const title = str(game, side + "_name");
        const rows = data.rows.filter(row => row.side === side);
        return <Panel title={title} key={side}>
          <Table label={title + " box score"} rows={rows} columns={[
            { field: "display_name", label: "Player or team", cell: row => row.scope === "team" ? title + " total" : str(row, "display_name") },
            ...columns,
          ]} research={{ key: "competition:box", title: title + " box score", source: source + " · Imported " + data.revision,
            preferred: ["display_name", "pts", "reb", "ast", "stl", "blk", "tov", "fgm", "fga", "fg3m", "fg3a", "minutes", "plus_minus"] }}/>
        </Panel>;
      })}
      <Panel title="Source files"><ul className="value-list">
        {data.sources.map(({ kind, url }) => <li key={kind}><a className="text-link" href={url}>{kind.replaceAll("_", " ")}</a></li>)}
      </ul></Panel>
    </>}
  </>;
}
