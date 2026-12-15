// Global shortcuts, registered from the renderer's `shortcuts.json` list.
// Accelerators use the same syntax as Electron ("Ctrl+Shift+C", "Ctrl+Tab",
// "Ctrl+Shift+F5", ...). An app shortcut with action TAB_X expands into
// TAB_1..TAB_9 with the X placeholder replaced in the trigger, matching the
// Electron shell's behaviour.

use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn register(app: AppHandle, list: Vec<Value>) -> bool {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    for cut in list {
        if cut.get("enabled").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        let Some(trigger) = cut.get("trigger").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if trigger.is_empty() {
            continue;
        }
        let kind = cut.get("type").and_then(Value::as_str).unwrap_or("");
        let action = cut.get("action").and_then(Value::as_str).unwrap_or("");

        if kind == "app" && action == "TAB_X" && trigger.contains('X') {
            for index in 1..=9 {
                let accelerator = trigger.replace('X', &index.to_string());
                let mut payload = cut.clone();
                payload["action"] = Value::String(format!("TAB_{index}"));
                register_one(&app, &accelerator, payload);
            }
        } else {
            register_one(&app, trigger, cut.clone());
        }
    }
    true
}

fn register_one(app: &AppHandle, accelerator: &str, payload: Value) {
    let app_for_handler = app.clone();
    let result = app
        .global_shortcut()
        .on_shortcut(accelerator, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app_for_handler.emit("edex:shortcut-trigger", payload.clone());
            }
        });
    if let Err(error) = result {
        // Invalid or already-reserved accelerators must not prevent the rest of
        // the shortcuts from registering (Electron ignored these too).
        eprintln!("[eDEX-Nova] could not register global shortcut '{accelerator}': {error}");
    }
}

pub fn unregister_all(app: &AppHandle) -> bool {
    match app.global_shortcut().unregister_all() {
        Ok(()) => true,
        Err(error) => {
            eprintln!("[eDEX-Nova] could not unregister global shortcuts: {error}");
            false
        }
    }
}
