use crate::placement::{self, DisplayInfo, Rect};
use crate::{security_dashboard, window_state};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Panel {
    Hardware,
    Security,
}
impl Panel {
    fn index(self) -> usize {
        match self {
            Self::Hardware => 0,
            Self::Security => 1,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Hardware => "hardware",
            Self::Security => "security",
        }
    }
    fn page(self) -> &'static str {
        match self {
            Self::Hardware => "windows/hardware.html",
            Self::Security => "windows/security.html",
        }
    }
    fn from_label(label: &str) -> Result<Self, String> {
        match label {
            "hardware" => Ok(Self::Hardware),
            "security" => Ok(Self::Security),
            _ => Err("Dashboard window required".into()),
        }
    }
    fn other(self) -> Self {
        match self {
            Self::Hardware => Self::Security,
            Self::Security => Self::Hardware,
        }
    }
}
const PANELS: [Panel; 2] = [Panel::Hardware, Panel::Security];

#[derive(Debug, Default, PartialEq, Eq, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    #[default]
    Free,
    Horizontal,
    Vertical,
    Stack,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Preferences {
    display_id: Option<String>,
    bounds: Option<Rect>,
    layout: Layout,
    fullscreen: bool,
    always_on_top: bool,
    restore: bool,
    zoom: f64,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            display_id: None,
            bounds: None,
            layout: Layout::Free,
            fullscreen: false,
            always_on_top: false,
            restore: false,
            zoom: 1.0,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    display_id: Option<String>,
    layout: Layout,
    fullscreen: bool,
    always_on_top: bool,
    restore: bool,
    zoom: f64,
}

#[derive(Default)]
struct Models {
    theme: Value,
    hardware: Value,
    security: Value,
}
pub struct Dashboards {
    prefs_file: PathBuf,
    prefs: Mutex<[Preferences; 2]>,
    models: Mutex<Models>,
    pub security: security_dashboard::Security,
}
impl Dashboards {
    pub fn new(dir: PathBuf, daemon_exe: PathBuf) -> Self {
        let prefs_file = dir.join("dashboardWindows.json");
        let saved = window_state::read_state_file(&prefs_file);
        let prefs = PANELS.map(|panel| {
            let mut pref = serde_json::from_value::<Preferences>(saved[panel.label()].clone())
                .unwrap_or_default();
            if !pref.zoom.is_finite() {
                pref.zoom = 1.0;
            }
            pref.zoom = pref.zoom.clamp(0.75, 1.75);
            pref
        });
        Self {
            prefs_file,
            prefs: Mutex::new(prefs),
            models: Mutex::new(Models::default()),
            security: security_dashboard::Security::new(
                dir.join("dashboardEvents.json"),
                daemon_exe,
            ),
        }
    }
    fn prefs(&self, panel: Panel) -> Preferences {
        self.prefs.lock().unwrap()[panel.index()].clone()
    }
    fn save(&self, panel: Panel, pref: Preferences) {
        let mut prefs = self.prefs.lock().unwrap();
        prefs[panel.index()] = pref;
        window_state::save_window_state(
            &self.prefs_file,
            &json!({
                "hardware": prefs[0], "security": prefs[1]
            }),
        );
    }
}

fn display<'a>(
    displays: &'a [DisplayInfo],
    id: Option<&str>,
    bounds: Option<Rect>,
) -> Option<&'a DisplayInfo> {
    id.and_then(|id| displays.iter().find(|display| display.id == id))
        .or_else(|| bounds.and_then(|b| placement::display_for_bounds(displays, b)))
        .or_else(|| displays.iter().find(|display| display.primary))
        .or_else(|| displays.first())
}

fn window_bounds(window: &WebviewWindow) -> Option<Rect> {
    let point = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    (size.width > 0 && size.height > 0)
        .then(|| Rect::new(point.x, point.y, size.width, size.height))
}

fn fit(area: Rect, bounds: Rect) -> Rect {
    let width = bounds.width.clamp(1, area.width.max(1));
    let height = bounds.height.clamp(1, area.height.max(1));
    Rect::new(
        bounds.x.clamp(
            area.x,
            area.x
                .saturating_add(area.width.saturating_sub(width) as i32),
        ),
        bounds.y.clamp(
            area.y,
            area.y
                .saturating_add(area.height.saturating_sub(height) as i32),
        ),
        width,
        height,
    )
}

fn target(panel: Panel, work: Rect, saved: Option<Rect>, layout: Layout, scale: f64) -> Rect {
    match layout {
        Layout::Horizontal if work.width > 1 => {
            let left = work.width / 2;
            if panel == Panel::Hardware {
                Rect::new(work.x, work.y, left, work.height)
            } else {
                Rect::new(work.x + left as i32, work.y, work.width - left, work.height)
            }
        }
        Layout::Vertical if work.height > 1 => {
            let top = work.height / 2;
            if panel == Panel::Hardware {
                Rect::new(work.x, work.y, work.width, top)
            } else {
                Rect::new(work.x, work.y + top as i32, work.width, work.height - top)
            }
        }
        Layout::Stack => fit(work, work),
        _ => {
            let width = ((860.0 * scale) as u32).min(work.width);
            let height = ((620.0 * scale) as u32).min(work.height);
            let offset = if panel == Panel::Hardware { 0 } else { 28 };
            let centered = Rect::new(
                work.x + ((work.width - width) / 2) as i32 + offset,
                work.y + ((work.height - height) / 2) as i32 + offset,
                width,
                height,
            );
            fit(
                work,
                saved
                    .filter(|b| placement::intersects(*b, work))
                    .unwrap_or(centered),
            )
        }
    }
}

fn apply(
    window: &WebviewWindow,
    panel: Panel,
    pref: &Preferences,
    selected: Option<&DisplayInfo>,
) -> Result<(), String> {
    let error = |e: tauri::Error| e.to_string();
    if window.is_fullscreen().unwrap_or(false) {
        window.set_fullscreen(false).map_err(error)?;
    }
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(error)?;
    }
    if let Some(selected) = selected {
        let bounds = target(
            panel,
            selected.work_area,
            pref.bounds,
            pref.layout,
            selected.scale_factor,
        );
        placement::apply_outer_bounds(window, bounds)?;
    }
    window
        .set_always_on_top(pref.always_on_top)
        .map_err(error)?;
    window.set_zoom(pref.zoom).map_err(error)?;
    window.show().map_err(error)?;
    if pref.fullscreen {
        window.set_fullscreen(true).map_err(error)?;
    }
    Ok(())
}

pub fn save_current(app: &AppHandle, panel: Panel) {
    let Some(state) = app.try_state::<Dashboards>() else {
        return;
    };
    let Some(window) = app.get_webview_window(panel.label()) else {
        return;
    };
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let mut prefs = state.prefs(panel);
    prefs.fullscreen = window.is_fullscreen().unwrap_or(prefs.fullscreen);
    if !prefs.fullscreen && prefs.layout == Layout::Free {
        if let Some(bounds) = window_bounds(&window) {
            let monitors = placement::list_displays(app);
            if let Some(d) = display(&monitors, None, Some(bounds)) {
                if placement::intersects(d.bounds, bounds) {
                    prefs.display_id = Some(d.id.clone());
                    prefs.bounds = Some(bounds);
                }
            }
        }
    }
    state.save(panel, prefs);
}

fn open_panel(app: &AppHandle, panel: Panel, focus: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(panel.label()) {
        window.unminimize().map_err(|e| e.to_string())?;
        window.show().map_err(|e| e.to_string())?;
        if focus {
            window.set_focus().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let state = app.state::<Dashboards>();
    let pref = state.prefs(panel);
    let monitors = placement::list_displays(app);
    let selected = display(&monitors, pref.display_id.as_deref(), pref.bounds);
    let page = panel.page();
    let window = WebviewWindowBuilder::new(app, panel.label(), WebviewUrl::App(page.into()))
        .title(format!("eDEX-Nova · {}", panel.label().to_uppercase()))
        .inner_size(860.0, 620.0)
        .min_inner_size(340.0, 260.0)
        .visible(false)
        .focused(focus)
        .zoom_hotkeys_enabled(false)
        .on_navigation(move |url| {
            url.path().strip_prefix('/') == Some(page)
                && matches!(
                    (url.scheme(), url.host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                )
        })
        .build()
        .map_err(|e| e.to_string())?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::CloseRequested { .. }) {
            save_current(&handle, panel);
        }
    });
    if let Err(error) = apply(&window, panel, &pref, selected) {
        let _ = window.destroy();
        return Err(error);
    }
    if focus {
        let _ = window.set_focus();
    }
    Ok(())
}

pub fn restore(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        for panel in PANELS {
            if handle.state::<Dashboards>().prefs(panel).restore {
                if let Err(error) = open_panel(&handle, panel, false) {
                    eprintln!("Dashboard restore failed: {error}");
                }
            }
        }
    });
}

pub fn shutdown(app: &AppHandle) {
    for panel in PANELS {
        save_current(app, panel);
    }
    if let Some(state) = app.try_state::<Dashboards>() {
        state.security.record("app_exit");
    }
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Main window required".into())
    }
}

#[tauri::command]
pub async fn shell_dash_open(window: WebviewWindow, panel: Panel) -> Result<(), String> {
    main_only(&window)?;
    open_panel(window.app_handle(), panel, true)
}

#[tauri::command]
pub fn shell_dash_presence(window: WebviewWindow) -> Result<Value, String> {
    main_only(&window)?;
    let opened = |panel: Panel| {
        window
            .app_handle()
            .get_webview_window(panel.label())
            .is_some_and(|win| {
                win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(true)
            })
    };
    Ok(json!({ "hardware": opened(Panel::Hardware), "security": opened(Panel::Security) }))
}

fn merge_hardware(current: &mut Value, delta: Value) {
    // Replace each topic envelope (sample and timestamp) as a unit. Inventory
    // and samples from unrelated topics must never update its freshness.
    if !current.is_object() {
        *current = json!({});
    }
    if let (Some(current), Value::Object(delta)) = (current.as_object_mut(), delta) {
        current.extend(delta);
    }
}

#[tauri::command]
pub fn shell_dash_publish(
    window: WebviewWindow,
    channel: String,
    data: Value,
) -> Result<(), String> {
    main_only(&window)?;
    if !data.is_object() || data.to_string().len() > 131_072 {
        return Err("Invalid dashboard snapshot".into());
    }
    let state = window.state::<Dashboards>();
    let mut m = state.models.lock().map_err(|_| "Dashboard unavailable")?;
    match channel.as_str() {
        "theme" => m.theme = data,
        "hardware" => merge_hardware(&mut m.hardware, data),
        "security" => m.security = data,
        _ => return Err("Unknown dashboard channel".into()),
    }
    Ok(())
}

#[tauri::command]
pub fn shell_dash_record(window: WebviewWindow, event: String) -> Result<(), String> {
    main_only(&window)?;
    window.state::<Dashboards>().security.record(&event);
    Ok(())
}

#[tauri::command]
pub fn shell_dash_snapshot(window: WebviewWindow) -> Result<Value, String> {
    let panel = Panel::from_label(window.label())?;
    let state = window.state::<Dashboards>();
    let m = state.models.lock().map_err(|_| "Dashboard unavailable")?;
    let mut result = json!({ "theme": m.theme, "version": env!("CARGO_PKG_VERSION") });
    if panel == Panel::Hardware {
        result["hardware"] = m.hardware.clone();
    } else {
        result["app"] = m.security.clone();
        result["events"] = state.security.events();
    }
    Ok(result)
}

#[tauri::command]
pub fn shell_dash_window(window: WebviewWindow) -> Result<Value, String> {
    let panel = Panel::from_label(window.label())?;
    let app = window.app_handle();
    let state = app.state::<Dashboards>();
    let mut pref = state.prefs(panel);
    let monitors = placement::list_displays(app);
    if !window.is_minimized().unwrap_or(false) {
        let bounds = window_bounds(&window);
        let offscreen =
            bounds.is_some_and(|b| !monitors.iter().any(|d| placement::intersects(b, d.bounds)));
        let missing_fullscreen = pref.fullscreen
            && pref
                .display_id
                .as_ref()
                .is_some_and(|id| !monitors.iter().any(|d| &d.id == id));
        if offscreen || missing_fullscreen {
            if let Some(d) = display(&monitors, None, None) {
                pref.display_id = Some(d.id.clone());
                pref.bounds = None;
                apply(&window, panel, &pref, Some(d))?;
                state.save(panel, pref.clone());
            }
        }
    }
    let current_display =
        window_bounds(&window).and_then(|b| placement::display_for_bounds(&monitors, b));
    pref.fullscreen = window.is_fullscreen().unwrap_or(pref.fullscreen);
    Ok(
        json!({ "preferences": pref, "displays": monitors, "minimized": window.is_minimized().unwrap_or(false),
        "currentDisplay": current_display.map(|d| &d.id),
        "peerOpen": app.get_webview_window(panel.other().label()).is_some() }),
    )
}

#[tauri::command]
pub fn shell_dash_configure(window: WebviewWindow, options: Options) -> Result<(), String> {
    let panel = Panel::from_label(window.label())?;
    let app = window.app_handle();
    let state = app.state::<Dashboards>();
    let previous = state.prefs(panel);
    let monitors = placement::list_displays(app);
    if options
        .display_id
        .as_ref()
        .is_some_and(|id| !monitors.iter().any(|d| &d.id == id))
    {
        return Err("Display is no longer available".into());
    }
    if !options.zoom.is_finite() || !(0.75..=1.75).contains(&options.zoom) {
        return Err("Invalid dashboard zoom".into());
    }
    let bounds = if window.is_fullscreen().unwrap_or(false) || previous.layout != Layout::Free {
        previous.bounds
    } else {
        window_bounds(&window)
    };
    let selected = display(&monitors, options.display_id.as_deref(), bounds);
    let pref = Preferences {
        display_id: selected.map(|d| d.id.clone()),
        bounds,
        layout: options.layout,
        fullscreen: options.fullscreen,
        always_on_top: options.always_on_top,
        restore: options.restore,
        zoom: options.zoom,
    };
    apply(&window, panel, &pref, selected)?;
    state.save(panel, pref);
    Ok(())
}

#[tauri::command]
pub fn shell_dash_peer(window: WebviewWindow) -> Result<(), String> {
    let panel = Panel::from_label(window.label())?;
    let other = window
        .app_handle()
        .get_webview_window(panel.other().label())
        .ok_or("Other center is closed")?;
    other.unminimize().map_err(|e| e.to_string())?;
    other.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn shell_dash_security(window: WebviewWindow) -> Result<Value, String> {
    if Panel::from_label(window.label())? != Panel::Security {
        return Err("Security window required".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || app.state::<Dashboards>().security.snapshot())
        .await
        .map_err(|_| "Windows checks unavailable".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hardware_topic_timestamps_survive_other_topics_and_inventory() {
        let mut current = Value::Null;
        merge_hardware(
            &mut current,
            json!({
                "gpu": { "at": 1000, "value": [{ "temperature": 97 }] },
                "cpu": { "at": 1000, "value": { "load": 3 } }
            }),
        );
        merge_hardware(
            &mut current,
            json!({
                "cpu": { "at": 2000, "value": { "load": 20 } },
                "inventory": {"fans": []}
            }),
        );
        assert_eq!(current["gpu"]["at"], 1000);
        assert_eq!(current["cpu"]["at"], 2000);
        assert_eq!(current["inventory"], json!({ "fans": [] }));
        merge_hardware(
            &mut current,
            json!({
                "gpu": { "at": 3000, "value": [] }
            }),
        );
        assert_eq!(current["gpu"], json!({ "at": 3000, "value": [] }));
    }

    #[test]
    fn tile_two_centers_on_a_negative_origin_display() {
        let work = Rect::new(-1921, -60, 1921, 1001);
        let a = target(Panel::Hardware, work, None, Layout::Horizontal, 1.5);
        let b = target(Panel::Security, work, None, Layout::Horizontal, 1.5);
        assert_eq!(a.width + b.width, work.width);
        assert_eq!(a.x + a.width as i32, b.x);
        assert!(!placement::intersects(a, b));
        let a = target(Panel::Hardware, work, None, Layout::Vertical, 1.5);
        let b = target(Panel::Security, work, None, Layout::Vertical, 1.5);
        assert_eq!(a.height + b.height, work.height);
        assert_eq!(a.y + a.height as i32, b.y);
    }
    #[test]
    fn free_window_fits_work_area_and_offscreen_bounds_do_not_survive() {
        let work = Rect::new(-1280, 0, 1280, 680);
        let saved = Rect::new(4000, 500, 3000, 1000);
        let corrected = target(Panel::Security, work, Some(saved), Layout::Free, 1.25);
        assert_eq!(fit(work, corrected), corrected);
        assert!(!placement::intersects(saved, corrected));
    }
}
