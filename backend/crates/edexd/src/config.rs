//! Data directory layout, defaults, bundled-asset mirroring and config persistence.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Config {
    pub data_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub examples_dir: Option<PathBuf>,
    pub version: String,
}

impl Config {
    pub fn new(
        data_dir: PathBuf,
        assets_dir: PathBuf,
        examples_dir: Option<PathBuf>,
        version: String,
    ) -> Self {
        Self {
            data_dir,
            assets_dir,
            examples_dir,
            version,
        }
    }

    pub fn themes_dir(&self) -> PathBuf {
        self.data_dir.join("themes")
    }
    pub fn keyboards_dir(&self) -> PathBuf {
        self.data_dir.join("keyboards")
    }
    pub fn fonts_dir(&self) -> PathBuf {
        self.data_dir.join("fonts")
    }
    pub fn plugins_dir(&self) -> PathBuf {
        self.data_dir.join("plugins")
    }
    pub fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }
    pub fn shortcuts_path(&self) -> PathBuf {
        self.data_dir.join("shortcuts.json")
    }
    pub fn last_window_state_path(&self) -> PathBuf {
        self.data_dir.join("lastWindowState.json")
    }
    pub fn plugins_state_path(&self) -> PathBuf {
        self.data_dir.join("plugins.json")
    }
    pub fn plugin_settings_path(&self) -> PathBuf {
        self.data_dir.join("plugin-settings.json")
    }
    pub fn plugin_data_path(&self) -> PathBuf {
        self.data_dir.join("plugin-data.json")
    }
    pub fn secrets_path(&self) -> PathBuf {
        self.data_dir.join("secrets.json")
    }
    pub fn log_path(&self) -> PathBuf {
        self.data_dir.join("edex.log")
    }
    pub fn versions_log_path(&self) -> PathBuf {
        self.data_dir.join("versions_log.json")
    }

    pub fn paths_json(&self) -> Value {
        json!({
            "userData": self.data_dir.to_string_lossy(),
            "themes": self.themes_dir().to_string_lossy(),
            "keyboards": self.keyboards_dir().to_string_lossy(),
            "fonts": self.fonts_dir().to_string_lossy(),
            "plugins": self.plugins_dir().to_string_lossy(),
            "settingsFile": self.settings_path().to_string_lossy(),
            "shortcutsFile": self.shortcuts_path().to_string_lossy(),
            "lastWindowStateFile": self.last_window_state_path().to_string_lossy(),
        })
    }

    pub fn default_settings(&self) -> Value {
        let shell = if cfg!(windows) {
            "powershell.exe"
        } else {
            "bash"
        };
        json!({
            "shell": shell,
            "shellArgs": "",
            "cwd": self.data_dir.to_string_lossy(),
            "keyboard": "en-US",
            "autoKeyboardLayout": true,
            "keyboardFollowsSystem": true,
            "theme": "tron",
            "language": "en",
            "termFontSize": 15,
            "audio": true,
            "audioVolume": 1.0,
            "disableFeedbackAudio": false,
            "clockHours": 24,
            "pingAddr": "1.1.1.1",
            "port": 3000,
            "nointro": false,
            "nocursor": false,
            "forceFullscreen": true,
            "allowWindowed": false,
            "excludeThreadsFromToplist": true,
            "hideDotfiles": false,
            "fsListView": false,
            "layout": {
                "left": ["clock", "sysinfo", "hardwareInspector", "cpuinfo", "ramwatcher", "toplist"],
                "right": ["netstat", "conninfo", "gpuinfo", "diskusage", "thermals"]
            },
            "experimentalGlobeFeatures": false,
            "experimentalFeatures": false,
            "performanceMode": false,
            // Privacy: external lookups and update checks are explicit opt-ins.
            "externalIPLookup": false,
            "checkUpdates": false,
            // Explicit allowlist for local AI providers (HTTP loopback presets).
            "localNetworkAllowlist": crate::net::DEFAULT_LOCAL_ALLOWLIST,
            // The network globe is opt-in in 3.0: disabled by default, no GeoIP lookups.
            // NOTE: no "settingsVersion" here on purpose — its absence marks pre-3.0
            // settings files so sanitize_settings() can run the one-time migration.
            "globeMode": "off"
        })
    }

    pub fn default_shortcuts(&self) -> Value {
        json!([
            { "type": "app", "trigger": "Ctrl+Shift+C", "action": "COPY", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+V", "action": "PASTE", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Tab", "action": "NEXT_TAB", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+Tab", "action": "PREVIOUS_TAB", "enabled": true },
            { "type": "app", "trigger": "Ctrl+X", "action": "TAB_X", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+S", "action": "SETTINGS", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+K", "action": "SHORTCUTS", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+F", "action": "FUZZY_SEARCH", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+L", "action": "FS_LIST_VIEW", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+H", "action": "FS_DOTFILES", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+P", "action": "KB_PASSMODE", "enabled": true },
            { "type": "app", "trigger": "Ctrl+Shift+I", "action": "DEV_DEBUG", "enabled": false },
            { "type": "app", "trigger": "Ctrl+Shift+F5", "action": "DEV_RELOAD", "enabled": true },
            { "type": "shell", "trigger": "Ctrl+Shift+Alt+Space", "action": "neofetch", "linebreak": true, "enabled": false }
        ])
    }

    /// Creates directories, mirrors bundled themes/keyboards/fonts, writes default config files
    /// and updates the version history log.
    pub fn init(&self) {
        let _ = fs::create_dir_all(&self.data_dir);
        let _ = fs::create_dir_all(self.themes_dir());
        let _ = fs::create_dir_all(self.keyboards_dir());
        let _ = fs::create_dir_all(self.fonts_dir());
        let _ = fs::create_dir_all(self.plugins_dir());

        self.mirror_flat(&self.assets_dir.join("themes"), &self.themes_dir());
        self.mirror_flat(&self.assets_dir.join("kb_layouts"), &self.keyboards_dir());
        self.mirror_recursive(&self.assets_dir.join("fonts"), &self.fonts_dir());

        if !self.settings_path().exists() {
            let _ = write_pretty(&self.settings_path(), &self.default_settings());
        } else {
            // Persist one-time migrations (e.g. disabling the globe for pre-3.0 settings).
            let saved = read_json(&self.settings_path());
            let mut merged = self.default_settings();
            if let Some(saved) = saved {
                merge_objects(&mut merged, &saved);
                let before = merged.clone();
                sanitize_settings(&mut merged);
                if merged != before {
                    let _ = write_pretty(&self.settings_path(), &merged);
                }
            }
        }
        if !self.shortcuts_path().exists() {
            let _ = write_pretty(&self.shortcuts_path(), &self.default_shortcuts());
        }
        if !self.last_window_state_path().exists() {
            let _ = write_pretty(
                &self.last_window_state_path(),
                &json!({ "useFullscreen": true }),
            );
        }

        // Version history logging (kept from the 2.x main process).
        let mut history = read_json(&self.versions_log_path()).unwrap_or_else(|| json!({}));
        if let Some(obj) = history.as_object_mut() {
            let now = now_ms();
            match obj.get_mut(&self.version) {
                Some(entry) => {
                    if let Some(e) = entry.as_object_mut() {
                        e.insert("lastSeen".into(), json!(now));
                    }
                }
                None => {
                    obj.insert(
                        self.version.clone(),
                        json!({ "firstSeen": now, "lastSeen": now }),
                    );
                }
            }
        }
        let _ = write_pretty(&self.versions_log_path(), &history);
    }

    fn mirror_flat(&self, src: &Path, dst: &Path) {
        let Ok(entries) = fs::read_dir(src) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name() {
                    let target = dst.join(name);
                    if let Err(e) = fs::copy(&path, &target) {
                        eprintln!("[edexd] could not mirror {}: {e}", path.display());
                    }
                }
            }
        }
    }

    fn mirror_recursive(&self, src: &Path, dst: &Path) {
        let Ok(entries) = fs::read_dir(src) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name() else {
                continue;
            };
            let target = dst.join(name);
            if path.is_dir() {
                let _ = fs::create_dir_all(&target);
                self.mirror_recursive(&path, &target);
            } else if path.is_file() {
                if let Err(e) = fs::copy(&path, &target) {
                    eprintln!("[edexd] could not mirror {}: {e}", path.display());
                }
            }
        }
    }

    /// Saved settings merged over defaults (so new settings keys always exist).
    pub fn settings(&self) -> Value {
        let mut merged = self.default_settings();
        if let Some(saved) = read_json(&self.settings_path()) {
            merge_objects(&mut merged, &saved);
        }
        sanitize_settings(&mut merged);
        merged
    }

    pub fn save_settings(&self, settings: &Value) -> Result<Value, String> {
        let mut merged = self.default_settings();
        merge_objects(&mut merged, settings);
        sanitize_settings(&mut merged);
        write_pretty(&self.settings_path(), &merged)?;
        Ok(merged)
    }

    pub fn shortcuts(&self) -> Value {
        read_json(&self.shortcuts_path()).unwrap_or_else(|| self.default_shortcuts())
    }

    pub fn save_shortcuts(&self, shortcuts: &Value) -> Result<(), String> {
        write_pretty(&self.shortcuts_path(), shortcuts)
    }

    pub fn themes(&self) -> Map<String, Value> {
        read_json_dir(&self.themes_dir())
    }

    pub fn keyboards(&self) -> Map<String, Value> {
        read_json_dir(&self.keyboards_dir())
    }

    pub fn fonts(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.fonts_dir())
            .map(|entries| {
                entries
                    .flatten()
                    .filter(|e| e.path().is_file())
                    .filter_map(|e| e.file_name().into_string().ok())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }
}

/// Removes duplicate module ids from `layout.left` / `layout.right` (older builds could
/// persist duplicates, which made the renderer mount every module twice).
pub fn sanitize_settings(settings: &mut Value) {
    // Migration from 2.x: the network globe (and its GeoIP lookups) is opt-in from 3.0 on.
    let version = settings
        .get("settingsVersion")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    if version < 3 {
        settings["settingsVersion"] = json!(3);
        settings["globeMode"] = json!("off");
        if let Some(right) = settings
            .get_mut("layout")
            .and_then(|l| l.get_mut("right"))
            .and_then(|r| r.as_array_mut())
        {
            right.retain(|item| item.as_str() != Some("globe"));
        }
    }
    if let Some(layout) = settings.get_mut("layout").and_then(|l| l.as_object_mut()) {
        for (_slot, modules) in layout.iter_mut() {
            if let Some(list) = modules.as_array_mut() {
                let mut seen = std::collections::HashSet::new();
                list.retain(|item| match item.as_str() {
                    // `evaHud` is injected automatically while an EVA theme is active; never persist it.
                    Some(id) => id != "evaHud" && seen.insert(id.to_string()),
                    None => false,
                });
            }
        }
    }
}

pub fn merge_objects(base: &mut Value, over: &Value) {
    match (base, over) {
        (Value::Object(base_map), Value::Object(over_map)) => {
            for (k, v) in over_map {
                match base_map.get_mut(k) {
                    Some(existing) if existing.is_object() && v.is_object() => {
                        merge_objects(existing, v)
                    }
                    _ => {
                        base_map.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (base, over) => *base = over.clone(),
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn read_json(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn read_json_dir(dir: &Path) -> Map<String, Value> {
    let mut map = Map::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if let Some(value) = read_json(&path) {
            map.insert(stem.to_string(), value);
        }
    }
    map
}

pub fn write_pretty(path: &Path, value: &Value) -> Result<(), String> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .ok_or_else(|| "invalid config path".to_string())?;
    let temp = path.with_file_name(format!(
        "{file_name}.tmp-{}-{}",
        std::process::id(),
        TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| -> Result<(), std::io::Error> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(format!("{text}\n").as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && !name.contains("..") && !name.contains('/') && !name.contains('\\')
}
