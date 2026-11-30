import { Download, FolderOpen, Link, SlidersHorizontal } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { pretty, type Release, type Row } from "./api";
import { copyAtlasView, downloadAtlasFile } from "./output-files";
import { outputCsv, outputHtml, outputMarkdown, outputXlsx, type OutputColumn, type OutputMetadata, type OutputTable } from "./output-formats";
import {
  makePortableView, maxPortableFileSize, parseViewInput, queryDescription, readResearchPresets,
  routeKind, routeLayouts, viewReleaseChanged, writeResearchPresets, type ResearchPreset,
} from "./output-views";

export { researchDefaultHref } from "./output-views";

type OutputContext = {
  release?: Release;
  hideScores?: boolean;
  layouts: Map<string, string[]>;
};
const Context = createContext<OutputContext | undefined>(undefined);

export function ResearchOutputProvider({ release, hideScores, children }: { release?: Release; hideScores?: boolean; children: ReactNode }) {
  const [layouts] = useState(() => new Map<string, string[]>());
  return <Context.Provider value={{ release, hideScores, layouts }}>{children}</Context.Provider>;
}

function ResearchDrawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="drawer" ref={dialog} onCancel={close} aria-label={title}>
    <header className="drawer-header"><h2>{title}</h2><button className="control" type="button" onClick={close}>Close</button></header>
    <div className="modal-content">{children}</div>
  </dialog>;
}

function OutputStatus({ status }: { status: string }) {
  return status ? <p className="panel-caption" role="status">{status}</p> : null;
}

export function ResearchTools({ route }: { route: string }) {
  const context = useContext(Context);
  const [open, setOpen] = useState(false);
  const changed = viewReleaseChanged(route, context?.release);
  return <>
    <button type="button" className="bare-button" aria-label="Research views" title="Research views" onClick={() => setOpen(true)}><FolderOpen size={16}/></button>
    {changed && <span className="caption" role="status" title="This view is running on a different warehouse release.">Release changed</span>}
    {open && <ResearchViews route={route} close={() => setOpen(false)}/>}
  </>;
}

function ResearchViews({ route, close }: { route: string; close: () => void }) {
  const context = useContext(Context);
  const [presets, setPresets] = useState(readResearchPresets);
  const [name, setName] = useState("");
  const [portable, setPortable] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<string>();
  const [editedName, setEditedName] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const capture = (title?: string) => {
    const address = window.location.hash || route;
    const view = routeKind(address);
    const heading = context?.hideScores && ["game", "scoreboard"].includes(view) ? "Game view" : document.querySelector("main h1")?.textContent;
    return makePortableView(address, (title || heading || "Atlas view").trim().replace(/\s+/g, " ").slice(0, 180),
      Object.fromEntries(context?.layouts ?? []), context?.release);
  };
  function save(next: ResearchPreset[], message: string) {
    writeResearchPresets(next);
    setPresets(next);
    setStatus(message);
  }
  function apply(address: string) {
    window.location.hash = address;
    close();
  }
  function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const view = capture(name);
      save([{ id: crypto.randomUUID(), view, defaultForView: false }, ...presets], `Saved ${view.title}.`);
      setName("");
    } catch (error) { setStatus(String(error)); }
  }
  function change(preset: ResearchPreset, next: ResearchPreset, message: string) {
    try {
      save(presets.map(item => item.id === preset.id ? next :
        next.defaultForView && routeKind(item.view.route) === routeKind(next.view.route) ? { ...item, defaultForView: false } : item), message);
    } catch (error) { setStatus(String(error)); }
  }
  function remove(preset: ResearchPreset) {
    try {
      save(presets.filter(item => item.id !== preset.id), `Removed ${preset.view.title}.`);
    } catch (error) { setStatus(String(error)); }
  }
  async function copy() {
    try {
      const view = capture();
      setPortable(view.route);
      await copyAtlasView(view.route);
      setStatus("View link copied.");
    } catch (error) { setStatus(`Could not copy the view link. ${String(error)}`); }
  }
  async function download() {
    try {
      const view = capture();
      const file = await downloadAtlasFile(`${view.title}-atlas-view`, "json", JSON.stringify(view, null, 2));
      setStatus(`Saved ${file}.`);
    } catch (error) { setStatus(String(error)); }
  }
  function openInput(event: FormEvent) {
    event.preventDefault();
    try { apply(parseViewInput(portable).route); } catch (error) { setStatus(String(error)); }
  }
  async function openFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > maxPortableFileSize) throw new Error("The Atlas view file is too large.");
      apply(parseViewInput(await file.text()).route);
    } catch (error) { setStatus(String(error)); }
  }
  return <ResearchDrawer title="Research views" close={close}>
    <div className="inline-actions">
      <button className="control" type="button" onClick={() => void copy()}><Link size={14}/> Copy view link</button>
      <button className="control" type="button" onClick={() => void download()}><Download size={14}/> Download view</button>
      <button className="control" type="button" onClick={() => fileInput.current?.click()}>Open view file</button>
      <input ref={fileInput} hidden type="file" accept=".json,application/json" onChange={event => {
        void openFile(event.currentTarget.files?.[0]);
        event.currentTarget.value = "";
      }}/>
    </div>
    <form className="filters" onSubmit={openInput}>
      <label>View link<input className="control" value={portable} onChange={event => setPortable(event.target.value)} maxLength={maxPortableFileSize} /></label>
      <button className="control" disabled={!portable.trim()}>Open link</button>
    </form>
    <h3>Saved presets</h3>
    <form className="filters" onSubmit={add}>
      <label>Preset name<input className="control" value={name} onChange={event => setName(event.target.value)} maxLength={180} required/></label>
      <button className="control primary" disabled={!name.trim()}>Save current view</button>
    </form>
    {presets.length ? <ul className="value-list">{presets.map(preset => <li key={preset.id}>
      {editing === preset.id ? <form className="filters" onSubmit={event => {
        event.preventDefault();
        if (!editedName.trim()) return;
        change(preset, { ...preset, view: { ...preset.view, title: editedName.trim().replace(/\s+/g, " ") } }, "Preset renamed.");
        setEditing(undefined);
      }}><label>New preset name<input className="control" value={editedName} onChange={event => setEditedName(event.target.value)} maxLength={180} required/></label>
        <button className="control">Save name</button>
        <button className="control" type="button" onClick={() => setEditing(undefined)}>Cancel</button>
      </form> : <>
        <button className="text-link bare-button" type="button" onClick={() => apply(preset.view.route)}>{preset.view.title}</button>
        {preset.defaultForView && <span className="caption"> Default for {routeKind(preset.view.route)}</span>}
        <div className="inline-actions">
          <button className="control" type="button" onClick={() => { setEditing(preset.id); setEditedName(preset.view.title); }}>Rename</button>
          {routeKind(route) === routeKind(preset.view.route) && <button className="control" type="button" onClick={() => {
            try { change(preset, { ...preset, view: capture(preset.view.title) }, "Preset updated."); } catch (error) { setStatus(String(error)); }
          }}>Update from current view</button>}
          <button className="control" type="button" onClick={() => change(preset, { ...preset, defaultForView: !preset.defaultForView },
            preset.defaultForView ? "Removed the default." : "Set as the default.")}>{preset.defaultForView ? "Remove default" : "Set as default"}</button>
          <button className="control" type="button" onClick={() => remove(preset)}>Delete</button>
        </div>
      </>}
    </li>)}</ul> : <p className="caption">No research presets saved.</p>}
    <OutputStatus status={status}/>
  </ResearchDrawer>;
}

export type ResearchTableOptions = {
  key: string;
  title: string;
  source?: string;
  preferred?: string[];
  allRows?: () => Promise<readonly Row[]> | readonly Row[];
  summary?: OutputMetadata;
  spoilerFields?: readonly string[];
  exportValue?: (row: Row, field: string) => unknown;
};
type LabeledColumn = { field: string; label?: string };

export async function collectOutputPages<T extends { rows: Row[]; more: boolean }>(fetchPage: (offset: number) => Promise<T>): Promise<Row[]> {
  const rows: Row[] = [];
  const maxRows = 10_000;
  for (;;) {
    const page = await fetchPage(rows.length);
    rows.push(...page.rows);
    if (rows.length > maxRows || rows.length === maxRows && page.more) {
      throw new Error(`This selection exceeds ${maxRows.toLocaleString()} rows. Narrow the filters or export the current page.`);
    }
    if (!page.more) return rows;
    if (!page.rows.length) throw new Error("The result stopped before all pages could be loaded.");
  }
}

const columnStorageKey = (key: string) => `atlas-columns-v1:${key}`;

function readLocalColumns(key?: string): string[] | undefined {
  if (!key) return;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(columnStorageKey(key)) ?? "null");
    if (Array.isArray(stored) && stored.every(field => typeof field === "string")) return stored;
  } catch { /* ignore unavailable storage */ }
}

export function useResearchColumns<T extends LabeledColumn>(columns: T[], options?: ResearchTableOptions) {
  const context = useContext(Context);
  const key = options?.key;
  const route = window.location.hash;
  const [changed, setChanged] = useState<{ key: string; route: string; fields?: string[] }>();
  const available = new Map(columns.map(column => [column.field, column]));
  const chosen = key && changed?.key === key && changed.route === route ? changed.fields :
    key ? routeLayouts(route)[key] ?? readLocalColumns(key) : undefined;
  const decide = (fields?: string[]) => [...new Set(fields)].flatMap(field => {
    const column = available.get(field);
    return column ? [column] : [];
  });
  const selection = chosen !== undefined ? decide(chosen) : [];
  const preferred = options?.preferred ? decide(options.preferred) : [];
  const visible = selection.length ? selection : preferred.length ? preferred : columns;
  const signature = JSON.stringify(visible.map(column => column.field));
  const layouts = context?.layouts;
  useEffect(() => {
    if (!key || !layouts) return;
    layouts.set(key, JSON.parse(signature) as string[]);
    return () => { layouts.delete(key); };
  }, [key, layouts, signature]);

  function setColumns(fields?: string[]) {
    if (!key) return;
    setChanged({ key, route, fields });
    if (fields) localStorage.setItem(columnStorageKey(key), JSON.stringify(fields));
    else localStorage.removeItem(columnStorageKey(key));
  }

  return { visible, setColumns };
}

export function ResearchTableTools({ rows, columns, visible, options, setColumns }: {
  rows: readonly Row[]; columns: LabeledColumn[]; visible: LabeledColumn[]; options: ResearchTableOptions;
  setColumns: (fields?: string[]) => void;
}) {
  const [drawer, setDrawer] = useState<"export" | "columns">();
  return <>
    <div className="inline-actions">
      <button className="control" type="button" onClick={() => setDrawer("columns")}><SlidersHorizontal size={14}/> Columns</button>
      <button className="control" type="button" disabled={!rows.length && !options.allRows} onClick={() => setDrawer("export")}><Download size={14}/> Export results</button>
    </div>
    {drawer === "columns" && <ColumnChooser columns={columns} visible={visible} setColumns={setColumns} close={() => setDrawer(undefined)}/>}
    {drawer === "export" && <ExportDrawer rows={rows} columns={visible} options={options} close={() => setDrawer(undefined)}/>}
  </>;
}

function ColumnChooser({ columns, visible, setColumns, close }: {
  columns: LabeledColumn[]; visible: LabeledColumn[]; setColumns: (fields?: string[]) => void; close: () => void;
}) {
  const [status, setStatus] = useState("");
  const fields = visible.map(column => column.field);
  const hidden = columns.filter(column => !fields.includes(column.field));
  function choose(next?: string[]) {
    try { setColumns(next); setStatus(""); } catch { setStatus("Columns changed for this session. Storage is unavailable."); }
  }
  function move(index: number, direction: -1 | 1) {
    const next = fields.slice();
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    choose(next);
  }
  return <ResearchDrawer title="Table columns" close={close}>
    <div className="inline-actions">
      <button className="control" type="button" onClick={() => choose(columns.map(column => column.field))}>Show every stat</button>
      <button className="control" type="button" onClick={() => choose()}>Restore default columns</button>
    </div>
    <h3>Visible columns</h3>
    <ol className="value-list">{visible.map((column, index) => {
      const label = column.label ?? pretty(column.field);
      return <li key={column.field}>
        <label><input type="checkbox" checked disabled={fields.length < 2} onChange={() => choose(fields.filter(field => field !== column.field))}/> {label}</label>
        <div className="inline-actions">
          <button className="control" type="button" aria-label={`Move ${label} up`} disabled={!index} onClick={() => move(index, -1)}>Move up</button>
          <button className="control" type="button" aria-label={`Move ${label} down`} disabled={index + 1 === fields.length} onClick={() => move(index, 1)}>Move down</button>
        </div>
      </li>;
    })}</ol>
    {hidden.length > 0 && <><h3>Hidden columns</h3><ul className="value-list">{hidden.map(column => <li key={column.field}>
      <label><input type="checkbox" checked={false} onChange={() => choose([...fields, column.field])}/> {column.label ?? pretty(column.field)}</label>
    </li>)}</ul></>}
    <OutputStatus status={status}/>
  </ResearchDrawer>;
}

const spoilerFields = /(?:^|_)(?:score|points|pts|ppg|winner|margin|plus_minus|result|final|wins|losses|record|outcome|won|lost)(?:_|$)/i;

function ExportDrawer({ rows, columns, options, close }: {
  rows: readonly Row[]; columns: LabeledColumn[]; options: ResearchTableOptions; close: () => void;
}) {
  const context = useContext(Context);
  const exportCols: OutputColumn[] = columns.map(column => ({ field: column.field, label: column.label ?? pretty(column.field) }))
    .filter(column => !context?.hideScores || !options.spoilerFields?.includes(column.field) &&
      !spoilerFields.test(column.field) && !spoilerFields.test(column.label.replace(/\W+/g, "_")));
  const [scope, setScope] = useState("page");
  const [selection, setSelection] = useState<number[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function exportAs(format: "csv" | "xlsx" | "html" | "md") {
    setBusy(true);
    setStatus("Preparing export…");
    try {
      const path = queryDescription(window.location.hash || "#seasons");
      const sourceRows = scope === "all" && options.allRows ? await options.allRows() :
        scope === "selected" ? rows.filter((_, index) => selection.includes(index)) : rows;
      const result = options.exportValue ? sourceRows.map(row => Object.fromEntries(exportCols.map(column =>
        [column.field, options.exportValue!(row, column.field)]))) : sourceRows;
      const metadata: OutputMetadata = [
        ["Source", options.source ?? "Basketball Atlas local warehouse"], ["View settings", path],
        ["Scope", scope === "all" ? "All filtered rows" : scope === "selected" ? "Selected rows on current page" : "Current page"],
        ["Rows", String(result.length)], ["Warehouse release (UTC)", context?.release?.source_modified ?? "Unavailable"],
        ["Created (UTC)", new Date().toISOString()],
      ];
      const output: OutputTable = { title: options.title, columns: exportCols, rows: result, metadata, summary: context?.hideScores ? undefined : options.summary };
      const encode = { csv: outputCsv, xlsx: outputXlsx, html: outputHtml, md: outputMarkdown };
      const name = await downloadAtlasFile(options.title, format, encode[format](output));
      setStatus(`Saved ${name}.`);
    } catch (error) { setStatus(String(error)); }
    finally { setBusy(false); }
  }
  const noData = !exportCols.length || scope === "selected" && !selection.length || scope === "page" && !rows.length;
  return <ResearchDrawer title="Export results" close={close}>
    <h3>{options.title}</h3>
    <div className="filters"><label>Rows to export<select className="control" value={scope} disabled={busy} onChange={event => setScope(event.target.value)}>
      <option value="page">Current page ({rows.length})</option>
      <option value="selected" disabled={!rows.length}>Select rows on this page</option>
      {options.allRows && <option value="all">All filtered rows</option>}
    </select></label></div>
    <p className="caption">{exportCols.length} visible columns will be exported.{columns.length !== exportCols.length ? " Score fields are hidden." : ""}</p>
    {scope === "selected" && <ol className="value-list">{rows.map((row, index) => {
      const firstField = exportCols[0]?.field;
      const value = firstField ? options.exportValue ? options.exportValue(row, firstField) : row[firstField] : undefined;
      const description = typeof value === "string" || typeof value === "number" ? ` · ${String(value).slice(0, 80)}` : "";
      return <li key={index}><label><input type="checkbox" checked={selection.includes(index)} disabled={busy} onChange={event => {
        setSelection(event.target.checked ? [...selection, index] : selection.filter(item => item !== index));
      }}/> Row {index + 1}{description}</label></li>;
    })}</ol>}
    <div className="inline-actions">
      <button className="control" disabled={busy || noData} type="button" onClick={() => void exportAs("csv")}>Download CSV</button>
      <button className="control" disabled={busy || noData} type="button" onClick={() => void exportAs("xlsx")}>Download Excel</button>
      <button className="control" disabled={busy || noData} type="button" onClick={() => void exportAs("html")}>Download HTML</button>
      <button className="control" disabled={busy || noData} type="button" onClick={() => void exportAs("md")}>Download Markdown</button>
    </div>
    <OutputStatus status={status}/>
  </ResearchDrawer>;
}
