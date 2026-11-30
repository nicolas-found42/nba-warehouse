import { strToU8, zipSync } from "fflate";
import type { Row } from "./api";

export type OutputColumn = { field: string; label: string };
export type OutputMetadata = readonly [name: string, value: string][];
export type OutputTable = {
  title: string;
  columns: readonly OutputColumn[];
  rows: readonly Row[];
  metadata: OutputMetadata;
  summary?: OutputMetadata;
};

function valueText(value: unknown): string {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function csvField(value: unknown): string {
  if (value == null) return "";
  let text = valueText(value);
  if (typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/.test(text) && !/^-\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) {
    text = `'${text}`;
  }
  return text === "" || /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function outputCsv({ columns, rows }: OutputTable): string {
  const header = columns.map(column => csvField(column.label)).join(",");
  const records = rows.map(row => columns.map(column => csvField(row[column.field])).join(","));
  return [header, ...records].join("\r\n") + "\r\n";
}

export function outputMarkdown({ title, columns, rows, metadata, summary }: OutputTable): string {
  const escape = (value: unknown) => valueText(value).replace(/\r\n?|\n/g, " ")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/[\\|`*_\[\]~]/g, "\\$&");
  const line = (values: readonly unknown[]) => "| " + values.map(escape).join(" | ") + " |";
  const notes = [...metadata,...(summary ?? [])].map(([label,value]) => `- **${escape(label)}** ${escape(value)}`);
  return [
    `# ${escape(title)}`, "",
    line(columns.map(column => column.label)), line(columns.map(() => "---")),
    ...rows.map(row => line(columns.map(column => row[column.field]))), "",
    ...notes, "",
  ].join("\n");
}

function escapeMarkup(value: unknown): string {
  return valueText(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]!);
}

export function outputHtml({ title, columns, rows, metadata, summary }: OutputTable): string {
  const details = (values: OutputMetadata) => values.map(([name, value]) => `<div><dt>${escapeMarkup(name)}</dt><dd>${escapeMarkup(value)}</dd></div>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeMarkup(title)} | Basketball Atlas</title>
<style>
body{max-width:75rem;margin:2rem auto;padding:0 1rem;color:#251c13;font:1rem/1.5 system-ui,sans-serif}
h1{font-size:2rem;line-height:1.15;margin-bottom:0.5rem}
button{font:inherit;padding:.35rem .65rem;background:white;border:1px solid #705841;border-radius:.25rem;cursor:pointer}
dl{margin:1rem 0}dl div{display:grid;grid-template-columns:minmax(7rem,12rem) 1fr;gap:1rem}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}
.table-scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{border:1px solid #c6b8aa;padding:.25rem .5rem;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#f3ede5}tbody tr:nth-child(even){background:#faf7f4}
@media print{body{max-width:none;margin:0;padding:0;font-size:9pt;color:black}button{display:none}.table-scroll{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}h2{break-after:avoid}}
</style>
</head>
<body>
<p>Basketball Atlas</p>
<h1>${escapeMarkup(title)}</h1>
<button type="button" onclick="window.print()">Print or save as PDF</button>
<dl>${details(metadata)}</dl>
${summary?.length ? `<h2>Summary</h2><dl>${details(summary)}</dl>` : ""}
<div class="table-scroll">
<table><caption>${rows.length.toLocaleString("en-US")} rows</caption><thead><tr>${columns.map(column => `<th scope="col">${escapeMarkup(column.label)}</th>`).join("")}</tr></thead>
<tbody>${rows.map(row => `<tr>${columns.map(column => `<td>${escapeMarkup(row[column.field])}</td>`).join("")}</tr>`).join("\n")}</tbody></table>
</div>
</body>
</html>`;
}

const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const spreadsheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
const officeRelationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function excelColumn(index: number): string {
  let label = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

function worksheet(rows: readonly (readonly unknown[])[]): string {
  const columnNames = (rows[0] ?? []).map((_, index) => excelColumn(index));
  const content = rows.map((row, index) => {
    const number = index + 1;
    const cells = row.map((value, column) => {
      if (value == null) return "";
      const cell = `${columnNames[column]}${number}`;
      if (typeof value === "number" && Number.isFinite(value)) return `<c r="${cell}" t="n"><v>${value}</v></c>`;
      if (typeof value === "boolean") return `<c r="${cell}" t="b"><v>${value ? 1 : 0}</v></c>`;
      const text = valueText(value);
      if (text.length > 32_767) throw new Error("A value exceeds Excel’s cell length limit. Use CSV or HTML for the full text.");
      const raw = text.replace(/_x([0-9a-f]{4})_/gi, "_x005F_x$1_");
      const normalized = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, character => `_x${character.charCodeAt(0).toString(16).padStart(4, "0")}_`);
      return `<c r="${cell}" t="inlineStr"><is><t xml:space="preserve">${escapeMarkup(normalized).replaceAll("\r", "&#13;")}</t></is></c>`;
    }).join("");
    return `<row r="${number}">${cells}</row>`;
  }).join("");
  return `${xmlHeader}<worksheet xmlns="${spreadsheetNamespace}"><sheetData>${content}</sheetData></worksheet>`;
}

export function outputXlsx({ title, columns, rows, metadata, summary }: OutputTable): ArrayBuffer {
  const values = rows.map(row => columns.map(({ field }) => {
    const value = row[field];
    return value != null && /(?:^|_)id$/.test(field) ? valueText(value) : value;
  }));
  const xml = {
    "[Content_Types].xml": `${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `${xmlHeader}<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${officeRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${xmlHeader}<workbook xmlns="${spreadsheetNamespace}" xmlns:r="${officeRelationships}"><sheets><sheet name="Results" sheetId="1" r:id="rId1"/><sheet name="Metadata" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${xmlHeader}<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${officeRelationships}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${officeRelationships}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": worksheet([columns.map(column => column.label), ...values]),
    "xl/worksheets/sheet2.xml": worksheet([["Field", "Value"], ["Title", title], ...metadata, ...(summary ?? [])]),
  };
  const bytes = zipSync(Object.fromEntries(Object.entries(xml).map(([name, content]) => [name, strToU8(content)])));
  return Uint8Array.from(bytes).buffer;
}
