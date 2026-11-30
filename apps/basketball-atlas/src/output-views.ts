import type { Release } from "./api";

const viewKinds = new Set([
  "seasons", "scoreboard", "game", "research", "finder", "competition-finder", "event-finder", "lineups", "shooting", "postseason", "front-office",
  "history", "workbench", "replay", "directory", "person", "team", "venue", "official", "transaction",
]);
const savedPresetsKey = "atlas-presets-v1";
const maxRouteLength = 16_000;
export const maxPortableFileSize = 32_000;
export const presetsChanged = "atlas-presets";
const layoutParameter = "_atlasColumns";
const releaseParameter = "_atlasRelease";
type Layouts = Record<string, string[]>;

export type PortableView = { kind: "basketball-atlas-view"; version: 1; route: string; title: string };
export type ResearchPreset = { id: string; view: PortableView; defaultForView: boolean };

function routeParts(route: string): [path: string, query: URLSearchParams] {
  const delimiter = route.indexOf("?");
  const path = delimiter < 0 ? route : route.slice(0, delimiter);
  return [path, new URLSearchParams(delimiter < 0 ? "" : route.slice(delimiter + 1))];
}

function joinRoute(path: string, parameters: URLSearchParams): string {
  return parameters.size ? `${path}?${parameters.toString()}` : path;
}

export function routeKind(route: string): string {
  return routeParts(route)[0].slice(1).split("/")[0];
}

function validAtlasRoute(route: string): boolean {
  if (route.length > maxRouteLength || /[\u0000-\u0020\u007f]/.test(route)) return false;
  const [path, query] = routeParts(route);
  if (!/^#[a-z][a-z0-9-]*(?:\/[^/#?]+)?$/.test(path) || !viewKinds.has(routeKind(route))) return false;
  try {
    decodeURIComponent(path);
  } catch {
    return false;
  }
  return [...query].every(([key, value]) => /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(key) && !/[\u0000-\u001f\u007f]/.test(value));
}

export function routeLayouts(route: string): Layouts {
  const encoded = routeParts(route)[1].get(layoutParameter);
  if (!encoded) return {};
  try {
    const value: unknown = JSON.parse(encoded);
    if (value == null || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([key, columns]) =>
      /^[a-z0-9:_-]{1,100}$/i.test(key) && Array.isArray(columns) && columns.length <= 200 &&
        columns.every((column: unknown) => typeof column === "string" && column.length > 0 && column.length <= 100)
        ? [[key, columns]] : [],
    ));
  } catch {
    return {};
  }
}

export function viewReleaseChanged(route: string, release?: Release): boolean {
  const saved = routeParts(route)[1].get(releaseParameter);
  return !!release && !!saved && saved !== release.generation;
}

export function queryDescription(route: string): string {
  const [path, query] = routeParts(route);
  query.delete(layoutParameter);
  query.delete(releaseParameter);
  return joinRoute(path, query);
}

export function makePortableView(route: string, title: string, layouts: Layouts, release?: Release): PortableView {
  const [path, parameters] = routeParts(route);
  if (Object.keys(layouts).length) parameters.set(layoutParameter, JSON.stringify(layouts));
  if (release) parameters.set(releaseParameter, release.generation);
  return parsePortableView({ kind: "basketball-atlas-view", version: 1, route: joinRoute(path, parameters), title });
}

export function parsePortableView(value: unknown): PortableView {
  if (value == null || typeof value !== "object") throw new Error("This is not an Atlas view.");
  const { kind, version, route, title } = value as Partial<PortableView>;
  if (kind !== "basketball-atlas-view" || version !== 1) throw new Error("This Atlas view version is unsupported.");
  if (typeof route !== "string" || !validAtlasRoute(route)) throw new Error("The file does not identify a supported Atlas view.");
  if (typeof title !== "string" || !title.trim() || title.length > 180 || /[\u0000-\u001f\u007f]/.test(title)) {
    throw new Error("An Atlas view needs a valid title of up to 180 characters.");
  }
  return { kind, version, route, title: title.trim() };
}

export function parseViewInput(text: string): PortableView {
  const value = text.trim();
  if (value.length > maxPortableFileSize) throw new Error("The Atlas view is too large.");
  if (value.startsWith("#")) return parsePortableView({ kind: "basketball-atlas-view", version: 1, route: value, title: "Atlas view" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Choose an Atlas view file or enter a copied view link beginning with #.");
  }
  return parsePortableView(parsed);
}

export function readResearchPresets(): ResearchPreset[] {
  try {
    const records: unknown = JSON.parse(localStorage.getItem(savedPresetsKey) ?? "[]");
    if (!Array.isArray(records)) return [];
    return records.flatMap(record => {
      try {
        if (typeof record?.id !== "string") return [];
        return [{ id: record.id, view: parsePortableView(record.view), defaultForView: record.defaultForView === true }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function writeResearchPresets(presets: ResearchPreset[]): void {
  localStorage.setItem(savedPresetsKey, JSON.stringify(presets));
  window.dispatchEvent(new Event(presetsChanged));
}

export function researchDefaultHref(view: string): string | undefined {
  return readResearchPresets().find(preset => preset.defaultForView && routeKind(preset.view.route) === view)?.view.route;
}
