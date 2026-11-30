import { useSyncExternalStore } from "react";

export type FollowKind = "league" | "team" | "player" | "game";
export type AlertKind = "tip" | "final" | "availability";
export type Follow = { kind: FollowKind; id: string; label: string; alerts: Partial<Record<AlertKind, boolean>> };
export type ScoreAlert = { key: string; kind: AlertKind; at: string; gameId: string; matchup: string; delivery: "pending" | "submitted" | "inbox" };
export type AlertObservation = { finals: string[]; availability: Record<string, string>; through: string };

type ScorePreferences = {
  hideScores: boolean;
  live: boolean;
  following: Follow[];
  alerts: Record<AlertKind, boolean>;
  inbox: ScoreAlert[];
  delivered: string[];
  observation?: AlertObservation;
};

const storageKey = "atlas-score-preferences";
const followKinds: FollowKind[] = ["league", "team", "player", "game"];
const defaultPreferences: ScorePreferences = {
  hideScores: false, live: false, following: [],
  alerts: { tip: false, final: false, availability: false }, inbox: [], delivered: [],
};

function loadPreferences(): ScorePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<ScorePreferences> | null;
    if (!saved || typeof saved !== "object") return defaultPreferences;
    const following = Array.isArray(saved.following) ? saved.following.filter(item =>
      item && followKinds.includes(item.kind) && typeof item.id === "string" && typeof item.label === "string") : [];
    return {
      ...defaultPreferences, hideScores: saved.hideScores === true, live: saved.live === true,
      following: following.map(item => ({ ...item, alerts: item.alerts ?? {} })),
      alerts: { tip: saved.alerts?.tip === true, final: saved.alerts?.final === true, availability: saved.alerts?.availability === true },
      inbox: Array.isArray(saved.inbox) ? saved.inbox.filter(item => item && typeof item.key === "string" && typeof item.at === "string") : [],
      delivered: Array.isArray(saved.delivered) ? saved.delivered.filter(key => typeof key === "string") : [],
      observation: Array.isArray(saved.observation?.finals) && saved.observation.availability && typeof saved.observation.through === "string"
        ? saved.observation : undefined,
    };
  } catch {
    return defaultPreferences;
  }
}

let preferences = loadPreferences();
let revealedSnapshot = new Set<string>();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", event => {
    if (event.key !== storageKey) return;
    const next = loadPreferences();
    if (preferences.hideScores !== next.hideScores) revealedSnapshot = new Set();
    preferences = next;
    notify();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getScorePreferences = () => preferences;

export function updateScorePreferences(mutator: (previous: ScorePreferences) => ScorePreferences) {
  const next = mutator(preferences);
  if (next === preferences) return;
  if (next.hideScores !== preferences.hideScores) revealedSnapshot = new Set();
  preferences = next;
  try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* use the active session */ }
  notify();
}

export function useScorePreferences() {
  return useSyncExternalStore(subscribe, getScorePreferences);
}

export function useSpoilerControl() {
  const { hideScores } = useScorePreferences();
  const revealed = useSyncExternalStore(subscribe, () => revealedSnapshot);
  return {
    hideScores,
    setHideScores: (value: boolean) => updateScorePreferences(previous => ({ ...previous, hideScores: value })),
    hidden: (gameId?: string) => hideScores && (!gameId || !revealed.has(gameId)),
    revealGame: (gameId: string) => {
      revealedSnapshot = new Set([...revealedSnapshot, gameId]);
      notify();
    },
  };
}

export const followKey = (kind: FollowKind, id: string) => `${kind}:${id}`;

export function toggleFollow(kind: FollowKind, id: string, label: string) {
  updateScorePreferences(previous => {
    const same = (item: Follow) => item.kind === kind && item.id === id;
    if (previous.following.some(same)) return { ...previous, following: previous.following.filter(item => !same(item)) };
    if (previous.following.filter(item => item.kind === kind).length >= 500) return previous;
    return { ...previous, following: [...previous.following, { kind, id, label, alerts: {} }] };
  });
}

export function followFilters(items: Follow[]) {
  return {
    leagues: items.filter(item => item.kind === "league").map(item => item.id),
    teams: items.filter(item => item.kind === "team").map(item => item.id),
    players: items.filter(item => item.kind === "player").map(item => item.id),
    games: items.filter(item => item.kind === "game").map(item => item.id),
  };
}
