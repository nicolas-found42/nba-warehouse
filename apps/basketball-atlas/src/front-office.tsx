import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { dateLabel, href, pretty, request, str, type Row, useQuery } from "./api";
import { ErrorBox, Notice, Panel, Pending, PersonLink, Table, TeamLink } from "./ui";

const pages = [
  ["transaction-finder", "Transaction finder"],
  ["trade-assets", "Trade assets"],
  ["roster-acquisitions", "Roster acquisitions"],
  ["payroll-explorer", "Payroll and cap"],
  ["contract-outlook", "Contract outlook"],
  ["free-agent-tracker", "Free agents and options"],
  ["trade-scenarios", "Trade scenarios"],
] as const;
type View = typeof pages[number][0];
type Props = { id: string; generation: string; parameters: URLSearchParams };
type Evidence = { tradeAssets?: Row[]; capSheets?: Row[]; contractYears?: Row[] };
type Result = {
  rows?: Row[]; teams?: Row[]; kinds?: Row[]; seasons?: Row[]; more?: boolean; asOf?: string;
  season?: number; reportedTotal?: number | null; thresholds?: Row | null; capSheet?: Row | null;
  accountedTotal?: number | null; header?: Row | null; assets?: Row[]; parties?: Row[]; reported?: Row[];
  reportedLimited?: boolean; projections?: Row[];
  scenario?: { teams: Array<Row & { checks: Row[] }>; ruleVersion: string; ruleSupported: boolean; ruleSource: string; seasonSource: string };
};
const evidenceStorage = "atlas-front-office-evidence-v1";
const scenarioStorage = "atlas-trade-scenario-v1";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const currency = (amount: unknown) => typeof amount === "number" ? usd.format(amount) : "Unknown";
const dateColumn = (field: string, label?: string) => ({ field, label, cell: (row: Row) => row[field] ? dateLabel(str(row, field), true) : "Unknown" });
const moneyColumn = (field: string, label?: string) => ({ field, label, cell: (row: Row) => currency(row[field]) });
const playerColumn = { field: "display_name", label: "Player", cell: (row: Row) => <PersonLink row={row}/> };
const knownText = (row: Row, field: string) => row[field] == null ? "Unknown" : pretty(str(row, field));
function loadLocal<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) as T : fallback;
  } catch {
    return fallback;
  }
}

function patternLabel(view: View) {
  return pages.find(([slug]) => slug === view)?.[1] ?? "Team operations";
}

export function FrontOffice({ id, generation, parameters }: Props) {
  const view = pages.find(([slug]) => slug === id)?.[0] ?? "transaction-finder";
  const [evidence, setEvidence] = useState<Evidence>(() => loadLocal(evidenceStorage, {}));
  const sharedFilters = Object.fromEntries([...parameters].filter(([key]) => key === "teamId" || key === "personId"));
  return <>
    <header className="headline"><div><h1>Team operations</h1><p className="subhead">Explore how teams build their rosters and test your own trades.</p></div></header>
    <nav className="tabs" aria-label="Team operations">{pages.map(([slug, label]) => <a key={slug} aria-current={view === slug ? "page" : undefined} href={href("front-office", slug, sharedFilters)}>{label}</a>)}</nav>
    {view === "trade-scenarios" ? <ScenarioEditor generation={generation}/> : <FrontOfficeResults key={view} view={view} generation={generation} parameters={parameters} evidence={evidence}/>}
    {["trade-assets", "payroll-explorer", "contract-outlook", "free-agent-tracker"].includes(view) && <ImportEvidence evidence={evidence} onImport={setEvidence} generation={generation}/>}
  </>;
}

function ImportEvidence({ evidence, onImport, generation }: { evidence: Evidence; onImport: (value: Evidence) => void; generation: string }) {
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const count = (evidence.tradeAssets?.length ?? 0) + (evidence.capSheets?.length ?? 0) + (evidence.contractYears?.length ?? 0);
  async function importFile(file: File | undefined) {
    if (!file) return;
    setSaving(true);
    setStatus("");
    try {
      if (file.size > 2_000_000) throw new Error("Choose a JSON file smaller than 2 MB.");
      const incoming = JSON.parse(await file.text()) as unknown;
      const validated = await request<Evidence>({ action: "feature", area: "front_office", generation, query: { view: "validate-import", imports: incoming } });
      localStorage.setItem(evidenceStorage, JSON.stringify(validated));
      onImport(validated);
      setStatus(`Loaded ${file.name}.`);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setSaving(false);
    }
  }
  return <Panel title="Local evidence">
    <p className="panel-caption">{count.toLocaleString()} imported rows. Choose an authorized JSON file to replace the current import. Omitted fields remain unknown.</p>
    <div className="filters"><label>Evidence file<input className="control" type="file" accept=".json,application/json" disabled={saving} onChange={event => { void importFile(event.target.files?.[0]); event.target.value = ""; }}/></label></div>
    {status && <p className="panel-caption" role="status">{status}</p>}
    <details className="panel-caption"><summary>Evidence file format</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify({
      tradeAssets: [{ transactionId: "NBA_example", assetId: "pick-1", assetType: "pick", label: "First-round pick", fromTeamId: "1610612738", toTeamId: "1610612752", pickYear: 2028, pickRound: 1, conditions: "Top-10 protected", source: "Release or licensed record reference" }],
      capSheets: [{ season: 2027, teamId: "1610612738", asOf: "2026-11-01", source: "Local cap statement", activeCharges: 130000000, capHolds: 10000000, deadMoney: 5000000, otherCharges: 0, exceptions: [{name: "Trade exception", balance: 5000000, expires: "2027-02-01"}] }],
      contractYears: [{ id: "contract-1", personId: "201939", personName: "Sample player", teamId: "1610612744", season: 2028, asOf: "2026-11-01", source: "Local contract record", obligation: 5000000, guarantee: 0, optionOwner: "player", optionState: "pending", deadline: "2027-06-30", status: "signed", qualifyingOffer: null }],
    }, null, 2)}</pre></details>
  </Panel>;
}

function TeamChoice({ value, teams, onChange, any = true }: { value: string; teams: Row[]; onChange: (value: string) => void; any?: boolean }) {
  return <label>Team<select className="control" aria-label="Team" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">{any ? "All teams" : "Choose a team"}</option>
    {value && !teams.some(team => str(team, "team_id") === value) && <option value={value}>Team {value}</option>}
    {teams.map(team => <option key={str(team, "team_id")} value={str(team, "team_id")}>{str(team, "team_name")}</option>)}
  </select></label>;
}

function PlayerChoice({ value, onChange, generation }: { value: string; onChange: (value: string) => void; generation: string }) {
  const [needle, setNeedle] = useState("");
  const [applied, setApplied] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(needle.trim()), 240);
    return () => window.clearTimeout(timer);
  }, [needle]);
  const result = useQuery<{ rows: Row[] }>(applied.length >= 2 ? {action: "feature", area: "front_office", query: { view: "people-picker", personSearch: applied }} : null, generation);
  return <>
    <label>Find player<input className="control" type="search" value={needle} onChange={event => setNeedle(event.target.value)} placeholder="Name or player ID"/></label>
    {(value || needle) && <label>Player<select className="control" aria-label="Player" value={value} onChange={event => onChange(event.target.value)}>
      <option value="">All players</option>
      {value && !result.data?.rows.some(row => str(row, "person_id") === value) && <option value={value}>Player {value}</option>}
      {result.data?.rows.map(row => <option key={str(row, "person_id")} value={str(row, "person_id")}>{str(row, "display_name")} · {str(row, "from_year")}–{str(row, "to_year")}</option>)}
    </select></label>}
  </>;
}

function FrontOfficeResults({ view, generation, parameters, evidence }: {
  view: View; generation: string; parameters: URLSearchParams; evidence: Evidence;
}) {
  const defaults = () => Object.fromEntries(["teamId", "personId", "transactionId", "fromDate", "toDate", "season", "league", "kind"].map(key => [key, parameters.get(key) ?? ""]));
  const [draft, setDraft] = useState(defaults);
  const [excludedOptions, setExcludedOptions] = useState<string[]>([]);
  const [agentStatus, setAgentStatus] = useState("");
  const [facetData, setFacetData] = useState<Pick<Result, "teams" | "seasons" | "kinds">>({});
  const params = defaults();
  const offset = Math.max(0, Math.floor(Number(parameters.get("offset")) || 0));
  const result = useQuery<Result>({ action: "feature", area: "front_office", query: {
    ...params, season: params.season ? Number(params.season) : undefined, view, offset, imports: evidence, excludedOptions,
  } }, generation);
  // Keep the last valid menu choices available during queries and after input errors.
  useEffect(() => {
    if (result.data) setFacetData({ teams: result.data.teams, seasons: result.data.seasons, kinds: result.data.kinds });
  }, [result.data]);
  useEffect(() => setDraft(defaults()), [parameters.toString()]);
  const set = (key: string, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const location = (extra: Record<string, string>) => href("front-office", view, { ...params, ...extra });
  function submit(event: FormEvent) {
    event.preventDefault();
    window.location.hash = location(draft);
  }
  const rows = result.data?.rows ?? [];
  const teamRequired = view === "roster-acquisitions" || view === "payroll-explorer";
  const seasons = result.data?.seasons ?? facetData.seasons ?? [];
  const currentSeason = str(result.data as Row | undefined, "season");
  return <>
    <Panel title={patternLabel(view)}>
      <form className="filters" onSubmit={submit}>
        {view !== "trade-assets" && <TeamChoice any={!teamRequired} value={draft.teamId} teams={result.data?.teams ?? facetData.teams ?? []} onChange={value => set("teamId", value)}/>}
        {["transaction-finder", "contract-outlook", "free-agent-tracker"].includes(view) && <PlayerChoice value={draft.personId} onChange={value => set("personId", value)} generation={generation}/>}
        {view === "transaction-finder" && <>
          <label>League<select className="control" value={draft.league} onChange={event => set("league", event.target.value)}>{["", "NBA", "BAA", "ABA"].map(league => <option key={league} value={league}>{league || "All leagues"}</option>)}</select></label>
          <label>Type<select className="control" value={draft.kind} onChange={event => set("kind", event.target.value)}><option value="">All types</option>
            {draft.kind && !(result.data?.kinds ?? facetData.kinds)?.some(row => row.kind === draft.kind) && <option value={draft.kind}>{pretty(draft.kind)}</option>}
            {(result.data?.kinds ?? facetData.kinds ?? []).map(row => <option key={str(row, "kind")} value={str(row, "kind")}>{pretty(str(row, "kind"))}</option>)}
          </select></label>
          <label>From<input className="control" type="date" value={draft.fromDate} onChange={event => set("fromDate", event.target.value)}/></label>
        </>}
        {view !== "trade-assets" && <label>{view === "transaction-finder" ? "Through" : "As of"}<input className="control" type="date" value={draft.toDate} onChange={event => set("toDate", event.target.value)}/></label>}
        {view === "trade-assets" && <label>Transaction ID<input className="control" value={draft.transactionId} onChange={event => set("transactionId", event.target.value)} placeholder="Choose a trade below"/></label>}
        {view === "payroll-explorer" && <label>Season<select className="control" value={draft.season} onChange={event => set("season", event.target.value)}><option value="">Latest with reported salary</option>
          {draft.season && !seasons.some(row => str(row,"season_end_year") === draft.season) && <option value={draft.season}>{draft.season}</option>}
          {seasons.map(row => <option key={str(row,"season_end_year")} value={str(row,"season_end_year")}>{Number(row.season_end_year) - 1}–{str(row,"season_end_year").slice(-2)}</option>)}
        </select></label>}
        {(view === "free-agent-tracker" || view === "contract-outlook") && <label>Season ending<input className="control" type="number" min="1947" max="2200" value={draft.season} onChange={event => set("season", event.target.value)} placeholder="All seasons"/></label>}
        <button className="control primary" disabled={teamRequired && !draft.teamId}>Apply</button>
      </form>
      {result.error && <ErrorBox text={result.error}/>}
      {!result.data && !result.error && <Pending/>}
      {result.data && view === "transaction-finder" && <>
        <Table rows={rows} columns={[dateColumn("transaction_date", "Date"), "league", { field: "kind", label: "Type", cell: row => pretty(str(row, "kind")) },
          {field: "description", label: "Reported move", cell: row => <a href={href("transaction", str(row, "transaction_id"))} className="text-link">{str(row, "description")}</a>},
          "party_count", "unresolved_parties", "source", {field: "transaction_id", label: "Assets", cell: row => row.kind === "trade" && <a className="text-link" href={href("front-office", "trade-assets", {transactionId: str(row, "transaction_id")})}>Trace assets</a>},
        ]}/>
        <nav className="filters" aria-label="Transaction pages">{offset > 0 && <a className="control button-link" href={location({offset: String(Math.max(0, offset - 40))})}>Previous</a>}
          {offset > 0 && <span>Page {Math.floor(offset / 40) + 1}</span>}{result.data.more && <a className="control button-link" href={location({offset: String(offset + 40)})}>Next</a>}
        </nav>
      </>}
      {result.data && view === "trade-assets" && <TradeEvidence result={result.data} selected={params.transactionId}/>}
      {result.data && view === "roster-acquisitions" && (!params.teamId ? <Notice>Choose a team to see its roster at a selected date.</Notice> : <>
        <p className="panel-caption">{result.data.asOf ? `Roster as of ${dateLabel(result.data.asOf)}.` : "No roster evidence for this date."} Acquisitions require an observed debut or linked transaction and retain unknowns.</p>
        <Table rows={rows} columns={[{...playerColumn, field: "player_name", cell: row => <PersonLink row={row} name="player_name"/>}, "membership", dateColumn("first_game", "First observed game"),
          {field: "acquisition", cell: row => knownText(row,"acquisition")}, dateColumn("acquisition_date"), "draft_year", {field: "acquisition_source", label: "Acquisition evidence", cell: transactionSource}, "roster_source"]}/>
      </>)}
      {result.data && view === "payroll-explorer" && (!params.teamId ? <Notice>Choose a team to see reported team-season salaries and any imported cap sheet.</Notice> : <>
        <p className="panel-caption">{currentSeason ? `${Number(currentSeason) - 1}–${currentSeason.slice(-2)} · ` : ""}{rows.length} reported player-team observations · {currency(result.data.reportedTotal)} reported total. Coverage varies by team and season.</p>
        <Table rows={rows} columns={[playerColumn, moneyColumn("salary_usd", "Reported salary"), "reported_teams", "source", "sources_agreeing"]}/>
      </>)}
      {result.data && (view === "contract-outlook" || view === "free-agent-tracker") && <>
        {view === "free-agent-tracker" && <div className="filters"><label>Status<select className="control" value={agentStatus} onChange={event => setAgentStatus(event.target.value)}>
          <option value="">All imported statuses</option>{["unrestricted", "restricted", "signed", "waived", "option", "unknown"].map(status => <option key={status} value={status}>{pretty(status)}</option>)}
        </select></label></div>}
        <Table rows={rows.filter(row => !agentStatus || agentStatus === "option" && !!row.optionOwner || agentStatus === "unknown" && !row.status || row.status === agentStatus)} columns={[
          {field: "personName", label: "Player", cell: row => <PersonLink row={row} field="personId" name="personName"/>},
          {field: "teamId", label: "Team", cell: row => <TeamLink row={{ ...row, team_name: teamLabel(result.data?.teams, str(row,"teamId")) }} field="teamId"/>},
          "season", {field: "status", cell: row => knownText(row, "status")},
          {field: "optionOwner", label: "Option owner", cell: row => knownText(row, "optionOwner")},
          {field: "optionState", label: "Option status", cell: row => knownText(row, "optionState")}, dateColumn("deadline", "Option deadline"),
          ...(view === "contract-outlook" ? [moneyColumn("projectedObligation", "Scenario obligation"), moneyColumn("guarantee", "Reported guarantee"),
            {field: "included", label: "Include optional year", cell: (row: Row) => row.optionEditable ? <input type="checkbox" aria-label={`Include ${str(row,"personName")} ${str(row,"season")} option year`} checked={row.included === true} onChange={event => {
              const key = str(row,"optionKey");
              setExcludedOptions(current => event.target.checked ? current.filter(item => item !== key) : [...current, key]);
            }}/> : "—"}] : [moneyColumn("qualifyingOffer", "Qualifying offer")]),
          dateColumn("asOf", "Evidence as of"), "source",
        ]}/>
      </>}
    </Panel>
    {result.data && view === "payroll-explorer" && params.teamId && <CapTable data={result.data}/>}
    {result.data && view === "contract-outlook" && !!result.data.projections?.length && <Panel title="Imported obligations by season">
      <p className="panel-caption">Totals cover the imported selection. A total is unavailable if an included obligation or guarantee is missing.</p>
      <Table rows={result.data.projections} columns={["season",moneyColumn("imported_obligations"),moneyColumn("imported_guarantees"),"missing_obligations","missing_guarantees"]}/>
    </Panel>}
    {result.data && (view === "contract-outlook" || view === "free-agent-tracker") && (params.personId || params.teamId) && <Panel title="Salary observations without contract terms">
      <p className="panel-caption">These observations carry no verified free-agent or option status.{result.data.reportedLimited ? " Showing the first 2,000 observations." : ""}</p>
      <Table rows={result.data.reported ?? []} columns={[playerColumn,{field: "team_name", label: "Team", cell: row => <TeamLink row={row}/>}, "season_end_year", moneyColumn("salary_usd"), "source"]}/>
    </Panel>}
  </>;
}

function transactionSource(row: Row) {
  return row.transaction_id ? <a className="text-link" href={href("transaction", str(row,"transaction_id"))}>{str(row,"acquisition_source")}</a> : str(row,"acquisition_source","Unknown");
}
function teamLabel(teams: Row[] | undefined, id: string) {
  return id ? str(teams?.find(team => team.team_id === id), "team_name", `Team ${id}`) : "Unknown team";
}
function TradeEvidence({ result, selected }: { result: Result; selected: string }) {
  const assets = result.assets ?? [];
  const groups = [...new Set(assets.map(row => str(row,"toTeamId")))];
  if (!selected) return <Table rows={result.rows ?? []} columns={[dateColumn("transaction_date"), {field:"description", cell:row => <a className="text-link" href={href("front-office","trade-assets",{transactionId:str(row,"transaction_id")})}>{str(row,"description")}</a>}, "source"]}/>;
  if (!result.header && !assets.length) return <Notice>No transaction or imported evidence has this ID.</Notice>;
  return <>
    {result.header && <p className="panel-caption"><a className="text-link" href={href("transaction",selected)}>{str(result.header,"description")}</a> · {str(result.header,"source")}</p>}
    {groups.length === 0 && <Notice>No structured asset movements are verified for this transaction. Recorded parties appear below.</Notice>}
    {groups.map(team => <section key={team} className="panel-caption">
      <h3>{team ? `${teamLabel(result.teams, team)} receives` : "Receiver unresolved"}</h3>
      <Table rows={assets.filter(row => str(row,"toTeamId") === team)} columns={[
        "label", {field:"assetType",label:"Type",cell:row => pretty(str(row,"assetType"))},
        {field:"fromTeamId", label:"From", cell:row => <TeamLink row={{...row, team_name:row.fromTeamId ? teamLabel(result.teams,str(row,"fromTeamId")) : str(row,"senderLabel", "Unknown team")}} field="fromTeamId"/>},
        {field:"pickYear",label:"Pick year"},{field:"pickRound",label:"Round"}, "conditions", "source",
      ]}/>
    </section>)}
    {!!result.parties?.length && <section className="panel-caption"><h3>Recorded parties</h3><Table rows={result.parties} columns={[
      "role", {field:"person_name",label:"Person",cell:row => row.person_id ? <PersonLink row={row} name="person_name"/> : "—"},
      {field:"team_name",label:"Team",cell:row => row.team_id ? <TeamLink row={row}/> : "Unknown"}, "label",
    ]}/></section>}
  </>;
}

function CapTable({ data }: { data: Result }) {
  const sheet = data.capSheet;
  const thresholds = data.thresholds;
  return <Panel title="Cap evidence">
    {thresholds && <>
      <Table rows={[thresholds]} columns={[moneyColumn("salary_cap"),moneyColumn("tax_level"),moneyColumn("first_apron"),moneyColumn("second_apron")]}/>
      <p className="panel-caption"><a className="text-link" href={str(thresholds,"source")} target="_blank" rel="noreferrer">NBA league thresholds</a></p>
    </>}
    {!thresholds && <p className="panel-caption">No verified league thresholds are published in Atlas for this season.</p>}
    {sheet ? <>
      <Table rows={[{...sheet, accountedTotal:data.accountedTotal}]} columns={[dateColumn("asOf", "Effective date"),moneyColumn("activeCharges", "Active cap charges"),moneyColumn("capHolds", "Cap holds"),
        moneyColumn("deadMoney", "Dead money"),moneyColumn("otherCharges", "Other charges"),moneyColumn("accountedTotal", "Accounted cap total"),"source"]}/>
      {Array.isArray(sheet.exceptions) ? <Table rows={sheet.exceptions as Row[]} columns={["name",moneyColumn("balance"),dateColumn("expires")]} label="Imported exceptions"/> : <Notice>Exception balances are unknown.</Notice>}
    </> : <Notice>Import a dated cap statement to see cap charges, holds, dead money and exceptions.</Notice>}
  </Panel>;
}

type ScenarioTeam = { name: string; apronSalary?: number; postTradeTeamSalary?: number; hardCap?: string; rosterCount?: number; source?: string; firstRoundYears?: number[]; exceptions?: { name: string; balance: number; expires: string; kind?: string }[] };
type ScenarioAsset = { id: string; label: string; kind: string; from: string; to: string; amount?: number; incomingAmount?: number; outgoingApronCharge?: number; incomingApronCharge?: number; standardSlot?: boolean; eligible?: boolean; round?: number; year?: number; protection?: string; nonSimultaneousException?: string; source?: string };
type Scenario = { date: string; ruleVersion: string; teams: ScenarioTeam[]; assets: ScenarioAsset[] };
const scenarioVersion = "nba-2023-cba-2026-27";
const scenarioTemplate: Scenario = {
  date: "2026-11-27", ruleVersion: scenarioVersion,
  teams: [{name:"Team A", apronSalary: 130000000, hardCap: "none", rosterCount: 15, source:"Synthetic example", firstRoundYears:[2027,2028,2029,2030,2031,2032,2033], exceptions:[]},
    {name:"Team B", apronSalary:125000000, hardCap:"none", rosterCount:14, source:"Synthetic example"}],
  assets: [{id:"example-player",label:"Example player",kind:"player",from:"Team A",to:"Team B",amount:5000000,incomingAmount:5000000,outgoingApronCharge:5000000,incomingApronCharge:5000000,standardSlot:true,eligible:true}],
};
const optionalNumber = (value: string) => value === "" ? undefined : Number(value);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label>{label}{children}</label>;
}
function Amount({ label, value, onChange }: { label: string; value?: number; onChange: (value: number | undefined) => void }) {
  return <Field label={label}><input className="control" type="number" min="0" step="1" value={value ?? ""} onChange={event => onChange(optionalNumber(event.target.value))}/></Field>;
}

function ScenarioEditor({ generation }: { generation: string }) {
  const [draft, setDraft] = useState(() => loadLocal<Scenario>(scenarioStorage, {date:"",ruleVersion:scenarioVersion,teams:[{name:"Team A"},{name:"Team B"}],assets:[]}));
  const [result, setResult] = useState<Result["scenario"]>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const version = draft.ruleVersion !== scenarioVersion ? <option value={draft.ruleVersion}>{draft.ruleVersion}</option> : null;
  function updateDraft(next: Scenario) {
    setDraft(next);
    setResult(undefined);
    setMessage("");
  }
  function updateTeam(index: number, team: ScenarioTeam) {
    const previous = draft.teams[index].name;
    updateDraft({ ...draft, teams: draft.teams.map((value, at) => index === at ? team : value), assets: draft.assets.map(asset => ({ ...asset, from: asset.from === previous ? team.name : asset.from, to: asset.to === previous ? team.name : asset.to })) });
  }
  function updateAsset(index: number, change: Partial<ScenarioAsset>) {
    updateDraft({ ...draft, assets: draft.assets.map((asset, at) => index === at ? { ...asset, ...change } : asset) });
  }
  async function evaluateScenario(value: Scenario, imported = false) {
    setBusy(true);
    setMessage("");
    setResult(undefined);
    try {
      const response = await request<Result>({action:"feature",area:"front_office",generation,query:{view:"trade-scenarios",scenario:value}});
      localStorage.setItem(scenarioStorage, JSON.stringify(value));
      if (imported) setDraft(value);
      setResult(response.scenario);
      setMessage(imported ? "Scenario imported and checked." : "Scenario checked and saved on this device.");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }
  async function importScenario(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error("Choose a JSON file smaller than 2 MB.");
      const imported = JSON.parse(await file.text()) as Scenario;
      await evaluateScenario(imported, true);
    } catch (error) {
      setMessage(String(error));
    }
  }
  const names = draft.teams.map(team => team.name);
  return <>
    <Panel title="Trade scenario editor">
      <p className="panel-caption">Route players, picks and cash between two to five teams. Enter the matching and apron amounts for each side. Matching and apron charges may differ.</p>
      <form onSubmit={event => { event.preventDefault(); void evaluateScenario(draft); }}>
        <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
          <div className="filters">
            <Field label="Scenario date"><input className="control" type="date" required value={draft.date} onChange={event => updateDraft({ ...draft, date:event.target.value })}/></Field>
            <Field label="Rule set"><select className="control" value={draft.ruleVersion} onChange={event => updateDraft({...draft,ruleVersion:event.target.value})}>{version}<option value={scenarioVersion}>2023 CBA · 2026–27</option></select></Field>
            {draft.teams.length < 5 && <button type="button" className="control" onClick={() => {
              const label = ["Team A","Team B","Team C","Team D","Team E"].find(name => !names.includes(name)) ?? "Team C";
              updateDraft({...draft,teams:[...draft.teams,{name:label}]});
            }}>Add team</button>}
          </div>
          {draft.teams.map((team,index) => <div key={index} className="filters">
            <Field label={`Team ${index + 1} name`}><input className="control" required value={team.name} onChange={event => updateTeam(index,{...team,name:event.target.value})}/></Field>
            <Amount label="Apron Team Salary" value={team.apronSalary} onChange={apronSalary => updateTeam(index,{...team,apronSalary})}/>
            <Amount label="Post-trade Team Salary" value={team.postTradeTeamSalary} onChange={postTradeTeamSalary => updateTeam(index,{...team,postTradeTeamSalary})}/>
            <Field label="Existing hard cap"><select className="control" value={team.hardCap ?? ""} onChange={event => updateTeam(index,{...team,hardCap:event.target.value || undefined})}>
              <option value="">Unknown</option><option value="none">None</option><option value="first">First apron</option><option value="second">Second apron</option>
            </select></Field>
            <Field label="Standard roster slots"><input className="control" type="number" min="0" max="30" value={team.rosterCount ?? ""} onChange={event => updateTeam(index,{...team,rosterCount:optionalNumber(event.target.value)})}/></Field>
            <Field label="Input source"><input className="control" value={team.source ?? ""} onChange={event => updateTeam(index,{...team,source:event.target.value || undefined})}/></Field>
            {draft.teams.length > 2 && <button type="button" className="control" disabled={draft.assets.some(asset => asset.from === team.name || asset.to === team.name)} onClick={() => updateDraft({...draft,teams:draft.teams.filter((_,at) => at !== index)})}>Remove {team.name}</button>}
          </div>)}
          {draft.assets.map((asset,index) => <div key={index} className="filters">
            <Field label={`Asset ${index + 1} ID`}><input className="control" required value={asset.id} onChange={event => updateAsset(index,{id:event.target.value})}/></Field>
            <Field label="Type"><select className="control" value={asset.kind} onChange={event => updateAsset(index,{kind:event.target.value})}>
              {["player","pick","swap","cash"].map(kind => <option value={kind} key={kind}>{pretty(kind)}</option>)}
            </select></Field>
            <Field label="Asset label"><input className="control" required value={asset.label} onChange={event => updateAsset(index,{label:event.target.value})}/></Field>
            <Field label="From"><select className="control" value={asset.from} onChange={event => updateAsset(index,{from:event.target.value})}>{names.map((name, id) => <option value={name} key={id}>{name}</option>)}</select></Field>
            <Field label="To"><select className="control" value={asset.to} onChange={event => updateAsset(index,{to:event.target.value})}>{names.map((name, id) => <option value={name} key={id}>{name}</option>)}</select></Field>
            {(asset.kind === "player" || asset.kind === "cash") && <Amount label={asset.kind === "player" ? "Outgoing amount" : "Cash amount"} value={asset.amount} onChange={amount => updateAsset(index,{amount})}/>}
            {asset.kind === "player" && <>
              <Amount label="Incoming amount" value={asset.incomingAmount} onChange={incomingAmount => updateAsset(index,{incomingAmount})}/>
              <Amount label="Outgoing apron charge" value={asset.outgoingApronCharge} onChange={outgoingApronCharge => updateAsset(index,{outgoingApronCharge})}/>
              <Amount label="Incoming apron charge" value={asset.incomingApronCharge} onChange={incomingApronCharge => updateAsset(index,{incomingApronCharge})}/>
              <Field label="Roster slot"><select className="control" value={asset.standardSlot == null ? "" : String(asset.standardSlot)} onChange={event => updateAsset(index,{standardSlot:event.target.value === "" ? undefined : event.target.value === "true"})}><option value="">Unknown</option><option value="true">Standard slot</option><option value="false">Exempt slot</option></select></Field>
              <Field label="Eligibility verified"><select className="control" value={asset.eligible == null ? "" : String(asset.eligible)} onChange={event => updateAsset(index,{eligible:event.target.value === "" ? undefined : event.target.value === "true"})}><option value="">Unknown</option><option value="true">Eligible</option><option value="false">Ineligible</option></select></Field>
              <Field label="Use named exception"><input className="control" value={asset.nonSimultaneousException ?? ""} onChange={event => updateAsset(index,{nonSimultaneousException:event.target.value || undefined})}/></Field>
            </>}
            {(asset.kind === "pick" || asset.kind === "swap") && <>
              <Field label="Draft year"><input className="control" type="number" min="1947" max="2200" value={asset.year ?? ""} onChange={event => updateAsset(index,{year:optionalNumber(event.target.value)})}/></Field>
              <Field label="Round"><input className="control" type="number" min="1" max="2" value={asset.round ?? ""} onChange={event => updateAsset(index,{round:optionalNumber(event.target.value)})}/></Field>
              <Field label="Protection"><input className="control" value={asset.protection ?? ""} onChange={event => updateAsset(index,{protection:event.target.value || undefined})} placeholder="Unprotected or conditions"/></Field>
            </>}
            <button type="button" className="control" onClick={() => updateDraft({...draft,assets:draft.assets.filter((_,at) => at !== index)})}>Remove asset {index + 1}</button>
          </div>)}
          <div className="filters"><button type="button" className="control" onClick={() => updateDraft({ ...draft, assets:[...draft.assets,{id:crypto.randomUUID(),label:"",kind:"player",from:names[0],to:names[1]}] })}>Add asset</button>
            <button className="control primary">Check and save</button>
            <Field label="Import scenario"><input className="control" type="file" accept=".json,application/json" onChange={event => { void importScenario(event.target.files?.[0]); event.target.value = ""; }}/></Field></div>
        </fieldset>
      </form>
      {message && <p className="panel-caption" role="status">{message}</p>}
      <details className="panel-caption"><summary>Scenario file format for complete dated inputs</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(scenarioTemplate,null,2)}</pre></details>
    </Panel>
    {result && <Panel title="Scenario checks">
      <p className="panel-caption">{result.ruleSupported ? "The supported rules use the 2026–27 system levels." : "Cap rules are available for the supported 2026–27 regular-season trade window."} Input-dependent checks show Unknown when evidence is missing. <a className="text-link" href={result.ruleSource} target="_blank" rel="noreferrer">NBA/NBPA agreement</a></p>
      <Table rows={result.teams} columns={["team","incoming","outgoing",moneyColumn("incoming_salary"),moneyColumn("outgoing_salary"),moneyColumn("salary_delta", "Matching delta"),moneyColumn("apron_delta", "Apron delta"),moneyColumn("projected_apron_salary"),"standard_roster_projection","source"]}/>
      {result.teams.map(team => <section key={str(team,"team")} className="panel-caption"><h3>{str(team,"team")}</h3>
        <Table rows={team.checks} columns={["rule","result","explanation"]}/></section>)}
    </Panel>}
  </>;
}
