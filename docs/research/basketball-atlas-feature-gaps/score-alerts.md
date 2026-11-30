# Game and availability alerts

## Competitor evidence

NBA offers game start and team alerts. ESPN lets users choose alert types by team. [NBA notification settings](https://support.watch.nba.com/hc/en-us/articles/360055675134-Notification-Settings) · [ESPN alerts](https://support.espn.com/hc/en-us/articles/360035075292-How-do-I-sign-up-for-Alerts)

## Atlas baseline

Atlas exposes warehouse refresh and freshness, with no alert settings. [App refresh](../../../apps/basketball-atlas/src/app.tsx#L56)

## Implementation

Add opt-in alert types for known tip reminders, newly published finals and captured availability changes. Use local notification delivery supported by macOS and a local history view, dedupe across restarts, record observation time and apply the spoiler setting. Present delivery timing accurately when the app is closed and handle denied permission.

## Acceptance

With controlled clock and release fixtures, one enabled reminder or release alert arrives, repeats are suppressed, stale alerts are handled and spoiler mode covers notification content.
