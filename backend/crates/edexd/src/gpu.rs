//! GPU metrics: one long-running `nvidia-smi --loop=2` stream, one-shot `nvidia-smi`
//! fallback and a cached PowerShell/WMI inventory fallback for non-NVIDIA systems.

use crate::config::now_ms;
#[cfg(windows)]
use crate::win::CREATE_NO_WINDOW;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub vendor: Option<String>,
    pub name: Option<String>,
    pub utilization: Option<f64>,
    pub memory_used: Option<f64>,
    pub memory_total: Option<f64>,
    pub temperature: Option<f64>,
    pub hotspot: Option<f64>,
    pub graphics_clock: Option<f64>,
    pub memory_clock: Option<f64>,
    pub fan_percent: Option<f64>,
    pub power_watts: Option<f64>,
    pub source: String,
}

struct GpuCache {
    data: Vec<GpuInfo>,
    time: u64,
    from_stream: bool,
}

#[derive(Clone)]
pub struct GpuService {
    inner: Arc<Inner>,
}

struct Inner {
    cache: Mutex<GpuCache>,
    stream_started: AtomicBool,
    fallback: tokio::sync::OnceCell<Vec<GpuInfo>>,
}

fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    cmd
}

const BASE_QUERY: &str =
    "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu";
const EXTENDED_QUERY: &str = "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,clocks.gr,clocks.mem,fan.speed,power.draw";

fn parse_nvidia_line(line: &str) -> Option<GpuInfo> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.to_ascii_lowercase().contains("utilization") {
        return None;
    }
    let parts: Vec<&str> = trimmed.split(',').map(|p| p.trim()).collect();
    if parts.len() < 5 {
        return None;
    }
    let num = |s: &str| s.parse::<f64>().ok().filter(|n| n.is_finite());
    Some(GpuInfo {
        vendor: Some("NVIDIA".into()),
        name: Some(parts[0].to_string()),
        utilization: num(parts[1]),
        memory_used: num(parts[2]),
        memory_total: num(parts[3]),
        temperature: num(parts[4]),
        hotspot: None,
        graphics_clock: parts.get(5).and_then(|v| num(v)),
        memory_clock: parts.get(6).and_then(|v| num(v)),
        fan_percent: parts.get(7).and_then(|v| num(v)),
        power_watts: parts.get(8).and_then(|v| num(v)),
        source: "nvidia-smi-stream".into(),
    })
}

pub fn parse_nvidia_output(output: &str, source: &str) -> Vec<GpuInfo> {
    output
        .lines()
        .filter_map(parse_nvidia_line)
        .map(|mut gpu| {
            gpu.source = source.to_string();
            gpu
        })
        .collect()
}

impl GpuService {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Inner {
                cache: Mutex::new(GpuCache {
                    data: vec![],
                    time: 0,
                    from_stream: false,
                }),
                stream_started: AtomicBool::new(false),
                fallback: tokio::sync::OnceCell::new(),
            }),
        }
    }

    /// Starts the persistent nvidia-smi stream once (lazily, on first use).
    pub fn ensure_stream(&self) {
        if self.inner.stream_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = self.inner.clone();
        tokio::spawn(async move {
            let mut query = EXTENDED_QUERY;
            loop {
                let mut cmd = hidden_command("nvidia-smi");
                cmd.args([query, "--format=csv,noheader,nounits", "--loop=2"]);
                let had_data = match cmd.spawn() {
                    Ok(mut child) => {
                        let mut had = false;
                        if let Some(stdout) = child.stdout.take() {
                            let mut lines = BufReader::new(stdout).lines();
                            let mut batch: Vec<GpuInfo> = Vec::new();
                            let mut last_line_at = now_ms();
                            loop {
                                let next = match tokio::time::timeout(
                                    std::time::Duration::from_millis(350),
                                    lines.next_line(),
                                )
                                .await
                                {
                                    Ok(Ok(Some(line))) => Some(line),
                                    Ok(Ok(None)) => None,
                                    Ok(Err(_)) => None,
                                    Err(_) => {
                                        // No new line for a while: flush the batch collected so far.
                                        if !batch.is_empty() {
                                            let mut lock = inner.cache.lock().unwrap();
                                            lock.data = std::mem::take(&mut batch);
                                            lock.time = now_ms();
                                            lock.from_stream = true;
                                            had = true;
                                        }
                                        continue;
                                    }
                                };
                                let Some(line) = next else { break };
                                let now = now_ms();
                                if !batch.is_empty() && now.saturating_sub(last_line_at) > 300 {
                                    let mut lock = inner.cache.lock().unwrap();
                                    lock.data = std::mem::take(&mut batch);
                                    lock.time = now;
                                    lock.from_stream = true;
                                    had = true;
                                }
                                last_line_at = now;
                                batch.extend(parse_nvidia_output(&line, "nvidia-smi-stream"));
                            }
                            if !batch.is_empty() {
                                let mut lock = inner.cache.lock().unwrap();
                                lock.data = batch;
                                lock.time = now_ms();
                                lock.from_stream = true;
                                had = true;
                            }
                        }
                        let _ = child.wait().await;
                        had
                    }
                    Err(_) => false,
                };
                if !had_data {
                    if query == EXTENDED_QUERY {
                        query = BASE_QUERY;
                        continue;
                    }
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            }
        });
    }

    async fn query_nvidia_smi() -> Option<Vec<GpuInfo>> {
        for query in [EXTENDED_QUERY, BASE_QUERY] {
            let mut cmd = hidden_command("nvidia-smi");
            cmd.kill_on_drop(true)
                .args([query, "--format=csv,noheader,nounits"]);
            match tokio::time::timeout(std::time::Duration::from_millis(1600), cmd.output()).await {
                Ok(Ok(output)) if output.status.success() => {
                    let text = String::from_utf8_lossy(&output.stdout);
                    let gpus = parse_nvidia_output(&text, "nvidia-smi");
                    if !gpus.is_empty() {
                        return Some(gpus);
                    }
                }
                Ok(Err(_)) => break,
                _ => {}
            }
        }
        None
    }

    async fn wmi_fallback(&self) -> Vec<GpuInfo> {
        self.inner
            .fallback
            .get_or_init(|| async {
                let mut cmd = hidden_command("powershell.exe");
                cmd.kill_on_drop(true).args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress",
                ]);
                let output = match tokio::time::timeout(std::time::Duration::from_millis(4000), cmd.output()).await {
                    Ok(Ok(out)) if out.status.success() => out,
                    _ => return vec![],
                };
                let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let parsed: Value = match serde_json::from_str(&text) {
                    Ok(v) => v,
                    Err(_) => return vec![],
                };
                let items: Vec<Value> = match parsed {
                    Value::Array(items) => items,
                    other => vec![other],
                };
                let mut gpus = Vec::new();
                for item in items {
                    let name = item.get("Name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                    if name.is_empty() {
                        continue;
                    }
                    let lower = name.to_ascii_lowercase();
                    let vendor = if lower.contains("nvidia") {
                        Some("NVIDIA".to_string())
                    } else if lower.contains("amd") || lower.contains("radeon") {
                        Some("AMD".to_string())
                    } else if lower.contains("intel") {
                        Some("Intel".to_string())
                    } else {
                        None
                    };
                    let vram = item.get("AdapterRAM").and_then(|v| v.as_f64()).map(|bytes| bytes / 1024.0 / 1024.0);
                    gpus.push(GpuInfo {
                        vendor,
                        name: Some(name),
                        utilization: None,
                        memory_used: None,
                        memory_total: vram,
                        temperature: None,
                        hotspot: None, graphics_clock: None, memory_clock: None, fan_percent: None, power_watts: None,
                        source: "wmi".into(),
                    });
                }
                gpus
            })
            .await
            .clone()
    }

    fn merge_inventory(&self, mut live: Vec<GpuInfo>) -> Vec<GpuInfo> {
        if let Some(inventory) = self.inner.fallback.get() {
            let names: Vec<_> = live
                .iter()
                .filter_map(|gpu| gpu.name.as_ref())
                .map(|name| name.to_ascii_lowercase())
                .collect();
            live.extend(
                inventory
                    .iter()
                    .filter(|gpu| {
                        gpu.name.as_ref().is_some_and(|name| {
                            !names
                                .iter()
                                .any(|known| known == &name.to_ascii_lowercase())
                        })
                    })
                    .cloned(),
            );
        }
        live
    }

    /// Fresh-enough GPU list for RPC `gpu.info`.
    pub async fn info(&self) -> Vec<GpuInfo> {
        self.ensure_stream();
        if self.inner.fallback.get().is_none() {
            let service = self.clone();
            tokio::spawn(async move {
                let _ = service.wmi_fallback().await;
            });
        }
        let (data, age, from_stream) = {
            let lock = self.inner.cache.lock().unwrap();
            (
                lock.data.clone(),
                now_ms().saturating_sub(lock.time),
                lock.from_stream,
            )
        };
        if !data.is_empty() && age < if from_stream { 10_000 } else { 2_500 } {
            return self.merge_inventory(data);
        }
        if let Some(nvidia) = Self::query_nvidia_smi().await {
            let mut lock = self.inner.cache.lock().unwrap();
            lock.data = nvidia.clone();
            lock.time = now_ms();
            lock.from_stream = false;
            return self.merge_inventory(nvidia);
        }
        let fallback = self.wmi_fallback().await;
        let mut lock = self.inner.cache.lock().unwrap();
        if lock.data.is_empty() {
            lock.data = fallback.clone();
            lock.time = now_ms();
        }
        if lock.data.is_empty() || age > 10_000 {
            fallback
        } else {
            self.merge_inventory(lock.data.clone())
        }
    }

    /// Latest value for the telemetry sampler (never blocks on PowerShell if there is a stream).
    pub async fn latest(&self) -> Vec<GpuInfo> {
        self.ensure_stream();
        let (data, age, from_stream) = {
            let lock = self.inner.cache.lock().unwrap();
            (
                lock.data.clone(),
                now_ms().saturating_sub(lock.time),
                lock.from_stream,
            )
        };
        if !data.is_empty() && (from_stream && age < 10_000 || age < 5_000) {
            return self.merge_inventory(data);
        }
        self.info().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extended_and_legacy_nvidia_rows_keep_unknowns_null() {
        let rows = parse_nvidia_output(
            "GPU A, 14, 30, 4096, 48, 1200, 4000, N/A, 35.5\nGPU B, 0, N/A, 2048, N/A",
            "test",
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].graphics_clock, Some(1200.0));
        assert_eq!(rows[0].power_watts, Some(35.5));
        assert!(rows[0].fan_percent.is_none());
        assert_eq!(rows[1].utilization, Some(0.0));
        assert!(rows[1].power_watts.is_none());
        assert!(rows[1].temperature.is_none());
    }
}
