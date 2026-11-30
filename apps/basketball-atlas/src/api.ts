import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export type Row = Record<string, unknown>;
export type Request = { action: string; [key: string]: unknown };
export type Release = { generation: string; mode: string; source_path: string; source_modified: string };

declare global {
  interface Window {
    __atlasHeadless?: (request: Request) => Promise<unknown>;
  }
}

export function request<T>(input: Request): Promise<T> {
  if (import.meta.env.DEV && window.__atlasHeadless) {
    return window.__atlasHeadless(input) as Promise<T>;
  }
  return invoke<T>("atlas", { request: input });
}

export function useQuery<T>(input: Request | null, generation?: string): { data?: T; error?: string } {
  const signature = input ? JSON.stringify({ ...input, generation }) : "";
  const [state, setState] = useState<{ signature: string; data?: T; error?: string }>({ signature: "" });
  useEffect(() => {
    if (!signature) return;
    let live = true;
    request<T>(JSON.parse(signature))
      .then(data => { if (live) setState({ signature, data }); })
      .catch(error => { if (live) setState({ signature, error: String(error) }); });
    return () => { live = false; };
  }, [signature]);
  return state.signature === signature ? state : {};
}

export const str = (row: Row | undefined, key: string, fallback = ""): string => {
  const value = row?.[key];
  return value == null ? fallback : String(value);
};

export const num = (row: Row | undefined, key: string): number | null => {
  const value = row?.[key];
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function display(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  const labels:Record<string,string> = {
    nba_shot_chart:"NBA shot chart", espn_pbp:"ESPN play-by-play", nba_pbp:"NBA play supplement",
    nba_official_pdf:"Official NBA report", nba_initial_schedule_release:"Initial NBA schedule",
    nba_schedule_mirror:"NBA schedule capture", missing_recoverable:"Awaiting a source", source_unavailable:"Source unavailable",
    not_tracked:"Not tracked", not_applicable:"Does not apply", player_unresolved:"Player match unavailable",
    team_notice:"Team notice", ambiguous_zero:"Uncertain coordinates", not_normalized:"Source coordinates only",
    unlinked:"Unlinked", reported:"Reported", bfref_box:"Basketball Reference box score",
    game_dates_only:"Observed game dates", transaction_start_game_end:"Move date to last observed game",
    game_start_transaction_end:"First observed game to move date", transactions_both_ends:"Reported move dates",
  };
  if (typeof value==="string" && labels[value]) return labels[value];
  if (typeof value === "number" && !Number.isInteger(value)) {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
  }
  return String(value);
}

export function pretty(field: string): string {
  const basketballTerms: Record<string,string> = {
    game_id:"Game number", person_id:"Player number", team_id:"Team number", official_id:"Referee number",
    arena_id:"Venue number", league_era:"League", season_year:"Season", season_end_year:"Season ending",
    in_time_real:"Entry time (seconds)", out_time_real:"Exit time (seconds)", source_key:"Source identifier",
    role:"Role", is_overtime:"Went to overtime", box_source:"Box score source", stats:"Tracking stats",
    attempt_source:"Attempt source", resolution_status:"Name match", is_current:"Current name",
  };
  if (basketballTerms[field]) return basketballTerms[field];
  const sports: Record<string,string> = { fg3m:"3PM", fg3a:"3PA", fg3_pct:"3P%", fg_pct:"FG%", ft_pct:"FT%", num_minutes:"MIN", minutes_text:"MIN", participation_status:"Participation", ppg:"PTS/G", apg:"AST/G", rpg:"REB/G" };
  if (sports[field]) return sports[field];
  if (/^[a-z]{1,3}$/.test(field)) return field.toUpperCase();
  return field.replaceAll("_", " ").replace(/^./, char => char.toUpperCase());
}

export function dateLabel(value: string, compact = false): string {
  const date = new Date(value.substring(0, 10) + "T12:00:00Z");
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-US", { month: compact ? "short" : "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export function timestampLabel(value: string): string {
  const date = new Date(value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  if (Number.isNaN(date.valueOf())) return value || "—";
  return new Intl.DateTimeFormat("en-US", {
    month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",
    timeZone:"America/New_York",timeZoneName:"short",
  }).format(date);
}

export function href(view: string, id?: string, parameters?: Record<string, string>): string {
  const query = new URLSearchParams(parameters).toString();
  return "#" + view + (id ? "/" + encodeURIComponent(id) : "") + (query ? "?" + query : "");
}
