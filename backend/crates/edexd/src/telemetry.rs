//! Telemetry: a single daemon-side sampler with per-topic cadences and push subscriptions.
//!
//! Renderer widgets never poll the backend; they subscribe to topics and receive
//! `telemetry.snapshot` notifications containing only the topics they asked for.

use crate::config::now_ms;
use crate::gpu::GpuService;
use crate::win;
use edex_protocol::{is_topic, Notification, NOTIFY_TELEMETRY};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

type Shared<T> = Arc<Mutex<T>>;

enum Cmd {
    SampleNow {
        topics: Vec<String>,
        reply: oneshot::Sender<Value>,
    },
}

struct Subscriber {
    tx: mpsc::Sender<Message>,
    topics: HashSet<String>,
}

#[derive(Clone)]
pub struct TelemetryHub {
    subs: Shared<HashMap<u64, Subscriber>>,
    active: Shared<HashMap<String, usize>>,
    cmd_tx: mpsc::UnboundedSender<Cmd>,
    perf: Arc<AtomicBool>,
}

fn cadence_ms(topic: &str) -> u64 {
    match topic {
        "cpu" => 1000,
        "mem" => 1500,
        "processes" => 2000,
        "disks" => 2000,
        "net" => 1000,
        "connections" => 3000,
        "gpu" => 2000,
        "thermals" => 3000,
        "battery" => 3000,
        _ => 2000,
    }
}

impl TelemetryHub {
    pub fn new(gpu: GpuService, performance_mode: bool) -> Self {
        let subs: Shared<HashMap<u64, Subscriber>> = Arc::new(Mutex::new(HashMap::new()));
        let active: Shared<HashMap<String, usize>> = Arc::new(Mutex::new(HashMap::new()));
        let perf = Arc::new(AtomicBool::new(performance_mode));
        let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
        let hub = Self {
            subs: subs.clone(),
            active: active.clone(),
            cmd_tx,
            perf: perf.clone(),
        };
        let gpu_for_sampler = gpu.clone();
        tokio::spawn(async move {
            sampler_loop(subs, active, perf, cmd_rx, gpu_for_sampler).await;
        });
        hub
    }

    pub fn set_performance_mode(&self, enabled: bool) {
        self.perf.store(enabled, Ordering::SeqCst);
    }

    /// Replaces the topic set of a connection; returns the topics that became active/inactive.
    pub fn set_topics(&self, conn_id: u64, topics: Vec<String>, tx: Option<mpsc::Sender<Message>>) {
        let mut subs = self.subs.lock().unwrap();
        let old: HashSet<String> = subs
            .get(&conn_id)
            .map(|s| s.topics.clone())
            .unwrap_or_default();
        let new: HashSet<String> = topics.into_iter().filter(|t| is_topic(t)).collect();
        if let Some(sender) = tx {
            subs.insert(
                conn_id,
                Subscriber {
                    tx: sender,
                    topics: new.clone(),
                },
            );
        } else if let Some(sub) = subs.get_mut(&conn_id) {
            sub.topics = new.clone();
        }
        drop(subs);

        let mut active = self.active.lock().unwrap();
        for topic in old.difference(&new) {
            if let Some(count) = active.get_mut(topic) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    active.remove(topic);
                }
            }
        }
        for topic in new.difference(&old) {
            *active.entry(topic.clone()).or_insert(0) += 1;
        }
    }

    pub fn remove_conn(&self, conn_id: u64) {
        let removed = self.subs.lock().unwrap().remove(&conn_id);
        if let Some(sub) = removed {
            let mut active = self.active.lock().unwrap();
            for topic in sub.topics {
                if let Some(count) = active.get_mut(&topic) {
                    *count = count.saturating_sub(1);
                    if *count == 0 {
                        active.remove(&topic);
                    }
                }
            }
        }
    }

    #[allow(dead_code)]
    fn broadcast(&self, data: Map<String, Value>) {
        if data.is_empty() {
            return;
        }
        let keys: HashSet<&str> = data.keys().map(|k| k.as_str()).collect();
        let params = json!({ "ts": now_ms(), "data": Value::Object(data.clone()) });
        let message = Message::Text(
            serde_json::to_string(&Notification::new(NOTIFY_TELEMETRY, params)).unwrap_or_default(),
        );
        let subs = self.subs.lock().unwrap();
        for sub in subs.values() {
            if sub.topics.iter().any(|t| keys.contains(t.as_str())) {
                let _ = sub.tx.try_send(message.clone());
            }
        }
    }

    /// Samples the requested topics immediately (used by RPC `telemetry.snapshot`).
    pub async fn snapshot(&self, topics: Vec<String>) -> Value {
        let (tx, rx) = oneshot::channel();
        let topics: Vec<String> = topics.into_iter().filter(|t| is_topic(t)).collect();
        if topics.is_empty() {
            return json!({});
        }
        if self
            .cmd_tx
            .send(Cmd::SampleNow { topics, reply: tx })
            .is_err()
        {
            return json!({});
        }
        rx.await.unwrap_or(Value::Null)
    }
}

struct Sampler {
    sys: sysinfo::System,
    networks: sysinfo::Networks,
    disks: sysinfo::Disks,
    components: sysinfo::Components,
    users: sysinfo::Users,
    gpu: GpuService,
    next_due: HashMap<String, tokio::time::Instant>,
    last_net: HashMap<String, (u64, u64, tokio::time::Instant)>,
    last_disk: HashMap<String, (u64, u64, tokio::time::Instant)>,
    perf: Arc<AtomicBool>,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// Lower rank = more likely to be the user's real internet connection.
/// Physical adapters come first, VPN/virtual/tunnel adapters last, loopback after them.
pub fn iface_rank(name: &str, internal: bool) -> u8 {
    let lower = name.to_ascii_lowercase();
    const VIRTUAL: &[&str] = &[
        "radmin",
        "vpn",
        "virtual",
        "vmware",
        "vbox",
        "virtualbox",
        "hyper-v",
        "vethernet",
        "teredo",
        "isatap",
        "tunnel",
        "bluetooth",
        "zerotier",
        "tailscale",
        "wintun",
        "tap-",
        "tap ",
        "wireguard",
        "npcap",
        "pseudo",
        "loopback",
        "docker",
        "wsl",
    ];
    if VIRTUAL.iter().any(|k| lower.contains(k)) {
        2
    } else if internal {
        3
    } else {
        0
    }
}

impl Sampler {
    async fn sample(&mut self, topic: &str) -> Value {
        match topic {
            "cpu" => self.sample_cpu(),
            "mem" => self.sample_mem(),
            "processes" => self.sample_processes(),
            "disks" => self.sample_disks(),
            "net" => self.sample_net(),
            "connections" => self.sample_connections().await,
            "gpu" => self.sample_gpu().await,
            "thermals" => self.sample_thermals().await,
            "battery" => win::battery_info(),
            _ => Value::Null,
        }
    }

    fn sample_cpu(&mut self) -> Value {
        self.sys.refresh_cpu_usage();
        let cpus: Vec<Value> = self
            .sys
            .cpus()
            .iter()
            .map(|c| json!({ "load": round1(c.cpu_usage().max(0.0) as f64) }))
            .collect();
        let freqs: Vec<f64> = self
            .sys
            .cpus()
            .iter()
            .map(|c| c.frequency() as f64 / 1000.0)
            .collect();
        let speed = if freqs.is_empty() {
            0.0
        } else {
            freqs.iter().sum::<f64>() / freqs.len() as f64
        };
        let speed_max = freqs.iter().cloned().fold(0.0, f64::max);
        json!({
            "load": round1(self.sys.global_cpu_usage().max(0.0) as f64),
            "cpus": cpus,
            "cores": self.sys.cpus().len(),
            "speedGhz": (speed * 100.0).round() / 100.0,
            "speedMaxGhz": (speed_max * 100.0).round() / 100.0,
            "processCount": self.sys.processes().len()
        })
    }

    fn sample_mem(&mut self) -> Value {
        self.sys.refresh_memory();
        let used = self.sys.used_memory();
        json!({
            "total": self.sys.total_memory(),
            "used": used,
            "active": used,
            "available": self.sys.available_memory(),
            "free": self.sys.free_memory(),
            "swaptotal": self.sys.total_swap(),
            "swapused": self.sys.used_swap()
        })
    }

    fn sample_processes(&mut self) -> Value {
        self.sys
            .refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let total_mem = self.sys.total_memory().max(1) as f64;
        let threads = self.sys.cpus().len().max(1) as f32;
        let mut list: Vec<Value> = self
            .sys
            .processes()
            .values()
            .map(|p| {
                let user = p
                    .user_id()
                    .and_then(|uid| self.users.get_user_by_id(uid))
                    .map(|u| u.name().to_string())
                    .unwrap_or_default();
                let cpu = ((p.cpu_usage() / threads).clamp(0.0, 100.0) * 10.0).round() / 10.0;
                let mem = ((p.memory() as f64 / total_mem) * 1000.0).round() / 10.0;
                json!({
                    "pid": p.pid().as_u32(),
                    "name": p.name().to_string_lossy(),
                    "cpu": cpu,
                    "mem": mem,
                    "user": user,
                    "state": format!("{:?}", p.status()),
                    "runtimeMs": p.run_time().saturating_mul(1000)
                })
            })
            .collect();
        list.sort_by_key(|p| p.get("pid").and_then(|v| v.as_u64()).unwrap_or(0));
        json!({ "all": list.len(), "list": list })
    }

    fn sample_disks(&mut self) -> Value {
        self.disks.refresh(true);
        let now = tokio::time::Instant::now();
        let mut history = HashMap::new();
        let fs_size: Vec<Value> = self
            .disks
            .list()
            .iter()
            .map(|d| {
                let size = d.total_space();
                let used = size.saturating_sub(d.available_space());
                let fs = {
                    let name = d.file_system().to_string_lossy().to_string();
                    if name.is_empty() {
                        format!("{:?}", d.kind())
                    } else {
                        name
                    }
                };
                let mount = d.mount_point().to_string_lossy().to_string();
                let usage = d.usage();
                let read = usage.total_read_bytes;
                let written = usage.total_written_bytes;
                let (read_rate, write_rate) = self
                    .last_disk
                    .get(&mount)
                    .filter(|(r, w, _)| read >= *r && written >= *w && (read > 0 || written > 0))
                    .map(|(r, w, then)| {
                        let elapsed = now.duration_since(*then).as_secs_f64();
                        if elapsed >= 0.1 {
                            (
                                Some(round1((read - r) as f64 / elapsed)),
                                Some(round1((written - w) as f64 / elapsed)),
                            )
                        } else {
                            (None, None)
                        }
                    })
                    .unwrap_or((None, None));
                history.insert(mount.clone(), (read, written, now));
                json!({
                    "fs": fs,
                    "mount": mount,
                    "readPerSec": read_rate,
                    "writePerSec": write_rate,
                    "size": size,
                    "used": used,
                    "use": if size > 0 { round1(used as f64 / size as f64 * 100.0) } else { 0.0 }
                })
            })
            .collect();
        self.last_disk = history;
        json!({ "fsSize": fs_size, "fsStats": Value::Null })
    }

    fn sample_net(&mut self) -> Value {
        self.networks.refresh(true);
        let now = tokio::time::Instant::now();
        let mut interfaces: Vec<(u8, String, Value)> = Vec::new();
        let mut stats = Map::new();
        for (name, data) in self.networks.iter() {
            let total_rx = data.total_received();
            let total_tx = data.total_transmitted();
            let (rx_sec, tx_sec) = match self.last_net.get(name) {
                Some((prev_rx, prev_tx, prev_at)) => {
                    let dt = now.duration_since(*prev_at).as_secs_f64().max(0.001);
                    (
                        (total_rx.saturating_sub(*prev_rx)) as f64 / dt,
                        (total_tx.saturating_sub(*prev_tx)) as f64 / dt,
                    )
                }
                None => (0.0, 0.0),
            };
            self.last_net
                .insert(name.clone(), (total_rx, total_tx, now));

            let ip4 = data
                .ip_networks()
                .iter()
                .find(|n| n.addr.is_ipv4())
                .map(|n| n.addr.to_string())
                .unwrap_or_default();
            let ip6 = data
                .ip_networks()
                .iter()
                .find(|n| n.addr.is_ipv6())
                .map(|n| n.addr.to_string())
                .unwrap_or_default();
            let mac_raw = data.mac_address();
            let mac = if mac_raw.is_unspecified() {
                String::new()
            } else {
                mac_raw.to_string()
            };
            let lower = name.to_ascii_lowercase();
            let internal = ip4.starts_with("127.") || lower.contains("loopback");
            let operstate = if internal || (!ip4.is_empty() && !mac.is_empty()) {
                "up"
            } else {
                "down"
            };
            interfaces.push((
                iface_rank(name, internal),
                name.clone(),
                json!({
                    "iface": name,
                    "ip4": ip4,
                    "ip6": ip6,
                    "mac": mac,
                    "internal": internal,
                    "operstate": operstate,
                    "type": if internal { "loopback" } else if lower.contains("wi-fi") || lower.contains("wlan") || lower.contains("wireless") { "wireless" } else { "wired" }
                }),
            ));
            stats.insert(
                name.clone(),
                json!({
                    "tx_bytes": total_tx,
                    "rx_bytes": total_rx,
                    "tx_sec": tx_sec,
                    "rx_sec": rx_sec
                }),
            );
        }
        interfaces.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        let interfaces: Vec<Value> = interfaces.into_iter().map(|(_, _, value)| value).collect();
        json!({ "interfaces": interfaces, "stats": Value::Object(stats) })
    }

    async fn sample_connections(&self) -> Value {
        use tokio::process::Command;
        let mut cmd = Command::new("netstat.exe");
        cmd.args(["-ano", "-p", "tcp"]);
        #[cfg(windows)]
        {
            cmd.creation_flags(win::CREATE_NO_WINDOW);
        }
        cmd.stdin(std::process::Stdio::null());
        let output = match tokio::time::timeout(
            std::time::Duration::from_millis(3000),
            cmd.output(),
        )
        .await
        {
            Ok(Ok(out)) if out.status.success() => out,
            _ => return json!({ "list": [] }),
        };
        let text = String::from_utf8_lossy(&output.stdout);
        let mut list = Vec::new();
        for line in text.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 5 || !parts[0].eq_ignore_ascii_case("TCP") {
                continue;
            }
            let split_addr = |value: &str| -> (String, String) {
                match value.rfind(':') {
                    Some(idx) => {
                        let host = value[..idx]
                            .trim_matches(|c| c == '[' || c == ']')
                            .to_string();
                        (host, value[idx + 1..].to_string())
                    }
                    None => (value.to_string(), String::new()),
                }
            };
            let (local_addr, local_port) = split_addr(parts[1]);
            let (peer_addr, peer_port) = split_addr(parts[2]);
            list.push(json!({
                "localaddress": local_addr,
                "localport": local_port.parse::<u32>().unwrap_or(0),
                "peeraddress": peer_addr,
                "peerport": peer_port.parse::<u32>().unwrap_or(0),
                "state": parts[3],
                "protocol": "tcp",
                "pid": parts[4].parse::<u32>().unwrap_or(0)
            }));
        }
        json!({ "list": list })
    }

    async fn sample_gpu(&mut self) -> Value {
        let gpus = self.gpu.latest().await;
        json!({ "gpus": gpus })
    }

    async fn sample_thermals(&mut self) -> Value {
        self.components.refresh(true);
        let mut cpu_values: Vec<f32> = Vec::new();
        let mut components = Vec::new();
        for c in self.components.list() {
            let label = c.label().to_ascii_lowercase();
            if components.len() < 64 {
                components.push(json!({ "label": c.label(), "temperature": c.temperature().filter(|v| v.is_finite()) }));
            }
            let is_cpu = [
                "cpu", "core", "package", "tctl", "tccd", "k10temp", "soc", "tdie",
            ]
            .iter()
            .any(|k| label.contains(k));
            let is_gpu =
                label.contains("gpu") || label.contains("amdgpu") || label.contains("nouveau");
            let is_nvme_or_other = label.contains("nvme")
                || label.contains("acpi")
                || label.contains("wifi")
                || label.contains("pch");
            if is_cpu && !is_gpu && !is_nvme_or_other {
                if let Some(t) = c.temperature() {
                    if t.is_finite() && t > 0.0 {
                        cpu_values.push(t);
                    }
                }
            }
        }
        let cpu = if cpu_values.is_empty() {
            Value::Null
        } else {
            let main = cpu_values[0];
            let max = cpu_values.iter().cloned().fold(f32::MIN, f32::max);
            json!({ "main": main, "max": max, "cores": cpu_values })
        };
        let gpu_temp = self.gpu.latest().await.first().and_then(|g| g.temperature);
        json!({ "cpu": cpu, "gpuTemp": gpu_temp, "components": components })
    }
}

async fn sampler_loop(
    subs: Shared<HashMap<u64, Subscriber>>,
    active: Shared<HashMap<String, usize>>,
    perf: Arc<AtomicBool>,
    mut cmd_rx: mpsc::UnboundedReceiver<Cmd>,
    gpu: GpuService,
) {
    let mut sampler = Sampler {
        sys: sysinfo::System::new_all(),
        networks: sysinfo::Networks::new_with_refreshed_list(),
        disks: sysinfo::Disks::new_with_refreshed_list(),
        components: sysinfo::Components::new_with_refreshed_list(),
        users: sysinfo::Users::new_with_refreshed_list(),
        gpu,
        next_due: HashMap::new(),
        last_net: HashMap::new(),
        last_disk: HashMap::new(),
        perf,
    };
    let mut ticker = tokio::time::interval(std::time::Duration::from_millis(200));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = ticker.tick() => {}
            cmd = cmd_rx.recv() => {
                if let Some(Cmd::SampleNow { topics, reply }) = cmd {
                    let mut data = Map::new();
                    for topic in topics {
                        let value = sampler.sample(&topic).await;
                        data.insert(topic, value);
                    }
                    let _ = reply.send(Value::Object(data));
                }
                continue;
            }
        }

        let active_topics: Vec<String> = {
            let map = active.lock().unwrap();
            map.keys().cloned().collect()
        };
        if active_topics.is_empty() {
            continue;
        }
        let now = tokio::time::Instant::now();
        let factor = if sampler.perf.load(Ordering::SeqCst) {
            3
        } else {
            1
        };
        let mut data = Map::new();
        for topic in active_topics {
            let due = sampler
                .next_due
                .get(&topic)
                .map(|t| *t <= now)
                .unwrap_or(true);
            if !due {
                continue;
            }
            let value = sampler.sample(&topic).await;
            data.insert(topic.clone(), value);
            let wait = std::time::Duration::from_millis(cadence_ms(&topic) * factor);
            sampler.next_due.insert(topic, now + wait);
        }
        if !data.is_empty() {
            let keys: HashSet<String> = data.keys().cloned().collect();
            let params = json!({ "ts": now_ms(), "data": Value::Object(data) });
            let message = Message::Text(
                serde_json::to_string(&Notification::new(NOTIFY_TELEMETRY, params))
                    .unwrap_or_default(),
            );
            let subs = subs.lock().unwrap();
            for sub in subs.values() {
                if sub.topics.iter().any(|t| keys.contains(t.as_str())) {
                    let _ = sub.tx.try_send(message.clone());
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Static system information (RPC `system.info`)
// ---------------------------------------------------------------------------

use std::sync::OnceLock;

static HARDWARE: OnceLock<(String, String, String)> = OnceLock::new();

async fn hardware_inventory() -> (String, String, String) {
    let cached = HARDWARE.get().cloned();
    if let Some(found) = cached {
        return found;
    }
    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='SilentlyContinue'; $cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1; $en = Get-CimInstance Win32_SystemEnclosure | Select-Object -First 1; [pscustomobject]@{ manufacturer = [string]$cs.Manufacturer; model = [string]$cs.Model; chassisTypes = @($en.ChassisTypes) } | ConvertTo-Json -Compress",
    ]);
    #[cfg(windows)]
    {
        cmd.creation_flags(win::CREATE_NO_WINDOW);
    }
    cmd.stdin(std::process::Stdio::null());
    let result =
        match tokio::time::timeout(std::time::Duration::from_millis(4000), cmd.output()).await {
            Ok(Ok(out)) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                let manufacturer = parsed
                    .get("manufacturer")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let model = parsed
                    .get("model")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let chassis_code = parsed
                    .get("chassisTypes")
                    .and_then(|v| match v {
                        Value::Array(a) => a.first().and_then(|x| x.as_i64()),
                        other => other.as_i64(),
                    })
                    .unwrap_or(0);
                let chassis = match chassis_code {
                    3 => "Desktop",
                    4 => "Low Profile Desktop",
                    5 => "Pizza Box",
                    6 => "Mini Tower",
                    7 => "Tower",
                    8 => "Portable",
                    9 => "Laptop",
                    10 => "Notebook",
                    11 => "Hand Held",
                    12 => "Docking Station",
                    13 => "All in One",
                    14 => "Sub Notebook",
                    15 => "Space-saving",
                    16 => "Lunch Box",
                    17 => "Main System Chassis",
                    23 => "Rack Mount Chassis",
                    30 => "Tablet",
                    31 => "Convertible",
                    32 => "Detachable",
                    35 => "Mini PC",
                    _ => "Unknown",
                };
                (manufacturer, model, chassis.to_string())
            }
            _ => (String::new(), String::new(), "Unknown".into()),
        };
    let _ = HARDWARE.set(result.clone());
    result
}

/// Builds the static `system.info` payload.
pub async fn system_info(gpu: &GpuService) -> Value {
    let sys = sysinfo::System::new_all();
    let networks = sysinfo::Networks::new_with_refreshed_list();
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let (manufacturer, model, chassis_type) = hardware_inventory().await;
    let gpus = gpu.info().await;

    let cpus = sys.cpus();
    let freqs: Vec<f64> = cpus.iter().map(|c| c.frequency() as f64 / 1000.0).collect();
    let speed = if freqs.is_empty() {
        0.0
    } else {
        freqs.iter().sum::<f64>() / freqs.len() as f64
    };
    let speed_max = freqs.iter().cloned().fold(0.0, f64::max);
    let first_cpu = cpus.first();
    let cores = cpus.len();
    let physical = sys.physical_core_count().unwrap_or(cores);

    let mut interfaces: Vec<(u8, String, Value)> = networks
        .iter()
        .map(|(name, data)| {
            let ip4 = data
                .ip_networks()
                .iter()
                .find(|n| n.addr.is_ipv4())
                .map(|n| n.addr.to_string())
                .unwrap_or_default();
            let ip6 = data
                .ip_networks()
                .iter()
                .find(|n| n.addr.is_ipv6())
                .map(|n| n.addr.to_string())
                .unwrap_or_default();
            let mac_raw = data.mac_address();
            let mac = if mac_raw.is_unspecified() {
                String::new()
            } else {
                mac_raw.to_string()
            };
            let lower = name.to_ascii_lowercase();
            let internal = ip4.starts_with("127.") || lower.contains("loopback");
            (
                iface_rank(name, internal),
                name.clone(),
                json!({ "iface": name, "ip4": ip4, "ip6": ip6, "mac": mac, "internal": internal }),
            )
        })
        .collect();
    interfaces.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    let interfaces: Vec<Value> = interfaces.into_iter().map(|(_, _, value)| value).collect();

    let block_devices: Vec<Value> = disks
        .list()
        .iter()
        .map(|d| {
            let mount = d.mount_point().to_string_lossy().to_string();
            let drive = mount.trim_end_matches(['\\', '/']).to_string();
            let volume = d.name().to_string_lossy().to_string();
            let kind = d.kind();
            let kind_str = format!("{:?}", kind).to_ascii_lowercase();
            json!({
                "name": if drive.contains(':') { drive.clone() } else { if volume.is_empty() { mount.clone() } else { volume.clone() } },
                "label": if drive.contains(':') { volume } else { String::new() },
                "mount": mount,
                "type": match kind_str.as_str() { "ssd" => "ssd", "hdd" => "hdd", _ => "unknown" },
                "removable": d.is_removable(),
                "size": d.total_space()
            })
        })
        .collect();

    let platform = if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    json!({
        "os": {
            "platform": platform,
            "distro": sysinfo::System::name().unwrap_or_default(),
            "release": sysinfo::System::os_version().unwrap_or_default(),
            "kernel": sysinfo::System::kernel_version().unwrap_or_default(),
            "hostname": sysinfo::System::host_name().unwrap_or_default(),
            "arch": std::env::consts::ARCH,
            "uptimeSec": sysinfo::System::uptime(),
            "username": std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
        },
        "cpu": {
            "manufacturer": first_cpu.map(|c| c.vendor_id().to_string()).unwrap_or_default(),
            "brand": first_cpu.map(|c| c.brand().to_string()).unwrap_or_default(),
            "cores": cores,
            "physicalCores": physical,
            "speedGhz": (speed * 100.0).round() / 100.0,
            "speedMaxGhz": (speed_max * 100.0).round() / 100.0
        },
        "mem": { "total": sys.total_memory() },
        "gpus": gpus,
        "networkInterfaces": interfaces,
        "disks": block_devices,
        "system": { "manufacturer": manufacturer, "model": model },
        "chassis": { "type": chassis_type, "manufacturer": manufacturer, "model": model },
        "battery": win::battery_info()
    })
}
