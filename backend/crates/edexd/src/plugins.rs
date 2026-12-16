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

const MAX_PLUGIN_FILES: usize = 500;
const MAX_PLUGIN_BYTES: u64 = 50 * 1024 * 1024;
const MAX_PLUGIN_DEPTH: usize = 16;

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

pub fn manifest_for(cfg: &Config, id: &str) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("Invalid plugin id".into());
    }
    read_manifest(&cfg.plugins_dir().join(id))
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
        let dir_name = entry.file_name().to_string_lossy().to_string();
        if !dir.is_dir() || dir_name.starts_with('.') || dir_name.starts_with("installing-") {
            continue;
        }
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
                    .map(|v| v.as_bool().unwrap_or(false))
                    .unwrap_or(false);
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
    let dir = cfg.plugins_dir().join(id);
    if !dir.join("plugin.json").is_file() {
        return Err("Plugin is not installed".into());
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

fn reject_reparse(meta: &fs::Metadata, path: &Path) -> Result<(), String> {
    if meta.file_type().is_symlink() {
        return Err(format!("Plugin links are forbidden: {}", path.display()));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT covers junctions and other reparse points.
        if meta.file_attributes() & 0x400 != 0 {
            return Err(format!(
                "Plugin reparse points are forbidden: {}",
                path.display()
            ));
        }
    }
    Ok(())
}

struct CopyBudget {
    files: usize,
    bytes: u64,
}

fn copy_dir_recursive(
    src: &Path,
    dst: &Path,
    depth: usize,
    budget: &mut CopyBudget,
) -> Result<(), String> {
    if depth > MAX_PLUGIN_DEPTH {
        return Err("Plugin directory is too deep".into());
    }
    let root_meta = fs::symlink_metadata(src).map_err(|e| e.to_string())?;
    reject_reparse(&root_meta, src)?;
    if !root_meta.is_dir() {
        return Err("Plugin source is not a directory".into());
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        reject_reparse(&metadata, &path)?;
        let target = dst.join(entry.file_name());
        if metadata.is_dir() {
            copy_dir_recursive(&path, &target, depth + 1, budget)?;
        } else if metadata.is_file() {
            budget.files = budget.files.saturating_add(1);
            budget.bytes = budget.bytes.saturating_add(metadata.len());
            if budget.files > MAX_PLUGIN_FILES {
                return Err("Plugin has too many files".into());
            }
            if budget.bytes > MAX_PLUGIN_BYTES {
                return Err("Plugin is too large".into());
            }
            fs::copy(&path, &target).map_err(|e| e.to_string())?;
        } else {
            return Err("Unsupported plugin entry".into());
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
        return Err("Plugin is already installed; remove it explicitly before reinstalling".into());
    }
    let temp = plugins_dir.join(format!(
        "installing-{}-{}-{}",
        id,
        std::process::id(),
        now_ms()
    ));
    if temp.exists() {
        let _ = fs::remove_dir_all(&temp);
    }
    let install_result = (|| -> Result<(), String> {
        let mut budget = CopyBudget { files: 0, bytes: 0 };
        copy_dir_recursive(source, &temp, 0, &mut budget)?;
        // Validate the copied manifest (catches a source changing during copy).
        let copied_manifest = read_manifest(&temp)?;
        if copied_manifest.get("id").and_then(Value::as_str) != Some(id.as_str()) {
            return Err("Plugin manifest changed during install".into());
        }
        fs::rename(&temp, &destination).map_err(|e| format!("install plugin: {e}"))
    })();
    if let Err(error) = install_result {
        let _ = fs::remove_dir_all(&temp);
        return Err(error);
    }

    let mut state = read_map(&cfg.plugins_state_path());
    state.insert(
        id.clone(),
        json!({ "enabled": false, "installedAt": now_ms() }),
    );
    if let Err(error) = write_pretty(&cfg.plugins_state_path(), &Value::Object(state)) {
        let _ = fs::remove_dir_all(&destination);
        return Err(error);
    }

    let mut obj = manifest.as_object().cloned().unwrap_or_default();
    obj.insert(
        "dir".into(),
        Value::String(destination.to_string_lossy().to_string()),
    );
    obj.insert("enabled".into(), Value::Bool(false));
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
    let serialized = serde_json::to_string(data).map_err(|e| e.to_string())?;
    if serialized.len() > crate::fsops::MAX_FILE_BYTES {
        return Err("Plugin data is too large".into());
    }
    let mut map = read_map(&file);
    map.insert(id.to_string(), data.clone());
    write_pretty(&file, &Value::Object(map))?;
    Ok(Value::Bool(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "edex-nova-plugin-test-{}-{}-{}",
            std::process::id(),
            name,
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_plugin(dir: &Path, id: &str) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("plugin.json"),
            serde_json::to_string(&json!({
                "id": id,
                "name": "Test Plugin",
                "version": "1.0.0",
                "main": "main.js",
                "permissions": ["settings"]
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(dir.join("main.js"), "registerEdexPlugin(() => {});").unwrap();
    }

    fn test_cfg(root: &Path) -> Config {
        Config::new(
            root.join("data"),
            root.join("assets"),
            Some(root.join("examples")),
            "0.0.0-test".to_string(),
        )
    }

    #[test]
    fn new_install_is_disabled_atomic_and_never_overwrites() {
        let root = temp_dir("install");
        let source = temp_dir("source");
        write_plugin(&source, "sample-plugin");
        let cfg = test_cfg(&root);
        fs::create_dir_all(cfg.plugins_dir()).unwrap();

        let installed = install_source(&cfg, &source).unwrap();
        assert_eq!(installed["enabled"], json!(false));
        assert_eq!(installed["id"], json!("sample-plugin"));
        let destination = cfg.plugins_dir().join("sample-plugin");
        assert!(destination.join("main.js").is_file());
        let listed = list(&cfg);
        assert_eq!(listed[0]["enabled"], json!(false));
        let state = read_map(&cfg.plugins_state_path());
        assert_eq!(state["sample-plugin"]["enabled"], json!(false));
        let leftovers: Vec<_> = fs::read_dir(cfg.plugins_dir())
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("installing-")
            })
            .collect();
        assert!(leftovers.is_empty());

        // Reinstall over an existing version is refused and keeps the old copy.
        assert!(install_source(&cfg, &source).is_err());
        assert!(destination.join("main.js").is_file());

        set_enabled(&cfg, "sample-plugin", true).unwrap();
        let listed = list(&cfg);
        assert_eq!(listed[0]["enabled"], json!(true));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&source);
    }

    #[test]
    fn rejects_symlinked_or_junction_entries() {
        let root = temp_dir("links");
        let source = temp_dir("link-source");
        write_plugin(&source, "link-plugin");
        let outside = temp_dir("outside");
        fs::write(outside.join("secret.txt"), "secret").unwrap();
        let link = source.join("linked");
        #[cfg(windows)]
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, &link).is_ok();
        #[cfg(not(any(windows, unix)))]
        let made = false;
        if !made {
            let _ = fs::remove_dir_all(&root);
            let _ = fs::remove_dir_all(&source);
            let _ = fs::remove_dir_all(&outside);
            return;
        }
        let cfg = test_cfg(&root);
        fs::create_dir_all(cfg.plugins_dir()).unwrap();
        assert!(install_source(&cfg, &source).is_err());
        assert!(!cfg.plugins_dir().join("link-plugin").exists());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&source);
        let _ = fs::remove_dir_all(&outside);
    }
}
