//! Plugin discovery, installation and per-plugin settings/data storage.

use crate::config::{now_ms, read_json, write_pretty, Config};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

const KNOWN_PERMISSIONS: &[&str] = &[
    "systeminfo",
    "fs:read",
    "fs:write",
    "terminal:write",
    "network",
    "settings",
    "secrets",
    "gpu",
];

pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && !id.contains("..")
        && id
            .chars()
            .next()
            .map(|c| c.is_ascii_alphanumeric())
            .unwrap_or(false)
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn valid_relative(path: &str) -> bool {
    !path.is_empty() && !path.contains("..") && !Path::new(path).is_absolute()
}

pub fn validate_manifest(manifest: &Value) -> Result<Value, String> {
    let obj = manifest
        .as_object()
        .ok_or("plugin.json must be an object")?;
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if !valid_id(id) {
        return Err("Invalid or missing plugin id".into());
    }
    let name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if name.is_empty() {
        return Err("Missing plugin name".into());
    }
    let main = obj.get("main").and_then(|v| v.as_str()).unwrap_or("");
    if !valid_relative(main) {
        return Err("Invalid plugin entry point".into());
    }
    if let Some(perms) = obj.get("permissions") {
        let arr = perms.as_array().ok_or("permissions must be an array")?;
        let unknown: Vec<String> = arr
            .iter()
            .filter_map(|p| p.as_str())
            .filter(|p| !KNOWN_PERMISSIONS.contains(p))
            .map(|p| p.to_string())
            .collect();
        if !unknown.is_empty() {
            return Err(format!("Unknown permissions: {}", unknown.join(", ")));
        }
    }
    if let Some(styles) = obj.get("styles") {
        let arr = styles.as_array().ok_or("styles must be an array")?;
        if arr
            .iter()
            .any(|s| s.as_str().map(|s| !valid_relative(s)).unwrap_or(true))
        {
            return Err("Invalid style path".into());
        }
    }
    Ok(manifest.clone())
}

fn read_manifest(dir: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(dir.join("plugin.json")).map_err(|e| e.to_string())?;
    let manifest: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    validate_manifest(&manifest)
}

fn read_map(path: &Path) -> Map<String, Value> {
    match read_json(path) {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

pub fn list(cfg: &Config) -> Value {
    let plugins_dir = cfg.plugins_dir();
    let _ = fs::create_dir_all(&plugins_dir);
    let state = read_map(&cfg.plugins_state_path());
    let mut plugins = Vec::new();
    let Ok(entries) = fs::read_dir(&plugins_dir) else {
        return Value::Array(plugins);
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        match read_manifest(&dir) {
            Ok(manifest) => {
                let mut obj = manifest.as_object().cloned().unwrap_or_default();
                let id = obj
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let enabled = state
                    .get(&id)
                    .and_then(|v| v.get("enabled"))
                    .map(|v| v.as_bool().unwrap_or(true))
                    .unwrap_or(true);
                let installed_at = state
                    .get(&id)
                    .and_then(|v| v.get("installedAt"))
                    .cloned()
                    .unwrap_or(Value::Null);
                let styles = obj
                    .get("styles")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let style_paths: Vec<Value> = styles
                    .iter()
                    .filter_map(|s| s.as_str())
                    .map(|s| Value::String(dir.join(s).to_string_lossy().to_string()))
                    .collect();
                let main = obj
                    .get("main")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                obj.insert(
                    "dir".into(),
                    Value::String(dir.to_string_lossy().to_string()),
                );
                obj.insert(
                    "mainPath".into(),
                    Value::String(dir.join(main).to_string_lossy().to_string()),
                );
                obj.insert("stylePaths".into(), Value::Array(style_paths));
                obj.insert("enabled".into(), Value::Bool(enabled));
                obj.insert("installedAt".into(), installed_at);
                plugins.push(Value::Object(obj));
            }
            Err(error) => {
                plugins.push(json!({
                    "id": dir_name,
                    "name": dir_name,
                    "dir": dir.to_string_lossy(),
                    "enabled": false,
                    "invalid": true,
                    "error": error
                }));
            }
        }
    }
    Value::Array(plugins)
}

pub fn set_enabled(cfg: &Config, id: &str, enabled: bool) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("Invalid plugin id".into());
    }
    let mut state = read_map(&cfg.plugins_state_path());
    let entry = state.entry(id.to_string()).or_insert_with(|| json!({}));
    if let Some(obj) = entry.as_object_mut() {
        obj.insert("enabled".into(), Value::Bool(enabled));
    }
    write_pretty(&cfg.plugins_state_path(), &Value::Object(state))?;
    Ok(Value::Bool(true))
}

pub fn folder(cfg: &Config, id: Option<&str>) -> Result<Value, String> {
    let dir = cfg.plugins_dir();
    let _ = fs::create_dir_all(&dir);
    let target = match id {
        Some(id) if !id.is_empty() => {
            if !valid_id(id) {
                return Err("Invalid plugin id".into());
            }
            dir.join(id)
        }
        _ => dir,
    };
    Ok(Value::String(target.to_string_lossy().to_string()))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else {
            fs::copy(&path, &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn install_source(cfg: &Config, source: &Path) -> Result<Value, String> {
    let manifest = read_manifest(source)?;
    let id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let plugins_dir = cfg.plugins_dir();
    fs::create_dir_all(&plugins_dir).map_err(|e| e.to_string())?;
    let destination: PathBuf = plugins_dir.join(&id);
    if destination.exists() {
        fs::remove_dir_all(&destination).map_err(|e| e.to_string())?;
    }
    copy_dir_recursive(source, &destination)?;

    let mut state = read_map(&cfg.plugins_state_path());
    state.insert(
        id.clone(),
        json!({ "enabled": true, "installedAt": now_ms() }),
    );
    write_pretty(&cfg.plugins_state_path(), &Value::Object(state))?;

    let mut obj = manifest.as_object().cloned().unwrap_or_default();
    obj.insert(
        "dir".into(),
        Value::String(destination.to_string_lossy().to_string()),
    );
    obj.insert("enabled".into(), Value::Bool(true));
    let main = obj
        .get("main")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let style_paths: Vec<Value> = obj
        .get("styles")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|s| s.as_str())
        .map(|s| Value::String(destination.join(s).to_string_lossy().to_string()))
        .collect();
    obj.insert(
        "mainPath".into(),
        Value::String(destination.join(main).to_string_lossy().to_string()),
    );
    obj.insert("stylePaths".into(), Value::Array(style_paths));
    Ok(Value::Object(obj))
}

pub fn install_from_folder(cfg: &Config, source: &str) -> Result<Value, String> {
    install_source(cfg, Path::new(source))
}

pub fn install_bundled(cfg: &Config, name: &str) -> Result<Value, String> {
    if !valid_id(name) {
        return Err("Invalid example name".into());
    }
    let root = cfg
        .examples_dir
        .clone()
        .ok_or("Bundled plugins directory is not configured")?;
    install_source(cfg, &root.join(name))
}

pub fn get_map_entry(_cfg: &Config, file: PathBuf, id: &str) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("Invalid plugin id".into());
    }
    let map = read_map(&file);
    Ok(map.get(id).cloned().unwrap_or_else(|| json!({})))
}

pub fn set_map_entry(cfg: &Config, file: PathBuf, id: &str, data: &Value) -> Result<Value, String> {
    let _ = cfg;
    if !valid_id(id) {
        return Err("Invalid plugin id".into());
    }
    let mut map = read_map(&file);
    map.insert(id.to_string(), data.clone());
    write_pretty(&file, &Value::Object(map))?;
    Ok(Value::Bool(true))
}
