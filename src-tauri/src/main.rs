#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// eDEX-Nova — Tauri 2 / WebView2 shell.
//
// The shell owns: one-time data migration, spawning the Rust `edexd` sidecar
// and its handshake, window placement/state, global shortcuts, clipboard,
// folder dialog, shell.open* and the initial bootstrap object. Business logic
// (telemetry, terminals, filesystem, config, plugins, secrets, network, GPU,
// update checks) remains in `edexd`, which the renderer talks to directly over
// an authenticated loopback WebSocket.

mod commands;
mod daemon;
mod dashboard;
mod data_migration;
mod open;
mod placement;
mod protocol;
mod security_dashboard;
mod shortcuts;
mod window_state;

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

pub struct AppState {
    pub daemon: daemon::Daemon,
    pub last_state_file: PathBuf,
}

fn boxed_error(message: impl Into<String>) -> Box<dyn std::error::Error> {
    Box::new(std::io::Error::other(message.into()))
}

/// Release builds run under the Windows GUI subsystem (no console), so startup
/// failures (missing edexd, handshake timeout, ...) must be shown in a native
/// dialog as well as written to stderr.
fn show_fatal_error(message: &str) {
    eprintln!("[eDEX-Nova] fatal: {message}");
    let _ = rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("eDEX-Nova")
        .set_description(format!("eDEX-Nova could not start.\n\n{message}"))
        .show();
}

fn platform_name() -> &'static str {
    if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    }
}

fn username() -> Option<String> {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .ok()
        .filter(|name| !name.trim().is_empty())
}

fn read_json_object(path: &Path) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(|value| value.is_object())
        .unwrap_or_else(|| json!({}))
}

/// Small bundled text assets read synchronously by the renderer through
/// window.edex.assets.readText/readJSON: both i18n dictionaries and the boot log.
fn load_assets_data(assets_dir: &Path) -> Map<String, Value> {
    let mut data = Map::new();
    let i18n_dir = assets_dir.join("i18n");
    if let Ok(entries) = fs::read_dir(&i18n_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("json") || !path.is_file() {
                continue;
            }
            if let (Ok(text), Some(name)) = (
                fs::read_to_string(&path),
                path.file_name().and_then(|n| n.to_str()),
            ) {
                data.insert(format!("i18n/{name}"), Value::String(text));
            }
        }
    }
    let boot_log = assets_dir.join("misc").join("boot_log.txt");
    if let Ok(text) = fs::read_to_string(boot_log) {
        data.insert("misc/boot_log.txt".to_string(), Value::String(text));
    }
    data
}

fn build_shell_bootstrap(
    data_dir: &Path,
    layout: &daemon::RuntimeLayout,
    config_bootstrap: &Value,
    last_window_state: &Value,
    ws_url: &str,
) -> Result<Value, String> {
    let field =
        |name: &str, fallback: Value| config_bootstrap.get(name).cloned().unwrap_or(fallback);
    let paths = config_bootstrap.get("paths").cloned().unwrap_or_else(|| {
        json!({
            "userData": data_dir.to_string_lossy(),
            "themes": data_dir.join("themes").to_string_lossy(),
            "keyboards": data_dir.join("keyboards").to_string_lossy(),
            "fonts": data_dir.join("fonts").to_string_lossy(),
            "plugins": data_dir.join("plugins").to_string_lossy(),
            "settingsFile": data_dir.join("settings.json").to_string_lossy(),
            "shortcutsFile": data_dir.join("shortcuts.json").to_string_lossy(),
            "lastWindowStateFile": data_dir.join("lastWindowState.json").to_string_lossy(),
        })
    });

    let assets_data = Value::Object(load_assets_data(&layout.assets_dir));
    let argv: Vec<String> = std::env::args().collect();

    Ok(json!({
        "wsUrl": ws_url,
        "version": env!("CARGO_PKG_VERSION"),
        "argv": argv,
        "platform": platform_name(),
        "versions": { "tauri": "2" },
        "paths": paths,
        "settings": field("settings", json!({})),
        "shortcuts": field("shortcuts", json!([])),
        "themes": field("themes", json!({})),
        "keyboards": field("keyboards", json!({})),
        "fonts": field("fonts", json!([])),
        "overrides": field("overrides", json!({})),
        "username": username(),
        "uptimeSec": daemon::system_uptime_secs(),
        "assetsPath": layout.assets_dir.to_string_lossy(),
        "assetsData": assets_data,
        "lastWindowState": last_window_state,
    }))
}

fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn main() {
    // Migration must run before the daemon is started or lastWindowState is read.
    let isolated = option_env!("EDEX_ISOLATED_PREVIEW") == Some("1")
        || std::env::args().any(|arg| arg == "--preview-profile");
    let data_dir = if isolated {
        match data_migration::prepare_preview() {
            Ok(dir) => dir,
            Err(error) => {
                show_fatal_error(&format!(
                    "Could not prepare the isolated preview profile: {error}"
                ));
                std::process::exit(1);
            }
        }
    } else {
        data_migration::prepare().path
    };
    let last_state_file = data_dir.join("lastWindowState.json");

    let data_dir_for_setup = data_dir.clone();
    let last_state_file_for_setup = last_state_file.clone();

    // Fallback protocol roots: only user fonts and plugins are ever served.
    let protocol_roots = vec![data_dir.join("fonts"), data_dir.join("plugins")];

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }))
        .register_uri_scheme_protocol("edex", move |_ctx, request| {
            protocol::handle(&protocol_roots, &request)
        })
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::shell_win_minimize,
            commands::shell_win_is_fullscreen,
            commands::shell_win_set_fullscreen,
            commands::shell_win_is_maximized,
            commands::shell_win_unmaximize,
            commands::shell_win_get_size,
            commands::shell_win_set_size,
            commands::shell_win_get_bounds,
            commands::shell_win_set_bounds,
            commands::shell_win_toggle_devtools,
            commands::shell_get_displays,
            commands::shell_clipboard_read_text,
            commands::shell_clipboard_write_text,
            commands::shell_open_path,
            commands::shell_open_external,
            commands::shell_pick_folder,
            commands::shell_shortcuts_register,
            commands::shell_shortcuts_unregister_all,
            commands::shell_last_window_state_save,
            commands::shell_app_focus,
            commands::shell_app_quit,
            commands::shell_app_relaunch,
            dashboard::shell_dash_open,
            dashboard::shell_dash_presence,
            dashboard::shell_dash_publish,
            dashboard::shell_dash_record,
            dashboard::shell_dash_snapshot,
            dashboard::shell_dash_window,
            dashboard::shell_dash_configure,
            dashboard::shell_dash_peer,
            dashboard::shell_dash_security,
        ])
        .setup(move |app| {
            let setup_result: Result<(), Box<dyn std::error::Error>> = (|| {
            let handle = app.handle().clone();
            let layout = daemon::resolve_layout(&handle).map_err(boxed_error)?;

            // The asset protocol serves user fonts and plugins; scope it to
            // exactly those two directories (never the whole data dir).
            {
                let asset_scope = app.asset_protocol_scope();
                for dir in [
                    data_dir_for_setup.join("fonts"),
                    data_dir_for_setup.join("plugins"),
                ] {
                    fs::create_dir_all(&dir).map_err(|error| {
                        boxed_error(format!("create {}: {error}", dir.display()))
                    })?;
                    asset_scope.allow_directory(&dir, true).map_err(|error| {
                        boxed_error(format!("asset scope {}: {error}", dir.display()))
                    })?;
                }
            }

            let (daemon, config_bootstrap) =
                daemon::start(&handle, &data_dir_for_setup, &layout).map_err(boxed_error)?;

            let last_state = read_json_object(&last_state_file_for_setup);
            let settings = config_bootstrap
                .get("settings")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let shell_bootstrap = build_shell_bootstrap(
                &data_dir_for_setup,
                &layout,
                &config_bootstrap,
                &last_state,
                &daemon.ws_url,
            )
            .map_err(boxed_error)?;
            // WebView2 injects initialization scripts into every frame on Windows,
            // so expose the shell bootstrap (including the backend URL/token) only
            // to the top-level window; sandboxed plugin iframes get no secrets.
            let init_script = format!(
                "if (window.top === window) {{ window.__EDEX_SHELL__ = {}; }}",
                serde_json::to_string(&shell_bootstrap).map_err(|e| boxed_error(e.to_string()))?
            );

            let displays = placement::list_displays(&handle);
            let plan = placement::compute(&settings, &last_state, &displays);
            let allow_windowed = plan.allow_windowed;

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("eDEX-Nova")
                .inner_size(
                    if plan.bounds.width > 0 { plan.bounds.width as f64 } else { 960.0 },
                    if plan.bounds.height > 0 { plan.bounds.height as f64 } else { 540.0 },
                )
                .min_inner_size(640.0, 360.0)
                .resizable(allow_windowed)
                .decorations(allow_windowed)
                .visible(false)
                .background_color(Color(0, 0, 0, 255))
                .zoom_hotkeys_enabled(false)
                .initialization_script(init_script)
                .build()
                .map_err(|error| boxed_error(error.to_string()))?;

            eprintln!(
                "[eDEX-Nova] placement: display #{} {} bounds {}x{}+{}+{} fullscreen={} maximized={}",
                plan.display_index,
                plan.display_id,
                plan.bounds.width,
                plan.bounds.height,
                plan.bounds.x,
                plan.bounds.y,
                plan.fullscreen,
                plan.maximized
            );
            placement::apply(&window, &plan).map_err(boxed_error)?;

            let persister = window_state::WindowPersister::new(last_state_file_for_setup.clone());
            window_state::attach(
                &window,
                persister,
                last_state_file_for_setup.clone(),
                plan.initial_windowed_bounds,
            );

            app.manage(AppState {
                daemon,
                last_state_file: last_state_file_for_setup.clone(),
            });
            let dashboards = dashboard::Dashboards::new(data_dir_for_setup.clone(), layout.daemon_exe);
            dashboards.security.record("app_start");
            app.manage(dashboards);
            let handle_for_close = handle.clone();
            window.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    handle_for_close.exit(0);
                }
            });
            dashboard::restore(&handle);
            eprintln!("[eDEX-Nova] shell ready (data dir: {})", data_dir_for_setup.display());
            Ok(())
            })();
            if let Err(error) = setup_result {
                show_fatal_error(&error.to_string());
                std::process::exit(1);
            }
            Ok(())
        });

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(error) => {
            show_fatal_error(&error.to_string());
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            dashboard::shutdown(handle);
            if let Some(state) = handle.try_state::<AppState>() {
                state.daemon.shutdown();
            }
        }
    });
}
