import { useState } from "react";
import { display, timestampLabel, useQuery, type Row } from "./api";
import { ErrorBox, Notice, Panel, Pending, Table } from "./ui";
import "./odds-timeline.css";

type Quote = Row & {
  source: string;
  book: string;
  market: string;
  handicap: number | null;
  observed_at: string;
  decimal_home_or_over: number;
  decimal_away_or_under: number;
};
type History = { rows: Quote[]; unavailable: boolean };
type Point = { time: number; observedAt: string; value: number };
type Series = { name: string; points: Point[] };

const marketNames: Record<string, string> = { moneyline: "Moneyline", spread: "Spread", total: "Total" };
const quotesPerPage = 40;
const quoteClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
});

export function OddsTimeline({ id, generation, cutoff, comparison, onRecord }: {
  id: string; generation: string; cutoff: string; comparison: string | null; onRecord: (row: Row) => void;
}) {
  const [compare, setCompare] = useState(false);
  const [selection, setSelection] = useState("");
  const activeCutoff = compare && comparison ? comparison : cutoff;
  const { data, error } = useQuery<History>({
    action: "feature", area: "scoreboard", query: { kind: "odds_history", id, cutoff: activeCutoff },
  }, generation);
  const series = new Map<string, Quote[]>();
  for (const row of data?.rows ?? []) {
    const key = JSON.stringify([row.source, row.book, row.market]);
    const quotes = series.get(key);
    if (quotes) quotes.push(row);
    else series.set(key, [row]);
  }
  const choices = [...series].map(([key, [row]]) => ({
    key, label: `${marketNames[row.market] ?? row.market} · ${row.book} · ${row.source}`,
  })).sort((a, b) => a.label.localeCompare(b.label));
  const selected = series.has(selection) ? selection : choices[0]?.key;
  const quotes = selected ? series.get(selected) : undefined;

  return <Panel title="Pregame odds timeline">
    <p className="panel-caption">Quotes observed by {timestampLabel(activeCutoff)}. Each point is a recorded quote.</p>
    {(comparison || selected) && <div className="filters odds-controls">
      {comparison && <label>Timeline cutoff<select className="control" value={compare ? "comparison" : "first"}
        onChange={event => setCompare(event.target.value === "comparison")}>
        <option value="first">First cutoff</option><option value="comparison">Comparison cutoff</option>
      </select></label>}
      {selected && <label>Odds series<select className="control" value={selected}
        onChange={event => setSelection(event.target.value)}>
        {choices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
      </select></label>}
    </div>}
    {error ? <ErrorBox text={error}/> : !data ? <Pending/> : data.unavailable ?
      <Notice>This warehouse release has no point-in-time odds history.</Notice> : quotes ?
        <QuoteSeries key={`${activeCutoff}/${selected}`} quotes={quotes} onRecord={onRecord}/> :
        <Notice>No timestamped and matched odds were available by the selected cutoff.</Notice>}
  </Panel>;
}

function QuoteSeries({ quotes, onRecord }: { quotes: Quote[]; onRecord: (row: Row) => void }) {
  const { source, book, market } = quotes[0];
  const lines = [...new Set(quotes.flatMap(row => row.handicap === null ? [] : [row.handicap]))].sort((a, b) => a - b);
  const [selectedLine, setSelectedLine] = useState(quotes.at(-1)?.handicap ?? null);
  const [page, setPage] = useState(0);
  const first = quotes[0].observed_at;
  const last = quotes[quotes.length - 1].observed_at;
  const extent = [Date.parse(first), Date.parse(last)] as const;
  const pageCount = Math.ceil(quotes.length / quotesPerPage);
  const lineName = market === "spread" ? "Home spread" : "Points total";
  const sides = market === "total" ? ["Over", "Under"] : ["Home", "Away"];
  const point = (row: Quote, value: number): Point => ({ time: Date.parse(row.observed_at), observedAt: row.observed_at, value });
  const linePoints = quotes.flatMap(row => row.handicap === null ? [] : [point(row, row.handicap)]);
  const priceQuotes = quotes.filter(row => row.handicap === selectedLine);

  return <>
    <dl className="replay-summary odds-summary">
      <div><dt>First observed</dt><dd>{timestampLabel(first)}</dd></div>
      <div><dt>Latest observed</dt><dd>{timestampLabel(last)}</dd></div>
      <div><dt>Quotes</dt><dd>{quotes.length.toLocaleString()}</dd></div>
      {lines.length > 0 && <div><dt>{lineName} range</dt><dd>{display(lines[0])} to {display(lines.at(-1))}</dd></div>}
    </dl>
    {linePoints.length > 0 && <OddsPlot label={lineName} extent={extent} series={[{ name: lineName, points: linePoints }]}/>}
    {lines.length > 1 && <div className="filters odds-controls"><label>Price chart points line<select className="control" value={selectedLine ?? ""}
      onChange={event => setSelectedLine(Number(event.target.value))}>
      {lines.map(line => <option value={line} key={line}>{display(line)}</option>)}
    </select></label></div>}
    <OddsPlot label="Decimal prices" extent={extent} series={[
      { name: sides[0], points: priceQuotes.map(row => point(row, row.decimal_home_or_over)) },
      { name: sides[1], points: priceQuotes.map(row => point(row, row.decimal_away_or_under)) },
    ]}/>
    {pageCount > 1 && <div className="inline-actions odds-pages">
      <button type="button" className="control" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous quotes</button>
      <span>Page {page + 1} of {pageCount}</span>
      <button type="button" className="control" disabled={page + 1 === pageCount} onClick={() => setPage(page + 1)}>Next quotes</button>
    </div>}
    <Table label="Pregame odds observations" onRow={onRecord}
      rows={quotes.slice(page * quotesPerPage, (page + 1) * quotesPerPage)}
      research={{ key: "replay:odds-history", title: "Pregame odds observations", source: `${book} · ${source}`, allRows: async () => quotes }}
      columns={[
        { field: "observed_at", label: "Observed at (ET)", cell: row => <time dateTime={String(row.observed_at)} title={String(row.observed_at)}>{quoteClock.format(new Date(String(row.observed_at)))}</time> },
        { field: "handicap", label: "Points line" },
        { field: "decimal_home_or_over", label: `${sides[0]} price` },
        { field: "decimal_away_or_under", label: `${sides[1]} price` },
        "phase",
      ]}/>
  </>;
}

function OddsPlot({ label, series, extent: [start, end] }: {
  label: string; series: Series[]; extent: readonly [number, number];
}) {
  const points = series.flatMap(item => item.points);
  const low = Math.min(...points.map(point => point.value));
  const high = Math.max(...points.map(point => point.value));
  const x = (time: number) => start === end ? 410 : 53 + 715 * (time - start) / (end - start);
  const y = (value: number) => low === high ? 76 : 131 - 110 * (value - low) / (high - low);
  const ticks = low === high ? [low] : [high, (low + high) / 2, low];

  return <figure className="odds-plot">
    <figcaption><strong>{label}</strong>{series.length > 1 && <span className="odds-legend">
      {series.map((item, index) => <span key={item.name} className={`odds-side-${index}`}>{item.name}</span>)}
    </span>}</figcaption>
    <svg viewBox="0 0 800 151" role="img" aria-label={`${label} by quote time`}>
      {ticks.map(tick => <g className="odds-grid" key={tick}>
        <line x1="47" x2="783" y1={y(tick)} y2={y(tick)}/>
        <text x="42" y={y(tick)} textAnchor="end" dominantBaseline="middle">{display(tick)}</text>
      </g>)}
      {series.map((item, index) => <g key={item.name} className={`odds-side-${index}`}>
        {item.points.map(point => <circle key={`${point.observedAt}/${point.value}`} cx={x(point.time)} cy={y(point.value)} r={index === 0 ? 3 : 5}>
          <title>{`${item.name} ${display(point.value)} at ${quoteClock.format(point.time)}`}</title>
        </circle>)}
      </g>)}
    </svg>
    <div className="odds-axis">
      <time dateTime={new Date(start).toISOString()}>{timestampLabel(new Date(start).toISOString())}</time>
      {start !== end && <time dateTime={new Date(end).toISOString()}>{timestampLabel(new Date(end).toISOString())}</time>}
    </div>
  </figure>;
}
