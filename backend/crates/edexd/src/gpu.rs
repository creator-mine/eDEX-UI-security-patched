//! GPU metrics: one long-running `nvidia-smi --loop=2` stream, one-shot `nvidia-smi`
//! fallback and a cached PowerShell/WMI inventory fallback for non-NVIDIA systems.

use crate::config::now_ms;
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
            loop {
                let mut cmd = hidden_command("nvidia-smi");
                cmd.args([
                    "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                    "--format=csv,noheader,nounits",
                    "--loop=2",
                ]);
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
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            }
        });
    }

    async fn query_nvidia_smi() -> Option<Vec<GpuInfo>> {
        let mut cmd = hidden_command("nvidia-smi");
        cmd.args([
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
        ]);
        let output = tokio::time::timeout(std::time::Duration::from_millis(2500), cmd.output())
            .await
            .ok()?
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let gpus = parse_nvidia_output(&text, "nvidia-smi");
        if gpus.is_empty() {
            None
        } else {
            Some(gpus)
        }
    }

    async fn wmi_fallback(&self) -> Vec<GpuInfo> {
        self.inner
            .fallback
            .get_or_init(|| async {
                let mut cmd = hidden_command("powershell.exe");
                cmd.args([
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
                        source: "wmi".into(),
                    });
                }
                gpus
            })
            .await
            .clone()
    }

    /// Fresh-enough GPU list for RPC `gpu.info`.
    pub async fn info(&self) -> Vec<GpuInfo> {
        self.ensure_stream();
        let (data, age, from_stream) = {
            let lock = self.inner.cache.lock().unwrap();
            (
                lock.data.clone(),
                now_ms().saturating_sub(lock.time),
                lock.from_stream,
            )
        };
        if !data.is_empty() && age < if from_stream { 10_000 } else { 2_500 } {
            return data;
        }
        if let Some(nvidia) = Self::query_nvidia_smi().await {
            let mut lock = self.inner.cache.lock().unwrap();
            lock.data = nvidia.clone();
            lock.time = now_ms();
            lock.from_stream = false;
            return nvidia;
        }
        let fallback = self.wmi_fallback().await;
        let mut lock = self.inner.cache.lock().unwrap();
        if lock.data.is_empty() {
            lock.data = fallback.clone();
            lock.time = now_ms();
        }
        if lock.data.is_empty() {
            fallback
        } else {
            lock.data.clone()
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
            return data;
        }
        self.info().await
    }
}
