use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::Path;
use std::process::{Command, Stdio};

use tauri::{Manager, ipc::InvokeBody};

const MAX_OUTPUT_BYTES: usize = 32 * 1024 * 1024;

#[tauri::command]
pub fn save_atlas_export(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let header = |name| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let stem = header("x-atlas-stem").ok_or("Missing the export name.")?;
    let extension = header("x-atlas-format").ok_or("Missing the export format.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Export content must be a file.".into());
    };
    let downloads = app
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    save_file(&downloads, stem, extension, bytes)
}

fn save_file(
    downloads: &Path,
    stem: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<String, String> {
    if stem.is_empty()
        || stem.len() > 80
        || !stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        || !matches!(extension, "csv" | "xlsx" | "html" | "json" | "ics" | "md")
    {
        return Err("Invalid Atlas export name or format.".into());
    }
    if bytes.is_empty() || bytes.len() > MAX_OUTPUT_BYTES {
        return Err("The export must be between 1 byte and 32 MB.".into());
    }
    for attempt in 0..1_000 {
        let name = if attempt == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem} ({attempt}).{extension}")
        };
        let path = downloads.join(&name);
        let mut output = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(output) => output,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Could not save to Downloads. {error}")),
        };
        if let Err(error) = output.write_all(bytes).and_then(|()| output.sync_all()) {
            drop(output);
            let _ = fs::remove_file(path);
            return Err(format!("Could not finish writing the export. {error}"));
        }
        return Ok(name);
    }
    Err("Too many exports have the same file name in Downloads.".into())
}

#[tauri::command]
pub fn copy_atlas_view(route: String) -> Result<(), String> {
    if !route.starts_with('#') || route.len() > 32 * 1024 || route.chars().any(char::is_control) {
        return Err("Invalid Atlas view link.".into());
    }
    let mut clipboard = Command::new("/usr/bin/pbcopy")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    clipboard
        .stdin
        .take()
        .ok_or("Clipboard input is unavailable.")?
        .write_all(route.as_bytes())
        .map_err(|error| error.to_string())?;
    let status = clipboard.wait().map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("Could not copy the Atlas view link.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downloads_keep_existing_files_and_reject_unsafe_names() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap();
        let path = std::env::temp_dir().join(format!("atlas-native-download-{}", now.as_nanos()));
        fs::create_dir(&path).unwrap();
        let first = save_file(&path, "atlas-test", "csv", b"points\n635\n").unwrap();
        let second = save_file(&path, "atlas-test", "csv", b"points\n100\n").unwrap();
        assert_eq!(first, "atlas-test.csv");
        assert_eq!(second, "atlas-test (1).csv");
        assert_eq!(fs::read(path.join(first)).unwrap(), b"points\n635\n");
        assert_eq!(fs::read(path.join(second)).unwrap(), b"points\n100\n");
        assert!(save_file(&path, "../not-an-export", "csv", b"x").is_err());
        assert!(save_file(&path, "atlas-test", "app", b"x").is_err());
        assert_eq!(
            save_file(&path, "atlas-test", "md", b"# Results\n").unwrap(),
            "atlas-test.md"
        );
        fs::remove_dir_all(path).unwrap();
    }
}
