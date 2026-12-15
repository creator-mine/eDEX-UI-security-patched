// Window state persistence and renderer window events.
//
// Rust owns lastWindowState.json: every resize/move/maximize/fullscreen change
// refreshes the physical-pixel snapshot and schedules a debounced (350 ms)
// atomic write; closing flushes immediately. The renderer receives one
// `edex:win-event` payload per change (type, size, bounds, isFullScreen,
// isMaximized, displayId) and no longer needs synchronous window getters for
// its resize handler.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

use crate::placement::{self, Rect};

const DEBOUNCE: Duration = Duration::from_millis(350);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WinEventPayload {
    #[serde(rename = "type")]
    pub event_type: String,
    pub size: [u32; 2],
    pub bounds: Rect,
    pub is_full_screen: bool,
    pub is_maximized: bool,
    pub display_id: Option<String>,
}

enum PersistMsg {
    Schedule(String),
    FlushNow(String),
}

#[derive(Clone)]
pub struct WindowPersister {
    tx: Arc<Mutex<Sender<PersistMsg>>>,
}

impl WindowPersister {
    pub fn new(file: PathBuf) -> Self {
        let (tx, rx) = mpsc::channel::<PersistMsg>();
        thread::spawn(move || worker(file, rx));
        Self {
            tx: Arc::new(Mutex::new(tx)),
        }
    }

    fn schedule(&self, data: String) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(PersistMsg::Schedule(data));
        }
    }

    fn flush(&self, data: String) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(PersistMsg::FlushNow(data));
        }
    }
}

fn worker(file: PathBuf, rx: mpsc::Receiver<PersistMsg>) {
    let mut pending: Option<String> = None;
    loop {
        let message = if pending.is_some() {
            match rx.recv_timeout(DEBOUNCE) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => {
                    if let Some(data) = pending.take() {
                        write_atomic(&file, &data);
                    }
                    None
                }
                Err(RecvTimeoutError::Disconnected) => {
                    if let Some(data) = pending.take() {
                        write_atomic(&file, &data);
                    }
                    break;
                }
            }
        } else {
            match rx.recv() {
                Ok(message) => Some(message),
                Err(_) => break,
            }
        };
        match message {
            Some(PersistMsg::Schedule(data)) => pending = Some(data),
            Some(PersistMsg::FlushNow(data)) => {
                pending = None;
                write_atomic(&file, &data);
            }
            None => {}
        }
    }
}

fn write_atomic(file: &Path, data: &str) {
    if let Some(parent) = file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = file.with_extension("json.tmp");
    if fs::write(&tmp, data).is_ok() && fs::rename(&tmp, file).is_err() {
        let _ = fs::remove_file(&tmp);
    }
}

pub fn read_state_file(file: &Path) -> Value {
    fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(|value| value.is_object())
        .unwrap_or_else(|| json!({}))
}

/// Merges top-level keys into lastWindowState.json (used by the renderer's
/// `lastWindowState.save` command, mirroring Electron's IPC handler).
pub fn save_window_state(file: &Path, update: &Value) -> bool {
    let Some(update) = update.as_object() else {
        return false;
    };
    let mut existing = read_state_file(file);
    let Some(existing) = existing.as_object_mut() else {
        return false;
    };
    for (key, value) in update {
        existing.insert(key.clone(), value.clone());
    }
    let text = match serde_json::to_string_pretty(existing) {
        Ok(text) => text,
        Err(_) => return false,
    };
    write_atomic(file, &text);
    true
}

#[derive(Debug, Clone)]
struct Metrics {
    bounds: Rect,
    fullscreen: bool,
    maximized: bool,
    display_id: Option<String>,
}

#[derive(Debug, Clone)]
struct PendingRestore {
    target: Rect,
    attempts: u8,
    expires: std::time::Instant,
}

struct Tracker {
    seeded: bool,
    bounds: Rect,
    fullscreen: bool,
    maximized: bool,
    display_id: Option<String>,
    last_windowed_bounds: Option<Rect>,
    /// Set when leaving fullscreen. Windows/Tauri may restore their own
    /// pre-fullscreen placement after our restore call; this lets the next
    /// resize event re-apply the saved windowed bounds once more.
    pending_restore: Option<PendingRestore>,
}

fn read_metrics(window: &WebviewWindow) -> Metrics {
    let size = window
        .outer_size()
        .unwrap_or_else(|_| PhysicalSize::new(0, 0));
    let position = window
        .outer_position()
        .unwrap_or_else(|_| PhysicalPosition::new(0, 0));
    let bounds = Rect::new(position.x, position.y, size.width, size.height);
    let displays = placement::list_displays(window.app_handle());
    let display_id =
        placement::display_for_bounds(&displays, bounds).map(|display| display.id.clone());
    Metrics {
        bounds,
        fullscreen: window.is_fullscreen().unwrap_or(false),
        maximized: window.is_maximized().unwrap_or(false),
        display_id,
    }
}

fn payload(kind: &str, metrics: &Metrics) -> WinEventPayload {
    WinEventPayload {
        event_type: kind.to_string(),
        size: [metrics.bounds.width, metrics.bounds.height],
        bounds: metrics.bounds,
        is_full_screen: metrics.fullscreen,
        is_maximized: metrics.maximized,
        display_id: metrics.display_id.clone(),
    }
}

fn emit(window: &WebviewWindow, kind: &str, metrics: &Metrics) {
    let _ = window.emit("edex:win-event", payload(kind, metrics));
}

fn build_state(
    window: &WebviewWindow,
    tracker: &Arc<Mutex<Tracker>>,
    file: &Path,
) -> Option<String> {
    let metrics = read_metrics(window);
    let displays = placement::list_displays(window.app_handle());
    let display = placement::display_for_bounds(&displays, metrics.bounds);
    let last_windowed_bounds = tracker.lock().ok().and_then(|t| t.last_windowed_bounds);
    let mut state = read_state_file(file);
    let object = state.as_object_mut()?;
    object.insert("useFullscreen".into(), json!(metrics.fullscreen));
    object.insert("isMaximized".into(), json!(metrics.maximized));
    if let Some(display) = display {
        object.insert("displayId".into(), json!(display.id));
        object.insert(
            "displayBounds".into(),
            placement::rect_to_value(display.bounds),
        );
    }
    if let Some(bounds) = last_windowed_bounds {
        object.insert("bounds".into(), placement::rect_to_value(bounds));
    }
    serde_json::to_string_pretty(&state).ok()
}

fn schedule_persist(
    window: &WebviewWindow,
    persister: &WindowPersister,
    tracker: &Arc<Mutex<Tracker>>,
    file: &Path,
) {
    if let Some(data) = build_state(window, tracker, file) {
        persister.schedule(data);
    }
}

fn refresh(
    window: &WebviewWindow,
    persister: &WindowPersister,
    file: &Path,
    tracker: &Arc<Mutex<Tracker>>,
    emit_events: bool,
) {
    let metrics = read_metrics(window);
    let previous = {
        let Ok(guard) = tracker.lock() else { return };
        (
            guard.seeded,
            guard.bounds,
            guard.fullscreen,
            guard.maximized,
            guard.display_id.clone(),
        )
    };
    let (seeded, old_bounds, old_fullscreen, old_maximized, old_display_id) = previous;

    if !seeded {
        if let Ok(mut guard) = tracker.lock() {
            guard.seeded = true;
            guard.bounds = metrics.bounds;
            guard.fullscreen = metrics.fullscreen;
            guard.maximized = metrics.maximized;
            guard.display_id = metrics.display_id.clone();
            if !metrics.fullscreen
                && !metrics.maximized
                && metrics.bounds.width > 0
                && metrics.bounds.height > 0
            {
                guard.last_windowed_bounds = Some(metrics.bounds);
            }
        }
        schedule_persist(window, persister, tracker, file);
        return;
    }

    // Restore the saved windowed (outer) geometry when leaving fullscreen. The
    // window manager otherwise keeps monitor-sized fullscreen bounds. Fall back
    // to 960x540 at the current position when no saved bounds intersect a
    // connected display.
    let mut current = metrics;
    if old_fullscreen && !current.fullscreen {
        let candidate = tracker.lock().ok().and_then(|t| t.last_windowed_bounds);
        let displays = placement::list_displays(window.app_handle());
        let target = candidate
            .filter(|saved| {
                saved.width > 0
                    && saved.height > 0
                    && displays
                        .iter()
                        .any(|display| placement::intersects(*saved, display.bounds))
            })
            .unwrap_or_else(|| Rect::new(current.bounds.x, current.bounds.y, 960, 540));
        let _ = placement::apply_outer_bounds(window, target);
        if let Ok(mut guard) = tracker.lock() {
            guard.pending_restore = Some(PendingRestore {
                target,
                attempts: 3,
                // Keep the guard for a short grace period even after the target
                // is reached: Tauri/Windows may perform their own fullscreen-exit
                // placement shortly after ours.
                expires: std::time::Instant::now() + Duration::from_millis(1000),
            });
        }
        current = read_metrics(window);
    } else if !current.fullscreen && !old_fullscreen {
        // Re-apply the restored windowed bounds if the window manager/Tauri
        // performed its own fullscreen-exit placement after ours. The guard
        // expires so a user resize shortly after leaving fullscreen is not
        // fought indefinitely.
        let pending = tracker.lock().ok().and_then(|t| t.pending_restore.clone());
        if let Some(mut pending) = pending {
            if std::time::Instant::now() > pending.expires {
                if let Ok(mut guard) = tracker.lock() {
                    guard.pending_restore = None;
                }
            } else if current.bounds != pending.target && pending.attempts > 0 {
                pending.attempts -= 1;
                if let Err(error) = placement::apply_outer_bounds(window, pending.target) {
                    eprintln!("[eDEX-Nova] could not restore windowed bounds: {error}");
                }
                current = read_metrics(window);
                if let Ok(mut guard) = tracker.lock() {
                    guard.pending_restore = if pending.attempts > 0 {
                        Some(pending)
                    } else {
                        None
                    };
                }
            }
        }
    } else if current.fullscreen {
        if let Ok(mut guard) = tracker.lock() {
            guard.pending_restore = None;
        }
    }

    if emit_events {
        let geometry_changed = current.bounds != old_bounds
            || current.display_id != old_display_id
            || current.fullscreen != old_fullscreen
            || current.maximized != old_maximized;
        if geometry_changed {
            emit(window, "resize", &current);
        }
        if old_maximized != current.maximized {
            emit(
                window,
                if current.maximized {
                    "maximize"
                } else {
                    "unmaximize"
                },
                &current,
            );
        }
        if old_fullscreen != current.fullscreen {
            emit(
                window,
                if current.fullscreen {
                    "enter-full-screen"
                } else {
                    "leave-full-screen"
                },
                &current,
            );
        }
    }

    if let Ok(mut guard) = tracker.lock() {
        guard.bounds = current.bounds;
        guard.fullscreen = current.fullscreen;
        guard.maximized = current.maximized;
        guard.display_id = current.display_id.clone();
        if !current.fullscreen
            && !current.maximized
            && current.bounds.width > 0
            && current.bounds.height > 0
        {
            guard.last_windowed_bounds = Some(current.bounds);
        }
    }
    schedule_persist(window, persister, tracker, file);
}

fn handle_event(
    window: &WebviewWindow,
    persister: &WindowPersister,
    file: &Path,
    tracker: &Arc<Mutex<Tracker>>,
    event: &WindowEvent,
) {
    match event {
        WindowEvent::Resized(_)
        | WindowEvent::Moved(_)
        | WindowEvent::ScaleFactorChanged { .. } => {
            refresh(window, persister, file, tracker, true);
        }
        WindowEvent::Focused(focused) => {
            refresh(window, persister, file, tracker, true);
            let metrics = read_metrics(window);
            emit(window, if *focused { "focus" } else { "blur" }, &metrics);
        }
        WindowEvent::CloseRequested { .. } => {
            refresh(window, persister, file, tracker, false);
            if let Some(data) = build_state(window, tracker, file) {
                persister.flush(data);
            }
        }
        _ => {}
    }
}

pub fn attach(
    window: &WebviewWindow,
    persister: WindowPersister,
    file: PathBuf,
    initial_windowed_bounds: Option<Rect>,
) {
    let tracker = Arc::new(Mutex::new(Tracker {
        seeded: false,
        bounds: Rect::new(0, 0, 0, 0),
        fullscreen: false,
        maximized: false,
        display_id: None,
        last_windowed_bounds: initial_windowed_bounds,
        pending_restore: None,
    }));

    let window_for_cb = window.clone();
    let persister_for_cb = persister.clone();
    let file_for_cb = file.clone();
    let tracker_for_cb = tracker.clone();
    window.on_window_event(move |event| {
        handle_event(
            &window_for_cb,
            &persister_for_cb,
            &file_for_cb,
            &tracker_for_cb,
            event,
        );
    });

    refresh(window, &persister, &file, &tracker, false);
}
