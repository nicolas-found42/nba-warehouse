#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod native_output;

use std::sync::Arc;

use basketball_atlas::{Atlas, Request};
use serde_json::Value;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_notification::NotificationExt;

#[tauri::command]
async fn atlas(request: Request, state: tauri::State<'_, Arc<Atlas>>) -> Result<Value, String> {
    use basketball_atlas::Action;
    if matches!(
        request.action,
        Action::Catalog | Action::CatalogPage { .. } | Action::Evaluate { .. }
    ) {
        return Err("Use the relevant basketball page to explore these results.".to_owned());
    }
    let atlas = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || atlas.request(request))
        .await
        .map_err(|_| "The query worker stopped unexpectedly.")?
}

#[tauri::command]
fn atlas_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    if title.trim().is_empty() || title.len() > 200 || body.len() > 500 {
        return Err("The notification text is invalid.".to_owned());
    }
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn atlas_open_official(url: String) -> Result<(), String> {
    let url = official_link(&url).ok_or("This link does not point to a supported NBA page.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = std::process::Command::new("/usr/bin/open")
            .arg(url.as_str())
            .status()
            .map_err(|error| error.to_string())?;
        if result.success() {
            Ok(())
        } else {
            Err("The default browser could not open the NBA page.".into())
        }
    })
    .await
    .map_err(|_| "The browser handoff stopped unexpectedly.".to_owned())?
}

fn official_link(input: &str) -> Option<Url> {
    let url = Url::parse(input).ok()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let allowed = match url.host_str() {
        Some("www.nba.com" | "nba.com") => {
            matches!(url.path(), "/stats/events" | "/calendar" | "/schedule")
                || url.path().starts_with("/game/")
                || url.path().starts_with("/schedule/")
        }
        Some("nba.ecal.com") => url.path() == "/",
        _ => false,
    };
    allowed.then_some(url)
}

fn main() {
    #[cfg(debug_assertions)]
    if std::env::args().nth(1).as_deref() == Some("--headless-api") {
        headless();
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            app.manage(Arc::new(Atlas::new(app.path().app_cache_dir()?)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            atlas,
            atlas_notification,
            atlas_open_official,
            native_output::save_atlas_export,
            native_output::copy_atlas_view
        ])
        .run(tauri::generate_context!())
        .expect("could not launch Basketball Atlas");
}

#[cfg(debug_assertions)]
fn headless() {
    use std::{
        io::{self, BufRead, Write},
        path::PathBuf,
    };
    let cache = std::env::var_os("ATLAS_TEST_CACHE")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("basketball-atlas-test"));
    let atlas = Atlas::new(cache);
    let mut output = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let result = serde_json::from_str(&line)
            .map_err(|err| err.to_string())
            .and_then(|request| atlas.request(request));
        if serde_json::to_writer(&mut output, &result).is_err()
            || writeln!(output).is_err()
            || output.flush().is_err()
        {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};

    #[test]
    fn only_supported_official_pages_can_open() {
        for url in [
            "https://www.nba.com/schedule/2026-11-27",
            "https://nba.com/stats/events?GameID=0022301000&GameEventID=492",
            "https://www.nba.com/game/0022301000",
            "https://nba.ecal.com/",
        ] {
            assert!(official_link(url).is_some(), "{url}");
        }
        for url in [
            "file:///tmp/atlas",
            "https://www.nba.com.evil.example/stats/events",
            "https://other@www.nba.com/stats/events",
            "https://www.nba.com:5555/stats/events",
            "https://www.nba.com/watch",
            "http://www.nba.com/calendar",
        ] {
            assert!(official_link(url).is_none(), "{url}");
        }
    }

    #[test]
    fn desktop_bridge_rejects_internal_inspection() {
        let app = mock_builder()
            .manage(Arc::new(Atlas::new(
                std::env::temp_dir().join("atlas-ipc-test"),
            )))
            .invoke_handler(tauri::generate_handler![atlas])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let response = get_ipc_response(
            &webview,
            tauri::webview::InvokeRequest {
                cmd: "atlas".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(json!({ "request": { "action": "catalog" } })),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_owned(),
            },
        );
        assert_eq!(
            response.unwrap_err(),
            "Use the relevant basketball page to explore these results."
        );
        if std::env::var_os("ATLAS_TEST_LIVE_IPC").is_some() {
            let response = get_ipc_response(
                &webview,
                tauri::webview::InvokeRequest {
                    cmd: "atlas".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(
                        json!({ "request": { "action": "release", "refresh": false } }),
                    ),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_owned(),
                },
            )
            .unwrap()
            .deserialize::<Value>()
            .unwrap();
            assert!(
                response["generation"]
                    .as_str()
                    .is_some_and(|id| !id.is_empty())
            );
        }
    }
}
