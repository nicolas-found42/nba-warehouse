import { ArrowDown, ArrowRight, ArrowUp, LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { type Row, display, href, pretty, str } from "./api";
import { historyLink, records } from "./records";
import { ResearchTableTools, useResearchColumns, type ResearchTableOptions } from "./research-output";

export function Pending({ text = "Reading the warehouse…" }: { text?: string }) {
  return <div className="notice" role="status"><LoaderCircle className="spin" size={18} />{text}</div>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice">{children}</div>;
}

export function ErrorBox({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return <div className="notice error" role="alert"><div><strong>Couldn’t load this view</strong><p>{text}</p></div>{onRetry && <button className="control" onClick={onRetry}>Try again</button>}</div>;
}

export function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={"panel " + className}><header className="panel-title"><h2>{title}</h2>{action}</header>{children}</section>;
}

export function RecordsLink({ relation, column = "", value = "", children }: { relation: string; column?: string; value?: string; children?: ReactNode }) {
  return <a className="record-link" href={historyLink(relation,column,value)} title={records[relation]?.title}>
    {children ?? "See more"} <ArrowRight size={13} />
  </a>;
}

type Column = string | { field: string; label?: string; cell?: (row: Row) => ReactNode };

export function Table({ rows, columns, onRow, label, sort, research }: { rows: Row[]; columns?: Column[]; onRow?: (row: Row) => void; label?: string; sort?: { field:string; descending:boolean; onChange:(field:string)=>void }; research?: ResearchTableOptions }) {
  const available = (columns ?? Object.keys(rows[0] ?? {})).map(column => typeof column === "string" ? { field: column } : column);
  const { visible: schema, setColumns } = useResearchColumns(available, research);
  return <>
    {research && available.length > 0 && <ResearchTableTools rows={rows} columns={available} visible={schema} options={research} setColumns={setColumns}/>}
    {!rows.length ? <Notice>No records are available for this selection.</Notice> : <div className="table-scroll">
    <table aria-label={label}>
      <thead><tr>{schema.map(column => <th key={column.field} scope="col" aria-sort={sort?.field===column.field ? sort.descending?"descending":"ascending":undefined}>
          {sort ? <button className="sort-button" onClick={()=>sort.onChange(column.field)}>{column.label ?? pretty(column.field)}
            {sort.field === column.field && (sort.descending ? <ArrowDown size={11}/> : <ArrowUp size={11}/>)}</button> : column.label ?? pretty(column.field)}
        </th>)}{onRow && <th scope="col"><span className="sr-only">Details</span></th>}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={[str(row, "game_id"), str(row, "person_id"), index].join("-")}>
        {schema.map(column => <td key={column.field}>{column.cell ? column.cell(row) : display(row[column.field])}</td>)}
        {onRow && <td><button className="bare-button" aria-label={"Details for row " + (index + 1)} onClick={() => onRow(row)}><ArrowRight size={14} /></button></td>}
      </tr>)}</tbody>
    </table>
    </div>}
  </>;
}

export function RecordDrawer({ row, onClose, fields }: { row: Row; onClose: () => void; fields?: string[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="drawer" ref={dialog} onCancel={onClose}>
    <header className="drawer-header"><h2>Full details</h2><button className="control" onClick={onClose}>Close</button></header>
    <dl className="fields">
      {(fields ?? Object.keys(row)).map(field => <div key={field}><dt>{pretty(field)}</dt>
        <dd><DetailValue value={row[field]}/></dd></div>)}
    </dl>
  </dialog>;
}

function DetailValue({value}:{value:unknown}) {
  if (Array.isArray(value)) return <ul className="value-list">{value.map((entry,index)=><li key={index}><DetailValue value={entry}/></li>)}</ul>;
  if (value && typeof value==="object") {
    return <dl className="nested-values">{Object.entries(value).map(([key,entry])=><div key={key}><dt>{pretty(key)}</dt><dd><DetailValue value={entry}/></dd></div>)}</dl>;
  }
  return <>{display(value)}</>;
}

export function PersonLink({ row, field = "person_id", name = "display_name" }: { row: Row; field?: string; name?: string }) {
  const id = str(row, field);
  const label = str(row, name, id ? "Person " + id : "Unresolved");
  return id ? <a className="text-link" href={href("person", id)}>{label}</a> : <>{label}</>;
}

export function TeamLink({ row, field = "team_id", name = "team_name" }: { row: Row; field?: string; name?: string }) {
  const id = str(row, field);
  const label = str(row, name, id ? "Team " + id : "Unresolved");
  return id ? <a className="text-link" href={href("team", id)}>{label}</a> : <>{label}</>;
}
