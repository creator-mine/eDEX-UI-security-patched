//! Encrypted plugin secret storage backed by Windows DPAPI (per-user).

use crate::config::Config;
use crate::win::{dpapi_protect, dpapi_unprotect};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;
use std::fs;

pub fn valid_part(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn read_store(cfg: &Config) -> serde_json::Map<String, Value> {
    match fs::read_to_string(cfg.secrets_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    {
        Some(Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    }
}

fn write_store(cfg: &Config, map: &serde_json::Map<String, Value>) -> Result<(), String> {
    let text =
        serde_json::to_string_pretty(&Value::Object(map.clone())).map_err(|e| e.to_string())?;
    fs::write(cfg.secrets_path(), format!("{text}\n")).map_err(|e| e.to_string())
}

pub fn set(cfg: &Config, scope: &str, key: &str, value: &str) -> Result<Value, String> {
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let cipher = dpapi_protect(value.as_bytes())?;
    let mut store = read_store(cfg);
    store.insert(
        format!("{scope}:{key}"),
        Value::String(STANDARD.encode(cipher)),
    );
    write_store(cfg, &store)?;
    Ok(Value::Bool(true))
}

pub fn get(cfg: &Config, scope: &str, key: &str) -> Result<Value, String> {
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let store = read_store(cfg);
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
    if !valid_part(scope) || !valid_part(key) {
        return Err("Invalid secret name".into());
    }
    let mut store = read_store(cfg);
    store.remove(&format!("{scope}:{key}"));
    write_store(cfg, &store)?;
    Ok(Value::Bool(true))
}
