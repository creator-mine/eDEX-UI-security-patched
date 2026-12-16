// Spawns the Rust `edexd` sidecar, waits for its stdout handshake, performs the
// one-shot `config.bootstrap` RPC used by the shell before the window exists,
// and keeps the daemon alive for the lifetime of the shell.
//
// The renderer opens its own authenticated WebSocket using the wsUrl injected
// into `window.__EDEX_SHELL__`; the token is therefore never logged here.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use rand::RngCore;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::Message;

#[derive(Debug, Clone)]
pub struct RuntimeLayout {
    pub daemon_exe: PathBuf,
    pub assets_dir: PathBuf,
    pub examples_dir: Option<PathBuf>,
}

pub struct Daemon {
    pub ws_url: String,
    child: Arc<Mutex<Child>>,
    stopping: Arc<AtomicBool>,
}

impl Daemon {
    /// Stops the sidecar. Safe to call from exit/relaunch handlers and
    /// idempotent with respect to the monitor thread (which checks `stopping`).
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn exe_name() -> &'static str {
    if cfg!(windows) {
        "edexd.exe"
    } else {
        "edexd"
    }
}

/// Resolves the sidecar/assets paths:
///   * packaged/installed: `<resource_dir>/edexd/edexd.exe`, `<resource_dir>/assets`
///     and `<resource_dir>/plugins/examples`;
///   * development/standalone: repository `backend/target/{release,debug}/edexd.exe`
///     and `src/assets`, `src/plugins/examples`.
pub fn resolve_layout(app: &AppHandle) -> Result<RuntimeLayout, String> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let daemon_exe = resource_dir.join("edexd").join(exe_name());
        if daemon_exe.is_file() {
            let assets_dir = if resource_dir.join("assets").is_dir() {
                resource_dir.join("assets")
            } else {
                resource_dir.join("prebuild-web").join("assets")
            };
            let examples = resource_dir.join("plugins").join("examples");
            return Ok(RuntimeLayout {
                daemon_exe,
                assets_dir,
                examples_dir: examples.is_dir().then_some(examples),
            });
        }
    }

    if !cfg!(debug_assertions) {
        return Err(
            "The eDEX-Nova backend is missing from the installation resources (edexd/edexd.exe)"
                .into(),
        );
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or_else(|| "could not resolve repository root".to_string())?;
    let candidates = [
        root.join("backend")
            .join("target")
            .join("release")
            .join(exe_name()),
        root.join("backend")
            .join("target")
            .join("debug")
            .join(exe_name()),
    ];
    let daemon_exe = candidates
        .into_iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| {
            format!(
                "edexd backend not found: build backend/Cargo.toml or install the packaged resources (looked in {})",
                root.join("backend").join("target").display()
            )
        })?;
    let assets_dir = root.join("src").join("assets");
    if !assets_dir.is_dir() {
        return Err(format!(
            "assets directory not found: {}",
            assets_dir.display()
        ));
    }
    let examples = root.join("src").join("plugins").join("examples");
    Ok(RuntimeLayout {
        daemon_exe,
        assets_dir,
        examples_dir: examples.is_dir().then_some(examples),
    })
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let mut token = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut token, "{byte:02x}");
    }
    token
}

fn stop_child(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

pub fn start(
    app: &AppHandle,
    data_dir: &Path,
    layout: &RuntimeLayout,
) -> Result<(Daemon, Value), String> {
    let token = random_token();
    let mut command = Command::new(&layout.daemon_exe);
    command
        .arg("--port")
        .arg("0")
        .arg("--data-dir")
        .arg(data_dir)
        .arg("--assets-dir")
        .arg(&layout.assets_dir)
        .arg("--version")
        .arg(env!("CARGO_PKG_VERSION"))
        .arg("--parent-pid")
        .arg(std::process::id().to_string());
    if let Some(examples) = &layout.examples_dir {
        command.arg("--examples-dir").arg(examples);
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn().map_err(|error| {
        format!(
            "Could not start the eDEX-Nova backend ({}): {error}",
            layout.daemon_exe.display()
        )
    })?;

    let sent = child
        .stdin
        .take()
        .ok_or_else(|| "edexd stdin pipe is unavailable".to_string())
        .and_then(|mut pipe| writeln!(pipe, "{token}").map_err(|error| error.to_string()));
    if let Err(error) = sent {
        stop_child(&mut child);
        return Err(format!("Could not pass the auth token to edexd: {error}"));
    }
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "edexd stdout pipe is unavailable".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "edexd stderr pipe is unavailable".to_string())?;

    let (ready_tx, ready_rx) = mpsc::channel::<Result<u16, String>>();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut sent = false;
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if !sent {
                if let Ok(value) = serde_json::from_str::<Value>(&line) {
                    if value.get("event").and_then(Value::as_str) == Some("ready") {
                        if let Some(port) = value.get("port").and_then(Value::as_u64) {
                            sent = true;
                            let _ = ready_tx.send(Ok(port as u16));
                            continue;
                        }
                    }
                }
            }
            if !line.trim().is_empty() {
                eprintln!("[edexd] {line}");
            }
        }
        if !sent {
            let _ = ready_tx.send(Err(
                "edexd closed its output before the ready handshake".to_string()
            ));
        }
    });
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if !line.trim().is_empty() {
                eprintln!("[edexd] {line}");
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(15);
    let remaining = deadline.saturating_duration_since(Instant::now());
    let port = match ready_rx.recv_timeout(remaining) {
        Ok(Ok(port)) => port,
        Ok(Err(error)) => {
            stop_child(&mut child);
            return Err(format!(
                "The eDEX-Nova backend exited during startup: {error}"
            ));
        }
        Err(mpsc::RecvTimeoutError::Timeout) => {
            stop_child(&mut child);
            return Err("The eDEX-Nova backend did not start in time (15 s).".to_string());
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            stop_child(&mut child);
            return Err("The eDEX-Nova backend handshake channel closed unexpectedly.".to_string());
        }
    };

    let ws_url = format!("ws://127.0.0.1:{port}/?token={token}");
    let bootstrap = match rpc_once(&ws_url, "config.bootstrap", json!({})) {
        Ok(value) => value,
        Err(error) => {
            stop_child(&mut child);
            return Err(error);
        }
    };

    let child = Arc::new(Mutex::new(child));
    let stopping = Arc::new(AtomicBool::new(false));
    {
        let child = child.clone();
        let stopping = stopping.clone();
        let handle = app.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(300));
            if stopping.load(Ordering::SeqCst) {
                break;
            }
            let status = match child.lock() {
                Ok(mut guard) => match guard.try_wait() {
                    Ok(Some(status)) => Some(Ok(status)),
                    Ok(None) => None,
                    Err(error) => Some(Err(error)),
                },
                Err(_) => None,
            };
            if let Some(result) = status {
                if stopping.load(Ordering::SeqCst) {
                    break;
                }
                match result {
                    Ok(status) => eprintln!("[edexd] backend exited unexpectedly: {status}"),
                    Err(error) => eprintln!("[edexd] backend wait failed: {error}"),
                }
                handle.exit(0);
                break;
            }
        });
    }

    Ok((
        Daemon {
            ws_url,
            child,
            stopping,
        },
        bootstrap,
    ))
}

/// One-shot authenticated JSON-RPC call over the daemon WebSocket.
/// The URL contains the auth token, so error messages never include it.
pub fn rpc_once(ws_url: &str, method: &str, params: Value) -> Result<Value, String> {
    use tungstenite::client::IntoClientRequest;
    let uri: tungstenite::http::Uri = ws_url
        .parse()
        .map_err(|error| format!("Backend WebSocket URL is invalid: {error}"))?;
    let mut request = uri
        .into_client_request()
        .map_err(|error| format!("Backend WebSocket request failed: {error}"))?;
    request.headers_mut().insert(
        "origin",
        tungstenite::http::HeaderValue::from_static("http://tauri.localhost"),
    );
    let (mut socket, _response) = tungstenite::connect(request)
        .map_err(|error| format!("Backend WebSocket connection failed: {error}"))?;
    if let MaybeTlsStream::Plain(stream) = socket.get_mut() {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(8)));
    }
    let request = json!({ "id": 1, "method": method, "params": params });
    socket
        .send(Message::Text(request.to_string()))
        .map_err(|error| format!("Backend request failed: {error}"))?;

    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        if Instant::now() >= deadline {
            return Err(format!("Backend request timed out: {method}"));
        }
        match socket.read() {
            Ok(Message::Text(text)) => {
                let Ok(message) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };
                if message.get("id").and_then(Value::as_u64) != Some(1) {
                    continue;
                }
                if let Some(error) = message.get("error") {
                    return Err(format!("Backend error: {error}"));
                }
                return Ok(message.get("result").cloned().unwrap_or(Value::Null));
            }
            Ok(Message::Ping(payload)) => {
                let _ = socket.send(Message::Pong(payload));
            }
            Ok(Message::Close(_)) => {
                return Err("Backend closed the connection before responding".to_string());
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(error))
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                return Err(format!("Backend request timed out: {method}"));
            }
            Err(error) => {
                return Err(format!("Backend request failed: {error}"));
            }
        }
    }
}

#[cfg(windows)]
pub fn system_uptime_secs() -> u64 {
    unsafe extern "system" {
        fn GetTickCount64() -> u64;
    }
    // SAFETY: GetTickCount64 has no preconditions and returns milliseconds
    // since system start; it is available since Windows Vista.
    unsafe { GetTickCount64() / 1000 }
}

#[cfg(not(windows))]
pub fn system_uptime_secs() -> u64 {
    0
}
