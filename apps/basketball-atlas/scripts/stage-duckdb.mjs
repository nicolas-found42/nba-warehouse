import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = process.env.TAURI_ENV_TARGET_TRIPLE ||
  (process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin");
const builds = process.env.CARGO_TARGET_DIR || join(root, "src-tauri", "target");
const library = "libduckdb.dylib";
const staged = join(root, "src-tauri", "vendor");
await mkdir(staged, { recursive: true });
await copyFile(
  join(builds, "duckdb-download", target, "v2.0.0", library),
  join(staged, library),
);
