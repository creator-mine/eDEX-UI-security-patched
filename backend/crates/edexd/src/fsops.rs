//! Filesystem RPC helpers.

use serde_json::{json, Value};
use std::fs::Metadata;
use std::time::UNIX_EPOCH;

fn ms(time: std::io::Result<std::time::SystemTime>) -> f64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

fn stat_to_json(meta: &Metadata, is_symlink: bool) -> Value {
    let file_type = meta.file_type();
    let is_dir = file_type.is_dir();
    let is_file = file_type.is_file();
    let mut mode: u32 = if is_dir {
        0o040000
    } else if is_symlink {
        0o120000
    } else {
        0o100000
    };
    mode |= if meta.permissions().readonly() {
        0o444
    } else {
        0o666
    } & 0o777;
    json!({
        "size": meta.len(),
        "mtime": ms(meta.modified()),
        "atime": ms(meta.accessed()),
        "mode": mode,
        "isDirectory": is_dir,
        "isFile": is_file,
        "isSymbolicLink": is_symlink
    })
}

pub const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;

pub async fn read_file(path: &str) -> Result<Value, String> {
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|e| e.to_string())?;
    if !file.metadata().await.map_err(|e| e.to_string())?.is_file() {
        return Err("Not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err("File too large".into());
    }
    Ok(Value::String(String::from_utf8_lossy(&bytes).to_string()))
}

pub async fn write_file(path: &str, data: &str) -> Result<Value, String> {
    if data.len() > MAX_FILE_BYTES {
        return Err("File too large".into());
    }
    tokio::fs::write(path, data.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    Ok(Value::Bool(true))
}

pub async fn readdir(path: &str) -> Result<Value, String> {
    let mut reader = tokio::fs::read_dir(path).await.map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    while let Some(entry) = reader.next_entry().await.map_err(|e| e.to_string())? {
        names.push(Value::String(
            entry.file_name().to_string_lossy().to_string(),
        ));
    }
    Ok(Value::Array(names))
}

pub async fn stat(path: &str) -> Result<Value, String> {
    let meta = tokio::fs::metadata(path).await.map_err(|e| e.to_string())?;
    Ok(stat_to_json(&meta, meta.file_type().is_symlink()))
}

pub async fn lstat(path: &str) -> Result<Value, String> {
    let meta = tokio::fs::symlink_metadata(path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(stat_to_json(&meta, meta.file_type().is_symlink()))
}
