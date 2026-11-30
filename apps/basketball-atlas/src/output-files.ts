import { invoke, isTauri } from "@tauri-apps/api/core";

export type AtlasFileExtension = "csv" | "xlsx" | "html" | "json" | "ics" | "md";

const mimeTypes: Record<AtlasFileExtension, string> = {
  csv: "text/csv;charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  html: "text/html;charset=utf-8",
  json: "application/json;charset=utf-8",
  ics: "text/calendar;charset=utf-8",
  md: "text/markdown;charset=utf-8",
};

export async function downloadAtlasFile(stem: string, extension: AtlasFileExtension, data: BlobPart): Promise<string> {
  const slug = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "basketball-atlas";
  const blob = new Blob([data], { type: mimeTypes[extension] });
  if (blob.size > 32 * 1024 * 1024) throw new Error("This export exceeds 32 MB. Choose fewer rows or columns.");
  if (isTauri()) {
    const name = await invoke<string>("save_atlas_export", await blob.arrayBuffer(), {
      headers: { "x-atlas-stem": slug, "x-atlas-format": extension },
    });
    return `Downloads/${name}`;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return link.download;
}

export async function copyAtlasView(route: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(route);
  } catch (error) {
    if (!isTauri()) throw error;
    await invoke("copy_atlas_view", { route });
  }
}
