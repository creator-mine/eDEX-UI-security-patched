//! Encrypted plugin secret storage backed by Windows DPAPI (per-user).

use crate::config::Config;
use crate::win::{dpapi_protect, dpapi_unprotect};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{Map, Value};
use std::fs;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

static STORE_LOCK: Mutex<()> = Mutex::new(());
static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

pub fn valid_part(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn read_store(cfg: &Config) -> Result<Map<String, Value>, String> {
    let path = cfg.secrets_path();
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(format!("Could not read secrets store: {error}")),
    };
    let value: Value = serde_json::from_str(&text)
        .map_err(|error| format!("Secrets store is corrupted; refusing to overwrite: {error}"))?;
    match value {
        Value::Object(map) => Ok(map),
        _ => Err("Secrets store is corrupted; refusing to overwrite".into()),
    }
}

fn write_store(cfg: &Config, map: &Map<String, Value>) -> Result<(), String> {
    let path = cfg.secrets_path();
    let parent = path
        .parent()
        .ok_or_else(|| "secrets path has no parent".to_string())?;
    let text =
        serde_json::to_string_pretty(&Value::Object(map.clone())).map_err(|e| e.to_string())?;
    let temp = parent.join(format!(
        "secrets.json.tmp-{}-{}",
        std::process::id(),
        TEMP_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let write_result = (|| -> Result<(), std::io::Error> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(format!("{text}\n").as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, &path)
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

pub fn set(cfg: &Config, scope: &str, key: &str, value: &str) -> Result<Value, String> {
    let _guard = STORE_LOCK
        .lock()
        .map_err(|_| "Secret store lock poisoned".to_string())?;
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let cipher = dpapi_protect(value.as_bytes())?;
    let mut store = read_store(cfg)?;
    store.insert(
        format!("{scope}:{key}"),
        Value::String(STANDARD.encode(cipher)),
    );
    write_store(cfg, &store)?;
    Ok(Value::Bool(true))
}

pub fn get(cfg: &Config, scope: &str, key: &str) -> Result<Value, String> {
    let _guard = STORE_LOCK
        .lock()
        .map_err(|_| "Secret store lock poisoned".to_string())?;
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let store = read_store(cfg)?;
    let Some(encrypted) = store
        .get(&format!("{scope}:{key}"))
        .and_then(|v| v.as_str())
    else {
        return Ok(Value::Null);
    };
    let Ok(cipher) = STANDARD.decode(encrypted) else {
        return Ok(Value::Null);
    };
    match dpapi_unprotect(&cipher) {
        Ok(plain) => Ok(Value::String(String::from_utf8_lossy(&plain).to_string())),
        Err(_) => Ok(Value::Null),
    }
}

pub fn delete(cfg: &Config, scope: &str, key: &str) -> Result<Value, String> {
    let _guard = STORE_LOCK
        .lock()
        .map_err(|_| "Secret store lock poisoned".to_string())?;
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let mut store = read_store(cfg)?;
    store.remove(&format!("{scope}:{key}"));
    write_store(cfg, &store)?;
    Ok(Value::Bool(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicUsize;

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn test_cfg(name: &str) -> (Config, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "edex-nova-secrets-test-{}-{}-{}",
            std::process::id(),
            name,
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let cfg = Config::new(
            dir.clone(),
            dir.join("assets"),
            None,
            "0.0.0-test".to_string(),
        );
        (cfg, dir)
    }

    #[test]
    fn roundtrip_is_atomic_and_leaves_no_temp_files() {
        let (cfg, dir) = test_cfg("roundtrip");
        set(&cfg, "plugin-a", "apiKey", "secret-value").unwrap();
        assert_eq!(
            get(&cfg, "plugin-a", "apiKey").unwrap(),
            Value::String("secret-value".to_string())
        );
        let raw = fs::read_to_string(cfg.secrets_path()).unwrap();
        assert!(!raw.contains("secret-value"));
        delete(&cfg, "plugin-a", "apiKey").unwrap();
        assert_eq!(get(&cfg, "plugin-a", "apiKey").unwrap(), Value::Null);
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_store_is_reported_and_never_overwritten() {
        let (cfg, dir) = test_cfg("corrupt");
        let original = "{not valid json";
        fs::write(cfg.secrets_path(), original).unwrap();
        assert!(get(&cfg, "plugin-a", "key").is_err());
        assert!(set(&cfg, "plugin-a", "key", "value").is_err());
        assert!(delete(&cfg, "plugin-a", "key").is_err());
        assert_eq!(fs::read_to_string(cfg.secrets_path()).unwrap(), original);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_writes_are_serialized() {
        let (cfg, dir) = test_cfg("concurrent");
        let mut handles = Vec::new();
        for index in 0..8 {
            let cfg = cfg.clone();
            handles.push(std::thread::spawn(move || {
                set(
                    &cfg,
                    "plugin-a",
                    &format!("key-{index}"),
                    &format!("value-{index}"),
                )
                .unwrap();
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        for index in 0..8 {
            assert_eq!(
                get(&cfg, "plugin-a", &format!("key-{index}")).unwrap(),
                Value::String(format!("value-{index}"))
            );
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
