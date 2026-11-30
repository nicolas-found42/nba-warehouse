import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { href, str, timestampLabel, useQuery, type Row } from "./api";
import {
  followFilters, followKey, getScorePreferences, updateScorePreferences, useScorePreferences,
  type AlertKind, type AlertObservation, type Follow, type ScoreAlert,
} from "./score-preferences";
import { Notice, Panel } from "./ui";

const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export function easternDate(date = new Date()) {
  const parts = clock.formatToParts(date);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}

export function addDates(date: string, days: number) {
  const value = Date.parse(`${date}T12:00:00Z`);
  return new Date(value + days * 86_400_000).toISOString().slice(0, 10);
}

const alertLabels: Record<AlertKind, string> = {
  tip: "Tip in 15 minutes",
  final: "Published final",
  availability: "Availability update",
};

type AlertData = { games: Row[]; availability: Row[]; freshness?: Row };
type Preferences = ReturnType<typeof getScorePreferences>;

function fixtureName(row: Row) {
  return `${str(row, "away_name")} at ${str(row, "home_name")}`;
}

function activeRule(kind: AlertKind, matches: string[], items: Follow[]) {
  return items.some(item => matches.includes(followKey(item.kind, item.id)) && item.alerts[kind] !== false);
}

export function calculateScoreAlerts(data: AlertData, preferences: Preferences, now: number) {
  const previous = preferences.observation;
  const alerts: ScoreAlert[] = [];
  const observation: AlertObservation = { finals: [], availability: {}, through: str(data.freshness, "completed_through") };
  const stamp = new Date(now).toISOString();
  const delivered = new Set(preferences.delivered);
  const games = new Map<string, Row>();
  const add = (kind: AlertKind, key: string, gameId: string, matchup: string) => {
    if (delivered.has(key)) return;
    delivered.add(key);
    alerts.push({ key, kind, gameId, matchup, at: stamp, delivery: "pending" });
  };

  for (const game of data.games) {
    const id = str(game, "game_id");
    if (!id) continue;
    games.set(id, game);
    const matched = Array.isArray(game.follow_entities) ? game.follow_entities.filter((key): key is string => typeof key === "string") : [];
    const status = str(game, "warehouse_status");
    const tipAt = str(game, "tipoff_at");
    const untilTip = Date.parse(tipAt) - now;
    const ageOfCapture = now - Date.parse(str(game, "fixture_observed_at"));
    if (preferences.alerts.tip && status === "scheduled" && untilTip > 0 && untilTip <= 15 * 60_000
      && ageOfCapture >= 0 && ageOfCapture < 48 * 60 * 60_000 && activeRule("tip", matched, preferences.following)) {
      add("tip", `tip:${id}:${tipAt}`, id, fixtureName(game));
    }
    if (status !== "final") continue;
    observation.finals.push(id);
    const firstResult = previous && !previous.finals.includes(id) && str(game, "game_date") >= previous.through;
    if (preferences.alerts.final && firstResult && activeRule("final", matched, preferences.following)) {
      add("final", `final:${id}`, id, fixtureName(game));
    }
  }

  for (const row of data.availability) {
    const id = str(row, "game_id"), player = str(row, "person_id"), team = str(row, "team_id");
    const personKey = `${id}:${team}:${player}`;
    const status = str(row, "status"), time = str(row, "report_time");
    const game = games.get(id);
    observation.availability[personKey] = `${status}:${time}`;
    const age = now - Date.parse(time);
    if (preferences.alerts.availability && previous && game && status && age >= 0 && age <= 36 * 60 * 60_000
      && previous.availability[personKey] !== observation.availability[personKey]
      && activeRule("availability", [`game:${id}`, `team:${team}`, `player:${player}`], preferences.following)) {
      add("availability", `availability:${personKey}:${status}:${time}`, id, fixtureName(game));
    }
  }
  return { observation, alerts };
}

export function useScoreAlertsEnabled() {
  const settings = useScorePreferences();
  return settings.following.length > 0 && Object.values(settings.alerts).some(Boolean);
}

export function useScoreAlerts(generation?: string) {
  const enabled = useScoreAlertsEnabled();
  const { following } = useScorePreferences();
  const [now, setNow] = useState(Date.now);
  const date = easternDate(new Date(now));
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  const data = useQuery<AlertData>(generation && enabled ? { action: "feature", area: "scoreboard", query: {
    kind: "alerts", date: addDates(date, -3), end: addDates(date, 2), follows: followFilters(following),
  } } : null, generation).data;
  useEffect(() => {
    if (!enabled || !data) return;
    const preferences = getScorePreferences();
    const { observation, alerts } = calculateScoreAlerts(data, preferences, now);
    if (!alerts.length && JSON.stringify(preferences.observation) === JSON.stringify(observation)) return;
    updateScorePreferences(previous => ({ ...previous, observation,
      inbox: [...alerts, ...previous.inbox].slice(0, 150),
      delivered: [...previous.delivered, ...alerts.map(alert => alert.key)].slice(-1_500),
    }));
    for (const alert of alerts) {
      const title = alert.kind === "final" && getScorePreferences().hideScores ? "Game update" : alertLabels[alert.kind];
      void invoke("atlas_notification", { title, body: alert.matchup })
        .then(() => markDelivery(alert.key, "submitted"), () => markDelivery(alert.key, "inbox"));
    }
  }, [enabled, data, now]);
}

function markDelivery(key: string, delivery: "submitted" | "inbox") {
  updateScorePreferences(previous => ({ ...previous,
    inbox: previous.inbox.map(alert => alert.key === key ? { ...alert, delivery } : alert),
  }));
}

export function ScoreAlertSettings() {
  const { alerts, inbox, following, hideScores } = useScorePreferences();
  const kinds = Object.keys(alertLabels) as AlertKind[];
  return <>
    <Panel title="Alert preferences">
      <p className="panel-caption">Atlas checks followed games while it is open. Reminders use published tips. Result and availability alerts arrive after a warehouse update.</p>
      <div className="filters">
        {kinds.map(kind => <label key={kind}><input type="checkbox" checked={alerts[kind]}
          onChange={event => updateScorePreferences(previous => ({ ...previous, alerts: { ...previous.alerts, [kind]: event.target.checked } }))}/>{alertLabels[kind]}</label>)}
      </div>
      {following.length ? <div className="score-alert-rules">{following.map(item => <fieldset key={followKey(item.kind, item.id)}>
        <legend>{item.label}</legend>
        {kinds.map(kind => <label key={kind}><input type="checkbox" checked={item.alerts[kind] !== false} disabled={!alerts[kind]}
          onChange={event => updateScorePreferences(previous => ({ ...previous, following: previous.following.map(follow =>
            follow.id === item.id && follow.kind === item.kind ? { ...follow, alerts: { ...follow.alerts, [kind]: event.target.checked } } : follow) }))}/>{alertLabels[kind]}</label>)}
      </fieldset>)}</div> : <Notice>Follow a game, team or player to receive updates.</Notice>}
    </Panel>
    <Panel title="Alert history">
      <p className="panel-caption">Alerts stay here when macOS suppresses banners.</p>
      {inbox.length ? <ul className="score-alert-history">{inbox.map(alert => <li key={alert.key}>
        <a className="text-link" href={href(alert.kind === "final" ? "game" : "replay", alert.gameId)}>{alert.matchup}</a>
        <span>{hideScores && alert.kind === "final" ? "Game update" : alertLabels[alert.kind]} · {timestampLabel(alert.at)}</span>
        {alert.delivery === "inbox" && <span>System notification unavailable</span>}
      </li>)}</ul> : <Notice>New reminders and warehouse updates will appear here.</Notice>}
    </Panel>
  </>;
}
