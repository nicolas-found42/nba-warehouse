use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    fs::File,
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::AtlasResult;

#[derive(Clone, Deserialize, Serialize)]
struct Broadcast {
    network: String,
    locale: Option<String>,
    channel: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Sample {
    game_id: String,
    observed_at: String,
    status: String,
    home_score: Option<u16>,
    away_score: Option<u16>,
    period: Option<u8>,
    clock: Option<String>,
    #[serde(default)]
    broadcasts: Vec<Broadcast>,
}

#[derive(Default)]
struct CachedGame {
    sample: Option<Sample>,
    retry_at: Option<Instant>,
    unavailable: bool,
}

fn cache() -> &'static Mutex<BTreeMap<String, CachedGame>> {
    static CACHE: OnceLock<Mutex<BTreeMap<String, CachedGame>>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

pub fn read(date: &str, games: &[Value]) -> AtlasResult<Value> {
    let now = Utc::now();
    let (mode, samples, error) = if let Some(path) = env::var_os("ATLAS_LIVE_SCORES_FILE") {
        match read_json::<Vec<Sample>>(Path::new(&path)) {
            Ok(samples) => ("replay", local_samples(samples, games, now), false),
            Err(_) => ("replay", Vec::new(), true),
        }
    } else if let (Ok(key), Some(map)) = (
        env::var("ATLAS_SPORTRADAR_API_KEY"),
        env::var_os("ATLAS_SPORTRADAR_GAME_MAP"),
    ) {
        if !key.is_empty()
            && key.len() <= 128
            && key
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        {
            match read_json::<BTreeMap<String, String>>(Path::new(&map)) {
                Ok(map) => {
                    let (samples, errors) = provider_samples(&key, &map, games, now);
                    ("sportradar", samples, errors)
                }
                Err(_) => ("sportradar", Vec::new(), true),
            }
        } else {
            ("sportradar", Vec::new(), true)
        }
    } else {
        ("unconfigured", Vec::new(), false)
    };

    let rows: Vec<_> = samples.into_iter().map(|(sample, unavailable)| {
        let stale = unavailable || sample.observed().is_none_or(|time| match sample.status.as_str() {
            "in_progress" | "halftime" => now - time > TimeDelta::seconds(90),
            "scheduled" | "delayed" => now - time > TimeDelta::minutes(10),
            _ => false,
        });
        json!({"game_id":sample.game_id,"observed_at":sample.observed_at,"status":sample.status,
            "home_score":sample.home_score,"away_score":sample.away_score,"period":sample.period,"clock":sample.clock,
            "broadcasts":sample.broadcasts,"stale":stale})
    }).collect();
    Ok(json!({"date":date,"mode":mode,"samples":rows,"unavailable":error}))
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> AtlasResult<T> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > 1_048_576 {
        return Err(
            "The configured live-score file must be a regular JSON file under 1 MiB.".into(),
        );
    }
    Ok(serde_json::from_reader(file.take(1_048_577))?)
}

impl Sample {
    fn observed(&self) -> Option<DateTime<Utc>> {
        Some(
            DateTime::parse_from_rfc3339(&self.observed_at)
                .ok()?
                .with_timezone(&Utc),
        )
    }

    fn validated(mut self, now: DateTime<Utc>) -> Option<Self> {
        let time = self.observed()?;
        if time > now + TimeDelta::seconds(15) {
            return None;
        }
        self.status = normalize_status(&self.status)?.to_owned();
        self.period = self.period.filter(|period| (1..=20).contains(period));
        self.home_score = self.home_score.filter(|score| *score <= 400);
        self.away_score = self.away_score.filter(|score| *score <= 400);
        self.clock = self.clock.filter(|clock| {
            clock.len() <= 12
                && clock
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || matches!(byte, b':' | b'.'))
        });
        self.broadcasts.retain(|broadcast| {
            !broadcast.network.trim().is_empty() && broadcast.network.len() <= 100
        });
        self.broadcasts.truncate(12);
        Some(self)
    }
}

fn normalize_status(status: &str) -> Option<&'static str> {
    match status {
        "scheduled" | "created" => Some("scheduled"),
        "in_progress" | "inprogress" => Some("in_progress"),
        "halftime" => Some("halftime"),
        "final" | "complete" | "closed" => Some("final"),
        "time-tbd" | "if-necessary" | "tbd" => Some("tbd"),
        "cancelled" | "unnecessary" => Some("cancelled"),
        "postponed" => Some("postponed"),
        "delayed" => Some("delayed"),
        _ => None,
    }
}

fn accept(entry: &mut CachedGame, sample: Sample) {
    let newer = entry.sample.as_ref().is_none_or(|previous| {
        sample.observed() > previous.observed()
            && !(previous.status == "final" && sample.status != "final")
    });
    if newer {
        entry.sample = Some(sample);
    }
}

fn local_samples(samples: Vec<Sample>, games: &[Value], now: DateTime<Utc>) -> Vec<(Sample, bool)> {
    let ids: BTreeSet<_> = games
        .iter()
        .filter_map(|game| game["game_id"].as_str())
        .collect();
    let mut cache = cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    for sample in samples
        .into_iter()
        .filter_map(|sample| sample.validated(now))
    {
        if ids.contains(sample.game_id.as_str()) {
            accept(
                cache
                    .entry(format!("replay:{}", sample.game_id))
                    .or_default(),
                sample,
            );
        }
    }
    ids.into_iter()
        .filter_map(|id| {
            cache
                .get(&format!("replay:{id}"))?
                .sample
                .clone()
                .map(|sample| (sample, false))
        })
        .collect()
}

fn provider_samples(
    key: &str,
    map: &BTreeMap<String, String>,
    games: &[Value],
    now: DateTime<Utc>,
) -> (Vec<(Sample, bool)>, bool) {
    let mut result = Vec::new();
    let mut unavailable = false;
    let mut provider_counts = BTreeMap::<&str, usize>::new();
    for id in map.values() {
        *provider_counts.entry(id).or_default() += 1;
    }
    let mut targets = Vec::new();
    for game in games {
        let Some(id) = game["game_id"].as_str() else {
            continue;
        };
        let Some(provider_id) = map.get(id) else {
            continue;
        };
        let Some(tip) = game["tipoff_at"]
            .as_str()
            .and_then(|tip| DateTime::parse_from_rfc3339(tip).ok())
        else {
            continue;
        };
        if game["warehouse_status"] == "final"
            || tip > now + TimeDelta::minutes(10)
            || tip < now - TimeDelta::hours(7)
        {
            continue;
        }
        if !valid_uuid(provider_id) || provider_counts.get(provider_id.as_str()) != Some(&1) {
            unavailable = true;
            continue;
        }
        targets.push((id, provider_id.as_str(), game));
    }

    for group in targets.chunks(4) {
        let group = std::thread::scope(|workers| {
            let handles: Vec<_> = group
                .iter()
                .map(|&(id, provider_id, game)| {
                    workers.spawn(move || fetch_if_due(key, id, provider_id, game, now))
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap_or((None, true)))
                .collect::<Vec<_>>()
        });
        for (sample, failed) in group {
            unavailable |= failed;
            if let Some(sample) = sample {
                result.push((sample, failed));
            }
        }
    }
    (result, unavailable)
}

fn fetch_if_due(
    key: &str,
    id: &str,
    provider_id: &str,
    game: &Value,
    now: DateTime<Utc>,
) -> (Option<Sample>, bool) {
    let cache_key = format!("sportradar:{id}:{provider_id}");
    let mut cache_guard = cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let entry = cache_guard.entry(cache_key.clone()).or_default();
    if entry.retry_at.is_some_and(|retry| retry > Instant::now()) {
        return (entry.sample.clone(), entry.unavailable);
    }
    entry.retry_at = Some(Instant::now() + Duration::from_secs(10));
    drop(cache_guard);

    let fetched = provider_boxscore(key, provider_id).and_then(|(payload, timestamp)| {
        let mut sample = normalize_boxscore(&payload, id, provider_id, game, now)?;
        if let Some(timestamp) = timestamp {
            sample.observed_at = timestamp.to_rfc3339();
        }
        sample
            .validated(now)
            .ok_or_else(|| "The provider timestamp is invalid.".into())
    });
    let mut cache_guard = cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let entry = cache_guard.entry(cache_key).or_default();
    entry.unavailable = fetched.is_err();
    let ttl = match fetched {
        Ok(sample) => {
            let ttl = match sample.status.as_str() {
                "in_progress" | "halftime" => 3,
                "final" => 600,
                _ => 60,
            };
            accept(entry, sample);
            ttl
        }
        Err(_) => 60,
    };
    entry.retry_at = Some(Instant::now() + Duration::from_secs(ttl));
    (entry.sample.clone(), entry.unavailable)
}

fn valid_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if [8, 13, 18, 23].contains(&index) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn provider_boxscore(key: &str, game_id: &str) -> AtlasResult<(Value, Option<DateTime<Utc>>)> {
    let mut child = Command::new("/usr/bin/curl")
        .env_remove("ATLAS_SPORTRADAR_API_KEY")
        .args([
            "--disable",
            "--config",
            "-",
            "--proto",
            "=https",
            "--silent",
            "--fail",
            "--connect-timeout",
            "3",
            "--max-time",
            "5",
            "--max-filesize",
            "1048576",
            "--write-out",
            "\nATLAS-OBSERVED:%header{x-generated-date}\n%header{last-modified}\n",
        ])
        .arg(format!(
            "https://api.sportradar.com/nba/production/v8/en/games/{game_id}/boxscore.json"
        ))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    if let Some(mut input) = child.stdin.take() {
        writeln!(
            input,
            "header = \"x-api-key: {key}\"\nheader = \"accept: application/json\""
        )?;
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err("The live provider did not return an authorized game response.".into());
    }
    let response = String::from_utf8(output.stdout)?;
    let (body, timestamps) = response
        .rsplit_once("\nATLAS-OBSERVED:")
        .ok_or("The live response could not be decoded.")?;
    let observed = timestamps
        .lines()
        .filter_map(|stamp| {
            DateTime::parse_from_rfc3339(stamp)
                .or_else(|_| DateTime::parse_from_rfc2822(stamp))
                .ok()
        })
        .max()
        .map(|stamp| stamp.with_timezone(&Utc));
    Ok((serde_json::from_str(body)?, observed))
}

fn normalize_boxscore(
    payload: &Value,
    id: &str,
    provider_id: &str,
    game: &Value,
    now: DateTime<Utc>,
) -> AtlasResult<Sample> {
    let body = payload.get("game").unwrap_or(payload);
    if body["id"] != provider_id || body["deleted"] == true {
        return Err("The provider game mapping did not match.".into());
    }
    if let Some(reference) = body["reference"].as_str().filter(|value| !value.is_empty()) {
        if reference != id {
            return Err("The provider league reference did not match.".into());
        }
    }
    let teams = body["teams"].as_array();
    let side = |name: &str| {
        body.get(name)
            .filter(|value| value.is_object())
            .or_else(|| {
                teams?
                    .iter()
                    .find(|team| team["home"].as_bool() == Some(name == "home"))
            })
    };
    let scores = |name: &str| -> AtlasResult<Option<u16>> {
        let Some(team) = side(name) else {
            return Ok(None);
        };
        let field = format!("{name}_team_id");
        if team["reference"]
            .as_str()
            .is_some_and(|reference| game[&field] != reference)
        {
            return Err("The provider teams did not match the mapped game.".into());
        }
        Ok(team["points"]
            .as_u64()
            .and_then(|score| u16::try_from(score).ok()))
    };
    let supplied_broadcasts = body
        .get("broadcasts")
        .cloned()
        .or_else(|| body.get("broadcast").map(|one| json!([one])));
    let sample = Sample {
        game_id: id.to_owned(),
        observed_at: now.to_rfc3339(),
        status: body["status"]
            .as_str()
            .ok_or("The provider did not report game status.")?
            .to_owned(),
        home_score: scores("home")?,
        away_score: scores("away")?,
        period: body["quarter"]
            .as_u64()
            .and_then(|period| u8::try_from(period).ok()),
        clock: body["clock_decimal"]
            .as_str()
            .or(body["clock"].as_str())
            .map(str::to_owned),
        broadcasts: supplied_broadcasts
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default(),
    };
    sample
        .validated(now)
        .ok_or_else(|| "The provider returned an unsupported game state.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boxscore_mapping_and_live_fields() {
        let provider_id = "36497a74-1b93-4891-9312-3c30c60986f5";
        let game = json!({"home_team_id":"100", "away_team_id":"200"});
        let payload = json!({"game":{"id":provider_id,"reference":"0022600001","status":"inprogress","quarter":3,"clock":"04:21",
            "teams":[{"home":true,"reference":"100","points":75},{"home":false,"reference":"200","points":70}],
            "broadcasts":[{"network":"NBA TV","locale":"National","type":"TV"}]}});
        let record =
            normalize_boxscore(&payload, "0022600001", provider_id, &game, Utc::now()).unwrap();
        assert_eq!(
            (
                record.status.as_str(),
                record.period,
                record.home_score,
                record.away_score
            ),
            ("in_progress", Some(3), Some(75), Some(70))
        );
        assert_eq!(record.clock.as_deref(), Some("04:21"));
        assert_eq!(record.broadcasts[0].locale.as_deref(), Some("National"));
        assert!(
            normalize_boxscore(&payload, "0022600077", provider_id, &game, Utc::now()).is_err()
        );
        assert!(
            normalize_boxscore(
                &payload,
                "0022600001",
                provider_id,
                &json!({"home_team_id":"777"}),
                Utc::now()
            )
            .is_err()
        );
    }

    #[test]
    fn replay_orders_updates_and_preserves_final() {
        let sample = |minute: &str, status: &str, points: u16| -> Sample {
            serde_json::from_value(
                json!({"game_id":"0022600042","observed_at":format!("2026-11-27T01:{minute}:00Z"),
                "status":status,"home_score":points}),
            )
            .unwrap()
        };
        let games = [json!({"game_id":"0022600042"})];
        let now = DateTime::parse_from_rfc3339("2026-11-27T02:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let rows = local_samples(
            vec![
                sample("02", "scheduled", 0),
                sample("30", "inprogress", 42),
                sample("21", "inprogress", 24),
            ],
            &games,
            now,
        );
        assert_eq!(rows[0].0.home_score, Some(42));
        let rows = local_samples(
            vec![
                sample("50", "complete", 102),
                sample("59", "inprogress", 104),
            ],
            &games,
            now,
        );
        assert_eq!(
            (rows[0].0.status.as_str(), rows[0].0.home_score),
            ("final", Some(102))
        );
    }
}
