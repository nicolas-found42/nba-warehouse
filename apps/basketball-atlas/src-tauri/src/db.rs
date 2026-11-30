use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use chrono::{DateTime, Days, NaiveDate};
use duckdb::{
    AccessMode, Config, Connection, params_from_iter,
    types::{Value as Bind, ValueRef},
};
use serde::Serialize;
use serde_json::{Map, Value, json};

pub type AtlasResult<T> = Result<T, Box<dyn std::error::Error>>;
pub type Records = Vec<Value>;

pub fn query(db: &Connection, sql: &str, args: &[Bind]) -> AtlasResult<Records> {
    let mut statement = db.prepare(sql)?;
    let mut rows = statement.query(params_from_iter(args))?;
    let columns = rows.as_ref().expect("statement is open").column_names();
    let mut result = Vec::new();
    while let Some(row) = rows.next()? {
        let mut values = Map::new();
        for (index, column) in columns.iter().enumerate() {
            values.insert(column.clone(), to_json(column, row.get_ref(index)?));
        }
        result.push(Value::Object(values));
    }
    Ok(result)
}

fn to_json(column: &str, value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Boolean(value) => json!(value),
        ValueRef::TinyInt(value) => json!(value),
        ValueRef::SmallInt(value) => json!(value),
        ValueRef::Int(value) => json!(value),
        ValueRef::UTinyInt(value) => json!(value),
        ValueRef::USmallInt(value) => json!(value),
        ValueRef::UInt(value) => json!(value),
        ValueRef::BigInt(value) if column.ends_with("_id") || value.unsigned_abs() >= (1 << 53) => {
            json!(value.to_string())
        }
        ValueRef::BigInt(value) => json!(value),
        ValueRef::UBigInt(value) if column.ends_with("_id") || value >= (1 << 53) => {
            json!(value.to_string())
        }
        ValueRef::UBigInt(value) => json!(value),
        ValueRef::HugeInt(value) => json!(value.to_string()),
        ValueRef::UHugeInt(value) => json!(value.to_string()),
        ValueRef::Float(value) => json!(value),
        ValueRef::Double(value) => json!(value),
        ValueRef::Decimal(value) => json!(value.to_string()),
        ValueRef::Text(bytes) => {
            let text = String::from_utf8_lossy(bytes);
            if column == "stats"
                && let Ok(structured) = serde_json::from_str(&text)
            {
                return structured;
            }
            json!(text)
        }
        ValueRef::Blob(bytes) => {
            use std::fmt::Write;
            let mut hex = String::with_capacity(bytes.len() * 2);
            for byte in bytes {
                let _ = write!(hex, "{byte:02X}");
            }
            json!(hex)
        }
        ValueRef::Date32(days) => json!(
            NaiveDate::from_ymd_opt(1970, 1, 1)
                .and_then(|epoch| if days < 0 {
                    epoch.checked_sub_days(Days::new(u64::from(days.unsigned_abs())))
                } else {
                    epoch.checked_add_days(Days::new(u64::from(days.unsigned_abs())))
                })
                .map(|date| date.to_string())
        ),
        ValueRef::Timestamp(unit, duration) => json!(
            DateTime::from_timestamp_micros(unit.to_micros(duration)).map(|date| date.to_rfc3339())
        ),
        other => json!(format!("{other:?}")),
    }
}

pub fn text(value: &str) -> Bind {
    Bind::Text(value.to_owned())
}

pub fn ident(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

pub fn open_read_only(path: &Path, spill: &Path) -> AtlasResult<Connection> {
    fs::create_dir_all(spill)?;
    let config = Config::default()
        .access_mode(AccessMode::ReadOnly)?
        .threads(3)?
        .max_memory("768MB")?
        .with(
            "temp_directory",
            spill.to_str().ok_or("invalid spill path")?,
        )?
        .enable_external_access(false)?;
    let db = Connection::open_with_flags(path, config)?;
    db.execute_batch("SET TimeZone='America/New_York'")?;
    Ok(db)
}

#[derive(Clone, Serialize)]
pub struct Release {
    pub generation: String,
    pub mode: &'static str,
    pub source_path: String,
    pub source_modified: String,
}

struct Generation {
    release: Release,
    database: Option<Mutex<Connection>>,
    path: PathBuf,
}

impl Drop for Generation {
    fn drop(&mut self) {
        self.database.take();
        if self.release.mode == "snapshot" {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub struct Warehouse {
    source: PathBuf,
    home: PathBuf,
    current: Mutex<Option<Arc<Generation>>>,
}

impl Warehouse {
    pub fn new(home: PathBuf) -> Self {
        let source = std::env::var_os("ATLAS_WAREHOUSE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
                    .join("Library/Application Support/NBA Warehouse/data/nba-warehouse.duckdb")
            });
        Self {
            source,
            home,
            current: Mutex::new(None),
        }
    }

    pub fn release(&self, refresh: bool) -> AtlasResult<Release> {
        Ok(self.select(refresh)?.release.clone())
    }

    pub fn competition_data(&self) -> (PathBuf, PathBuf) {
        let path = std::env::var_os("ATLAS_COMPETITION_DATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                self.source
                    .with_file_name("basketball-atlas-competitions.duckdb")
            });
        (path, self.home.join("competition-spill"))
    }

    pub fn with_database<T>(
        &self,
        expected: Option<&str>,
        run: impl FnOnce(&Connection) -> AtlasResult<T>,
    ) -> AtlasResult<T> {
        let generation = self.select(false)?;
        if expected.is_some_and(|id| id != generation.release.generation) {
            return Err(
                "The warehouse generation changed. Reopen this view to see the current data."
                    .into(),
            );
        }
        if let Some(db) = &generation.database {
            let connection = db.lock().map_err(|_| "Warehouse reader is unavailable.")?;
            return run(&connection);
        }
        let db = open_read_only(&generation.path, &self.home.join("spill"))?;
        let (_, current) = fingerprint(&generation.path)?;
        if current != generation.release.generation {
            return Err("The source changed. Refresh the warehouse before continuing.".into());
        }
        run(&db)
    }

    fn select(&self, refresh: bool) -> AtlasResult<Arc<Generation>> {
        let mut current = self
            .current
            .lock()
            .map_err(|_| "Warehouse state is unavailable.")?;
        if !refresh && let Some(generation) = current.as_ref() {
            return Ok(generation.clone());
        }
        let source = self
            .source
            .canonicalize()
            .map_err(|error| format!("Cannot open {}. {error}", self.source.display()))?;
        let (modified, id) = fingerprint(&source)?;
        if let Some(generation) = current.as_ref()
            && generation.release.generation == id
        {
            return Ok(generation.clone());
        }
        let spill = self.home.join("spill");
        let snapshot_dir = self.home.join("snapshots");
        fs::create_dir_all(&snapshot_dir)?;
        let lock_path = source.with_file_name(".warehouse.lock");

        let mut release = Release {
            generation: id,
            mode: "read only",
            source_path: self.source.display().to_string(),
            source_modified: DateTime::<chrono::Utc>::from(modified).to_rfc3339(),
        };
        let staged = if lock_path.is_file() && cfg!(target_os = "macos") {
            let _lock = share(&lock_path)?;
            let source_db = open_read_only(&source, &spill)?;
            let (locked_modified, locked_id) = fingerprint(&source)?;
            if let Some(generation) = current.as_ref()
                && generation.release.generation == locked_id
            {
                return Ok(generation.clone());
            }
            release.generation = locked_id;
            release.source_modified = DateTime::<chrono::Utc>::from(locked_modified).to_rfc3339();
            let wal = PathBuf::from(format!("{}.wal", source.display()));
            if wal.metadata().is_ok_and(|metadata| metadata.len() > 0) {
                return Err("The warehouse has an active write-ahead log. Refresh after it finishes checkpointing.".into());
            }
            let destination = snapshot_dir.join(format!(
                "atlas-{}-{}.duckdb",
                std::process::id(),
                release.generation
            ));
            let copy = clone_file(&source, &destination);
            let unchanged = fingerprint(&source).is_ok_and(|(_, id)| id == release.generation);
            drop(source_db);
            match copy {
                Ok(()) => {
                    if !unchanged {
                        let _ = fs::remove_file(destination);
                        return Err("The source changed during refresh. Try again.".into());
                    }
                    release.mode = "snapshot";
                    let opened = open_read_only(&destination, &spill).and_then(|db| {
                        validate(&db)?;
                        Ok(db)
                    });
                    match opened {
                        Ok(db) => Some((destination, db)),
                        Err(error) => {
                            let _ = fs::remove_file(destination);
                            return Err(error);
                        }
                    }
                }
                Err(error) if matches!(error.raw_os_error(), Some(libc::EXDEV | libc::ENOTSUP)) => {
                    None
                }
                Err(error) => return Err(error.into()),
            }
        } else {
            None
        };
        let generation = match staged {
            Some((path, db)) => Generation {
                release,
                database: Some(Mutex::new(db)),
                path,
            },
            None => {
                let db = open_read_only(&source, &spill)?;
                validate(&db)?;
                Generation {
                    release,
                    database: None,
                    path: source,
                }
            }
        };
        let generation = Arc::new(generation);
        *current = Some(generation.clone());
        Ok(generation)
    }
}

fn validate(db: &Connection) -> AtlasResult<()> {
    let _: String = db.query_row(
        "SELECT game_id FROM core.game_all_leagues LIMIT 1",
        [],
        |r| r.get(0),
    )?;
    Ok(())
}

fn fingerprint(path: &Path) -> AtlasResult<(std::time::SystemTime, String)> {
    let metadata = path.metadata()?;
    let changed = metadata.modified()?;
    let stamp = changed.duration_since(std::time::UNIX_EPOCH)?.as_nanos();
    #[cfg(unix)]
    let inode = std::os::unix::fs::MetadataExt::ino(&metadata);
    #[cfg(not(unix))]
    let inode = 0;
    Ok((changed, format!("{inode:x}-{:x}-{stamp:x}", metadata.len())))
}

#[cfg(unix)]
fn share(path: &Path) -> AtlasResult<File> {
    use std::os::fd::AsRawFd;
    let file = File::open(path)?;
    // Holding the file keeps the shared lock until the source has been cloned.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
        return Err("The warehouse is refreshing. Try again shortly.".into());
    }
    Ok(file)
}

#[cfg(not(unix))]
fn share(_: &Path) -> AtlasResult<File> {
    Err("Coordinated snapshots require a POSIX filesystem.".into())
}

#[cfg(target_os = "macos")]
fn clone_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let source = CString::new(source.as_os_str().as_bytes())?;
    let destination = CString::new(destination.as_os_str().as_bytes())?;
    if unsafe { libc::clonefile(source.as_ptr(), destination.as_ptr(), 0) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn clone_file(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "APFS required",
    ))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    fn fixture(path: &Path, game: &str) -> AtlasResult<()> {
        let db = Connection::open(path)?;
        db.execute_batch(
            "CREATE SCHEMA core; CREATE TABLE core.game_all_leagues(game_id VARCHAR)",
        )?;
        db.execute("INSERT INTO core.game_all_leagues VALUES (?)", [game])?;
        db.execute_batch("CHECKPOINT")?;
        Ok(())
    }

    #[test]
    fn readers_pin_a_generation_while_the_warehouse_is_replaced() -> AtlasResult<()> {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos();
        let home = std::env::temp_dir().join(format!("atlas-generation-{stamp}"));
        fs::create_dir_all(&home)?;
        let source = home.join("live.duckdb");
        let replacement = home.join("next.duckdb");
        File::create(home.join(".warehouse.lock"))?;
        fixture(&source, "game-one")?;
        let warehouse = Warehouse {
            source: source.clone(),
            home: home.clone(),
            current: Mutex::new(None),
        };

        let old = warehouse.select(false)?;
        assert_eq!(old.release.mode, "snapshot");
        fixture(&replacement, "game-two")?;
        fs::rename(replacement, source)?;
        let new = warehouse.select(true)?;
        assert_ne!(old.release.generation, new.release.generation);
        let previous: String = old.database.as_ref().unwrap().lock().unwrap().query_row(
            "SELECT game_id FROM core.game_all_leagues",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(previous, "game-one");
        let latest: String = warehouse.with_database(Some(&new.release.generation), |db| {
            Ok(
                db.query_row("SELECT game_id FROM core.game_all_leagues", [], |row| {
                    row.get(0)
                })?,
            )
        })?;
        assert_eq!(latest, "game-two");
        assert!(
            warehouse
                .with_database(Some(&old.release.generation), |_| Ok(()))
                .is_err()
        );

        drop(old);
        drop(new);
        drop(warehouse);
        fs::remove_dir_all(home)?;
        Ok(())
    }
}
