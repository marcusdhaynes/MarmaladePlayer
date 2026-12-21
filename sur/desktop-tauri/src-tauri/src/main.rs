#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// Marmaladeum SUR desktop container (identifier app.marmaladeplayer.desktop,
// same as the existing Tauri app). sur:// serves the signed slot, else the
// bundled uniform interface. Bridges: marmaladeplayer://join/CODE deep links
// (tauri-plugin-deep-link + single-instance, routed to ?room=CODE by
// sur-bridge.js), PiP as an always-on-top mini window (sur_pip_toggle),
// fullscreen via window.__TAURI__ (withGlobalTauri), provisional health /
// rollback (sur_health_ok from the bridge, 10s timeout -> rollback+reload
// after saving playback state). Local-library persistent folders are NOT
// bridged here (extension/Minternet add-on); file-picker fallback only.
mod sur;
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;

#[derive(Default)]
struct Shell {
    pip: bool,
    launch_url: Option<String>,
    health_ok: bool,
}
type Shared = Arc<Mutex<Shell>>;

fn route_url(app: &tauri::AppHandle, url: &str) {
    if let Some(state) = app.try_state::<Shared>() {
        state.lock().unwrap().launch_url = Some(url.to_string());
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
        let arg = serde_json::to_string(url).unwrap_or_else(|_| "\"\"".into());
        let _ = win.eval(format!(
            "window.__surRouteDeepLink&&window.__surRouteDeepLink({arg})"
        ));
    }
}

#[tauri::command]
fn sur_launch_url(state: tauri::State<'_, Shared>) -> Option<String> {
    state.lock().unwrap().launch_url.take()
}

#[tauri::command]
fn sur_health_ok(app: tauri::AppHandle, state: tauri::State<'_, Shared>) {
    state.lock().unwrap().health_ok = true;
    if let Some(sur_state) = app.try_state::<Arc<Mutex<sur::Sur>>>() {
        sur_state.lock().unwrap().health_ok();
    }
}

#[tauri::command]
fn sur_pip_toggle(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Shared>,
    width: u32,
    height: u32,
) -> Result<bool, String> {
    let mut shell = state.lock().unwrap();
    shell.pip = !shell.pip;
    let pip = shell.pip;
    drop(shell);
    if pip {
        let w = 480.0f64;
        let h = (w * height.max(1) as f64 / width.max(1) as f64).clamp(135.0, 720.0);
        window
            .set_always_on_top(true)
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(w, h))
            .map_err(|e| e.to_string())?;
    } else {
        window
            .set_always_on_top(false)
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(1200.0, 780.0))
            .map_err(|e| e.to_string())?;
    }
    Ok(pip)
}

#[tauri::command]
fn sur_pip_restore(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Shared>,
) -> Result<(), String> {
    state.lock().unwrap().pip = false;
    window.set_always_on_top(false).map_err(|e| e.to_string())?;
    window
        .set_size(tauri::LogicalSize::new(1200.0, 780.0))
        .map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

fn main() {
    let shell: Shared = Arc::new(Mutex::new(Shell::default()));
    // Launch-argument deep link (Windows/Linux protocol activation).
    for arg in std::env::args() {
        if arg.starts_with("marmaladeplayer://") {
            shell.lock().unwrap().launch_url = Some(arg);
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for arg in &argv {
                if arg.starts_with("marmaladeplayer://") {
                    route_url(app, arg);
                }
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .manage(shell.clone())
        .invoke_handler(tauri::generate_handler![
            sur_launch_url,
            sur_health_ok,
            sur_pip_toggle,
            sur_pip_restore
        ])
        .setup(move |app| {
            #[cfg(any(windows, target_os = "linux"))]
            {
                let _ = app.deep_link().register_all();
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    route_url(&handle, url.as_str());
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    shell.lock().unwrap().launch_url = Some(url.to_string());
                }
            }
            let root = app.path().app_data_dir()?.join("sur");
            let bundled: serde_json::Value = std::fs::read(
                app.path().resource_dir()?.join("bundled/bundled-release.json"),
            )
            .ok()
            .and_then(|d| serde_json::from_slice(&d).ok())
            .unwrap_or(serde_json::json!({"releaseId":"","buildNumber":0}));
            let mut s = sur::Sur::open(
                root,
                bundled["releaseId"].as_str().unwrap_or(""),
                bundled["buildNumber"].as_u64().unwrap_or(0),
            );
            s.on_boot();
            let provisional = s.state.get("provisional").is_some();
            let sur_state = Arc::new(Mutex::new(s));
            app.manage(sur_state.clone());
            // Launch-only update check; staged bundle applies next launch.
            let check_state = sur_state.clone();
            std::thread::spawn(move || {
                let _ = check_state.lock().unwrap().check();
            });
            // Provisional health gate: no bridge health_ok in 10s = rollback.
            if provisional {
                let handle = app.handle().clone();
                let shell2 = shell.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(10));
                    if !shell2.lock().unwrap().health_ok {
                        sur_state.lock().unwrap().rollback();
                        if let Some(win) = handle.get_webview_window("main") {
                            let _ = win.eval(
                                "window.__surSavePlaybackState&&window.__surSavePlaybackState();\
                                 setTimeout(()=>location.reload(),150)",
                            );
                        }
                    }
                });
            }
            Ok(())
        })
        .register_uri_scheme_protocol("sur", |ctx, req| {
            let path = req.uri().path().trim_start_matches('/');
            let path = if path.is_empty() { "index.html" } else { path };
            let data = ctx
                .app_handle()
                .path()
                .app_data_dir()
                .ok()
                .and_then(|d| {
                    let st: serde_json::Value =
                        serde_json::from_slice(&std::fs::read(d.join("sur/state.json")).ok()?).ok()?;
                    let id = st
                        .get("provisional")
                        .and_then(|v| v.as_str())
                        .or_else(|| st["current"].as_str())?;
                    std::fs::read(d.join("sur/slots").join(id).join(path)).ok()
                })
                .or_else(|| {
                    ctx.app_handle()
                        .path()
                        .resource_dir()
                        .ok()
                        .and_then(|d| std::fs::read(d.join("bundled").join(path)).ok())
                });
            match data {
                Some(d) => tauri::http::Response::builder()
                    .header("Content-Type", mime(path))
                    .body(d)
                    .unwrap(),
                None => tauri::http::Response::builder()
                    .status(404)
                    .body(vec![])
                    .unwrap(),
            }
        })
        .run(tauri::generate_context!())
        .expect("marmaladeum");
}
fn mime(p: &str) -> &'static str {
    if p.ends_with(".html") {
        "text/html"
    } else if p.ends_with(".js") || p.ends_with(".mjs") {
        "text/javascript"
    } else if p.ends_with(".css") {
        "text/css"
    } else if p.ends_with(".json") || p.ends_with(".webmanifest") {
        "application/json"
    } else if p.ends_with(".svg") {
        "image/svg+xml"
    } else if p.ends_with(".wasm") {
        "application/wasm"
    } else if p.ends_with(".jpg") || p.ends_with(".jpeg") {
        "image/jpeg"
    } else if p.ends_with(".png") {
        "image/png"
    } else if p.ends_with(".webp") {
        "image/webp"
    } else if p.ends_with(".ico") {
        "image/x-icon"
    } else if p.ends_with(".woff2") {
        "font/woff2"
    } else {
        "application/octet-stream"
    }
}
