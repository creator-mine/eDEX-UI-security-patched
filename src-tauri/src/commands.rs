// Tauri commands exposed to the renderer as the shell half of `window.edex`.
// Every command validates its inputs and returns a Result; fire-and-forget
// callers in the adapter log failures without crashing the UI.

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::placement::{self, DisplayInfo, Rect};
use crate::{open, shortcuts, window_state, AppState};

fn error_text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn validate_dimension(value: f64) -> Result<u32, String> {
    if !value.is_finite() || value < 1.0 || value > 100_000.0 {
        return Err(format!("invalid window dimension: {value}"));
    }
    Ok(value.round() as u32)
}

fn validate_coordinate(value: f64) -> Result<i32, String> {
    if !value.is_finite() || value.abs() > 1_000_000.0 {
        return Err(format!("invalid window coordinate: {value}"));
    }
    Ok(value.round() as i32)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundsArg {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
}

// --- window ----------------------------------------------------------------

#[tauri::command]
pub fn shell_win_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(error_text)
}

#[tauri::command]
pub fn shell_win_is_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(error_text)
}

#[tauri::command]
pub fn shell_win_set_fullscreen(window: WebviewWindow, value: bool) -> Result<(), String> {
    window.set_fullscreen(value).map_err(error_text)
}

#[tauri::command]
pub fn shell_win_is_maximized(window: WebviewWindow) -> Result<bool, String> {
    window.is_maximized().map_err(error_text)
}

#[tauri::command]
pub fn shell_win_unmaximize(window: WebviewWindow) -> Result<(), String> {
    window.unmaximize().map_err(error_text)
}

#[tauri::command]
pub fn shell_win_get_size(window: WebviewWindow) -> Result<[u32; 2], String> {
    let size = window.outer_size().map_err(error_text)?;
    Ok([size.width, size.height])
}

#[tauri::command]
pub fn shell_win_set_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let width = validate_dimension(width)?;
    let height = validate_dimension(height)?;
    // Electron's setSize works in outer window pixels, like getSize/getBounds.
    placement::set_outer_size(&window, width, height)
}

#[tauri::command]
pub fn shell_win_get_bounds(window: WebviewWindow) -> Result<Rect, String> {
    let position = window.outer_position().map_err(error_text)?;
    let size = window.outer_size().map_err(error_text)?;
    Ok(Rect::new(position.x, position.y, size.width, size.height))
}

#[tauri::command]
pub fn shell_win_set_bounds(window: WebviewWindow, bounds: BoundsArg) -> Result<(), String> {
    let current_position = window.outer_position().map_err(error_text)?;
    let current_size = window.outer_size().map_err(error_text)?;

    let x = match bounds.x {
        Some(value) => validate_coordinate(value)?,
        None => current_position.x,
    };
    let y = match bounds.y {
        Some(value) => validate_coordinate(value)?,
        None => current_position.y,
    };
    let width = match bounds.width {
        Some(value) => validate_dimension(value)?,
        None => current_size.width.max(1),
    };
    let height = match bounds.height {
        Some(value) => validate_dimension(value)?,
        None => current_size.height.max(1),
    };

    placement::apply_outer_bounds(&window, Rect::new(x, y, width, height))
}

#[tauri::command]
pub fn shell_win_toggle_devtools(window: WebviewWindow) {
    #[cfg(feature = "devtools")]
    {
        if window.is_devtools_open() {
            window.close_devtools();
        } else {
            window.open_devtools();
        }
    }
    #[cfg(not(feature = "devtools"))]
    {
        let _ = window;
    }
}

// --- screen ----------------------------------------------------------------

#[tauri::command]
pub fn shell_get_displays(window: WebviewWindow) -> Vec<DisplayInfo> {
    placement::list_displays(window.app_handle())
}

// --- clipboard -------------------------------------------------------------

#[tauri::command]
pub fn shell_clipboard_read_text() -> String {
    arboard::Clipboard::new()
        .ok()
        .and_then(|mut clipboard| clipboard.get_text().ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn shell_clipboard_write_text(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(error_text)?;
    clipboard.set_text(text).map_err(error_text)
}

// --- shell.open* / dialog --------------------------------------------------

#[tauri::command]
pub fn shell_open_path(path: String) -> Result<(), String> {
    open::open_path(&path)
}

#[tauri::command]
pub fn shell_open_external(url: String) -> Result<(), String> {
    open::open_external(&url)
}

#[tauri::command]
pub fn shell_pick_folder(title: Option<String>) -> Option<String> {
    let mut dialog = rfd::FileDialog::new();
    if let Some(title) = title
        .as_deref()
        .map(str::trim)
        .filter(|title| !title.is_empty())
    {
        dialog = dialog.set_title(title);
    }
    dialog
        .pick_folder()
        .map(|path| path.to_string_lossy().into_owned())
}

// --- global shortcuts ------------------------------------------------------

#[tauri::command]
pub fn shell_shortcuts_register(app: AppHandle, list: Vec<Value>) -> bool {
    shortcuts::register(app, list)
}

#[tauri::command]
pub fn shell_shortcuts_unregister_all(app: AppHandle) -> bool {
    shortcuts::unregister_all(&app)
}

// --- last window state (renderer save; Rust owns the event-driven writes) ---

#[tauri::command]
pub fn shell_last_window_state_save(app: AppHandle, state: Value) -> bool {
    let Some(app_state) = app.try_state::<AppState>() else {
        return false;
    };
    window_state::save_window_state(&app_state.last_state_file, &state)
}

// --- app -------------------------------------------------------------------

#[tauri::command]
pub fn shell_app_focus(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn shell_app_quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn shell_app_relaunch(app: AppHandle) {
    // Stop the daemon before exec'ing the new process so its watchdog does not
    // treat the restart as an unexpected parent death.
    if let Some(state) = app.try_state::<AppState>() {
        state.daemon.shutdown();
    }
    app.restart();
}
