//! edexd вЂ” eDEX-Nova backend daemon (Rust).
//!
//! Owns everything that is not presentation: telemetry sampling, ConPTY terminals,
//! filesystem, configuration/themes, plugin storage, secrets (DPAPI), HTTP proxy,
//! network diagnostics (external IP + TCP ping, no GeoIP), GPU metrics and update checks.
//!
//! The thin Tauri shell spawns this binary, generates the auth token and
//! reads the one-line JSON handshake from stdout:
//!   {"event":"ready","port":54321}

mod config;
mod fsops;
mod gpu;
mod net;
mod plugins;
mod rpc;
mod secrets;
mod telemetry;
mod term;
mod win;

use config::Config;
use gpu::GpuService;
use serde_json::Value;
use std::io::Write;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use telemetry::TelemetryHub;
use term::Terminals;

pub struct Overrides {
    pub theme: Option<String>,
    pub keyboard: Option<String>,
}

pub struct AppState {
    pub cfg: Config,
    pub token: String,
    pub http: reqwest::Client,
    pub telemetry: TelemetryHub,
    pub terminals: Terminals,
    pub gpu: GpuService,
    pub overrides: Mutex<Overrides>,
    pub settings: Mutex<Value>,
    pub conn_seq: AtomicU64,
}

pub struct Args {
    pub port: u16,
    pub token: String,
    pub data_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub version: String,
    pub parent_pid: Option<u32>,
    pub examples_dir: Option<PathBuf>,
}

fn parse_args() -> Result<Args, String> {
    let mut port: u16 = 0;
    let mut token = String::new();
    let mut data_dir: Option<PathBuf> = None;
    let mut assets_dir: Option<PathBuf> = None;
    let mut version = "0.0.0".to_string();
    let mut parent_pid: Option<u32> = None;
    let mut examples_dir: Option<PathBuf> = None;

    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        let key = args[i].as_str();
        let value = args.get(i + 1).cloned();
        match key {
            "--port" => {
                port = value.and_then(|v| v.parse().ok()).unwrap_or(0);
                i += 2;
            }
            "--token" => {
                token = value.unwrap_or_default();
                i += 2;
            }
            "--data-dir" => {
                data_dir = value.map(PathBuf::from);
                i += 2;
            }
            "--assets-dir" => {
                assets_dir = value.map(PathBuf::from);
                i += 2;
            }
            "--version" => {
                version = value.unwrap_or_default();
                i += 2;
            }
            "--parent-pid" => {
                parent_pid = value.and_then(|v| v.parse().ok());
                i += 2;
            }
            "--examples-dir" => {
                examples_dir = value.map(PathBuf::from);
                i += 2;
            }
            _ => {
                i += 1;
            }
        }
    }

    let data_dir = data_dir.ok_or("--data-dir is required")?;
    let assets_dir = assets_dir.ok_or("--assets-dir is required")?;
    if token.is_empty() {
        return Err("--token is required".into());
    }
    Ok(Args {
        port,
        token,
        data_dir,
        assets_dir,
        version,
        parent_pid,
        examples_dir,
    })
}

#[tokio::main]
async fn main() {
    let args = match parse_args() {
        Ok(args) => args,
        Err(e) => {
            eprintln!("[edexd] {e}");
            std::process::exit(2);
        }
    };

    let cfg = Config::new(
        args.data_dir.clone(),
        args.assets_dir.clone(),
        args.examples_dir.clone(),
        args.version.clone(),
    );
    cfg.init();

    let http = reqwest::Client::builder()
        .user_agent("eDEX-UI")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let gpu = GpuService::new();
    gpu.ensure_stream();

    let settings = cfg.settings();
    let performance_mode = settings
        .get("performanceMode")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let telemetry = TelemetryHub::new(gpu.clone(), performance_mode);

    let state = Arc::new(AppState {
        cfg,
        token: args.token.clone(),
        http,
        telemetry,
        terminals: Terminals::new(),
        gpu,
        overrides: Mutex::new(Overrides {
            theme: None,
            keyboard: None,
        }),
        settings: Mutex::new(settings),
        conn_seq: AtomicU64::new(1),
    });

    if let Some(pid) = args.parent_pid {
        win::watch_parent(pid);
    }

    let listener =
        match tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], args.port))).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[edexd] could not bind loopback socket: {e}");
                std::process::exit(3);
            }
        };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    // The port is immutable after startup; store it through a small unsafe-free workaround:
    // state.port is only read by RPC handlers, so patch it via a leaked copy using Arc::get_mut
    // before sharing is impossible. Instead we keep it in a separate OnceLock below.
    PORT.set(port).ok();

    println!("{{\"event\":\"ready\",\"port\":{port}}}");
    let _ = std::io::stdout().flush();
    eprintln!(
        "[edexd] listening on 127.0.0.1:{port} (pid {})",
        std::process::id()
    );

    loop {
        match listener.accept().await {
            Ok((stream, _peer)) => {
                let state = state.clone();
                tokio::spawn(async move {
                    rpc::handle_connection(stream, state).await;
                });
            }
            Err(e) => {
                eprintln!("[edexd] accept error: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }
    }
}

pub static PORT: std::sync::OnceLock<u16> = std::sync::OnceLock::new();

pub fn port() -> u16 {
    PORT.get().copied().unwrap_or(0)
}

pub fn log_line(state: &AppState, kind: &str, content: &str) {
    use std::fs::OpenOptions;
    use std::io::Write as _;
    let line = format!("[{}] [{}] {}\n", config::now_ms(), kind, content);
    if kind == "error" || kind == "fatal" || kind == "warn" {
        eprint!("[edexd] {line}");
    }
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(state.cfg.log_path())
    {
        let _ = file.write_all(line.as_bytes());
    }
}
