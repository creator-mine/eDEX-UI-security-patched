//! WebSocket connection handling: RPC dispatch, notifications, terminal streams.

use crate::config::valid_name;
use crate::net;
use crate::plugins;
use crate::secrets;
use crate::telemetry;
use crate::term::{ShellConfig, TermEvent};
use crate::{fsops, port, AppState, Capability};
use edex_protocol::{
    Notification, NOTIFY_FS_EVENT, NOTIFY_NET_CHUNK, NOTIFY_NET_END, NOTIFY_NET_ERROR,
};
use futures_util::{SinkExt, StreamExt};
use notify::Watcher;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{accept_hdr_async_with_config, WebSocketStream};

const RPC_QUEUE_CAPACITY: usize = 64;
const RPC_MAX_IN_FLIGHT: usize = 16;
const MAX_WATCHERS: usize = 32;
const MAX_NET_STREAMS: usize = 16;
const MAX_WS_MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const MAX_WS_FRAME_BYTES: usize = 16 * 1024 * 1024;
const MAX_NET_STREAM_BYTES: usize = 8 * 1024 * 1024;
const MAX_SECRET_SESSIONS: usize = 64;

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn unauthorized() -> tokio_tungstenite::tungstenite::handshake::server::ErrorResponse {
    tokio_tungstenite::tungstenite::http::Response::builder()
        .status(401)
        .body(Some("Unauthorized".to_string()))
        .unwrap()
}

#[derive(Clone, Debug)]
enum Identity {
    Master,
    Plugin(Capability),
}

pub async fn handle_connection(stream: TcpStream, state: Arc<AppState>) {
    let expected = state.token.clone();
    let auth_state = state.clone();
    let mut route = String::new();
    let mut identity: Option<Identity> = None;
    let ws_config = WebSocketConfig {
        max_message_size: Some(MAX_WS_MESSAGE_BYTES),
        max_frame_size: Some(MAX_WS_FRAME_BYTES),
        ..Default::default()
    };
    let ws = accept_hdr_async_with_config(
        stream,
        |req: &Request, resp: Response| {
            route = req.uri().path().to_string();
            let origin_ok = req
                .headers()
                .get("origin")
                .and_then(|value| value.to_str().ok())
                .map(|origin| {
                    matches!(
                        origin,
                        "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
                    )
                })
                .unwrap_or(false);
            if !origin_ok {
                return Err(unauthorized());
            }
            let query = req.uri().query().unwrap_or("");
            let token = query
                .split('&')
                .find_map(|kv| kv.strip_prefix("token="))
                .unwrap_or("");
            if constant_time_eq(token.as_bytes(), expected.as_bytes()) {
                identity = Some(Identity::Master);
                return Ok(resp);
            }
            let capability = auth_state
                .capabilities
                .lock()
                .ok()
                .and_then(|caps| caps.get(token).cloned());
            if let Some(capability) = capability {
                identity = Some(Identity::Plugin(capability));
                return Ok(resp);
            }
            Err(unauthorized())
        },
        Some(ws_config),
    )
    .await;

    let ws = match ws {
        Ok(ws) => ws,
        Err(_) => return,
    };
    let Some(identity) = identity else {
        return;
    };

    if let Some(rest) = route.strip_prefix("/terminal/") {
        // Only the trusted main UI session may attach to a terminal.
        if matches!(identity, Identity::Plugin(_)) {
            return;
        }
        if let Ok(id) = rest.parse::<u64>() {
            handle_terminal(ws, id, &state).await;
        }
        return;
    }
    if route.is_empty() || route == "/" {
        handle_rpc(ws, state, identity).await;
    }
}

// ---------------------------------------------------------------------------
// Terminal WebSocket
// ---------------------------------------------------------------------------

async fn handle_terminal(ws: WebSocketStream<TcpStream>, id: u64, state: &Arc<AppState>) {
    let Some(session) = state.terminals.get(id) else {
        return;
    };
    let (mut sink, mut stream) = ws.split();
    let mut rx = session.events.subscribe();

    let initial = json!({ "type": "cwd", "cwd": session.cwd, "fallback": true });
    if sink.send(Message::Text(initial.to_string())).await.is_err() {
        return;
    }
    // Replay output produced while no renderer was attached (ConPTY cursor query, prompt, ...).
    let backlog: Vec<u8> = std::mem::take(&mut *session.backlog.lock().unwrap());
    if !backlog.is_empty() && sink.send(Message::Binary(backlog)).await.is_err() {
        return;
    }
    let already_exited: Option<i32> = *session.exited.lock().unwrap();
    if let Some(code) = already_exited {
        let _ = sink
            .send(Message::Text(
                json!({ "type": "exit", "code": code }).to_string(),
            ))
            .await;
        let _ = sink.close().await;
        return;
    }

    loop {
        tokio::select! {
            incoming = stream.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if let Some(rest) = text.strip_prefix('\u{0}') {
                            if let Ok(ctrl) = serde_json::from_str::<Value>(rest) {
                                if ctrl.get("type").and_then(|v| v.as_str()) == Some("resize") {
                                    let cols = ctrl.get("cols").and_then(|v| v.as_u64()).unwrap_or(80) as u16;
                                    let rows = ctrl.get("rows").and_then(|v| v.as_u64()).unwrap_or(24) as u16;
                                    let _ = session.resize(cols, rows);
                                }
                            }
                        } else if !text.is_empty() {
                            let _ = session.write_input(text.as_bytes());
                        }
                    }
                    Some(Ok(Message::Binary(data))) => {
                        let _ = session.write_input(&data);
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
            ev = rx.recv() => {
                match ev {
                    Ok(ev) => match &*ev {
                        TermEvent::Output(bytes) => {
                            if sink.send(Message::Binary(bytes.clone())).await.is_err() {
                                break;
                            }
                        }
                        TermEvent::Cwd { cwd, fallback } => {
                            let _ = sink.send(Message::Text(json!({ "type": "cwd", "cwd": cwd, "fallback": fallback }).to_string())).await;
                        }
                        TermEvent::Exit(code) => {
                            let _ = sink.send(Message::Text(json!({ "type": "exit", "code": code }).to_string())).await;
                            let _ = sink.close().await;
                            break;
                        }
                    },
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// RPC connection
// ---------------------------------------------------------------------------

struct ConnCtx {
    topics: HashSet<String>,
    watchers: HashMap<String, notify::RecommendedWatcher>,
    streams: HashMap<String, tokio::task::AbortHandle>,
}

type SharedCtx = Arc<Mutex<ConnCtx>>;

fn send_notification(tx: &mpsc::Sender<Message>, method: &str, params: Value) {
    let text = serde_json::to_string(&Notification::new(method, params)).unwrap_or_default();
    let _ = tx.try_send(Message::Text(text));
}

async fn send_notification_async(tx: &mpsc::Sender<Message>, method: &str, params: Value) {
    let text = serde_json::to_string(&Notification::new(method, params)).unwrap_or_default();
    let _ = tx.send(Message::Text(text)).await;
}

async fn handle_rpc(ws: WebSocketStream<TcpStream>, state: Arc<AppState>, identity: Identity) {
    let conn_id = state.conn_seq.fetch_add(1, Ordering::SeqCst);
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Message>(RPC_QUEUE_CAPACITY);
    let writer = tokio::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
    });
    let ctx: SharedCtx = Arc::new(Mutex::new(ConnCtx {
        topics: HashSet::new(),
        watchers: HashMap::new(),
        streams: HashMap::new(),
    }));
    let permits = Arc::new(tokio::sync::Semaphore::new(RPC_MAX_IN_FLIGHT));

    while let Some(incoming) = stream.next().await {
        let message = match incoming {
            Ok(m) => m,
            Err(_) => break,
        };
        match message {
            Message::Text(text) => {
                let parsed: Value = match serde_json::from_str(&text) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if let Some(id) = parsed.get("id").cloned().filter(|v| !v.is_null()) {
                    let method = parsed
                        .get("method")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let params = parsed.get("params").cloned().unwrap_or(Value::Null);
                    let permit = match permits.clone().try_acquire_owned() {
                        Ok(permit) => permit,
                        Err(_) => {
                            let payload = json!({ "id": id, "error": "Too many requests" });
                            let _ = tx.try_send(Message::Text(payload.to_string()));
                            continue;
                        }
                    };
                    let state = state.clone();
                    let tx = tx.clone();
                    let ctx = ctx.clone();
                    let identity = identity.clone();
                    tokio::spawn(async move {
                        let _permit = permit;
                        let (result, error) =
                            dispatch(&state, &method, &params, conn_id, &tx, &ctx, &identity).await;
                        let payload = match error {
                            Some(e) => json!({ "id": id, "error": e }),
                            None => json!({ "id": id, "result": result }),
                        };
                        let _ = tx.send(Message::Text(payload.to_string())).await;
                    });
                } else if let Some(method) = parsed.get("method").and_then(|v| v.as_str()) {
                    let params = parsed.get("params").cloned().unwrap_or(Value::Null);
                    handle_notification(&state, conn_id, method, params, &tx, &ctx, &identity)
                        .await;
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    state.telemetry.remove_conn(conn_id);
    {
        let mut guard = ctx.lock().unwrap();
        for (_, handle) in guard.streams.drain() {
            handle.abort();
        }
        guard.watchers.clear();
    }
    drop(tx);
    let _ = writer.await;
}

// ---------------------------------------------------------------------------
// Notification authorization and helpers
// ---------------------------------------------------------------------------

fn plugin_allowed(capability: &Capability, method: &str) -> bool {
    let has = |permission: &str| capability.permissions.contains(permission);
    match method {
        "telemetry.snapshot" | "system.info" => has("systeminfo"),
        "gpu.info" => has("gpu"),
        "netstat.externalIP" | "netstat.ping" | "net.fetch" => has("network"),
        "secrets.get" | "secrets.set" | "secrets.delete" => has("secrets"),
        "plugins.getSettings" | "plugins.setSettings" | "plugins.getData" | "plugins.setData" => {
            has("settings")
        }
        "fs.readFile" | "fs.readdir" | "fs.stat" | "fs.lstat" => has("fs:read"),
        "fs.writeFile" => has("fs:write"),
        _ => false,
    }
}

fn plugin_notification_allowed(capability: &Capability, method: &str) -> bool {
    let has = |permission: &str| capability.permissions.contains(permission);
    match method {
        "telemetry.setTopics" => has("systeminfo"),
        "fs.watch" | "fs.unwatch" => has("fs:read"),
        "net.streamOpen" | "net.streamAbort" => has("network"),
        _ => false,
    }
}

fn plugin_secret_scope(identity: &Identity, params: &Value) -> Result<String, String> {
    match identity {
        Identity::Master => Ok(str_param(params, "scope")),
        Identity::Plugin(capability) => {
            let requested = str_param(params, "scope");
            if !requested.is_empty() && requested != capability.plugin_id {
                return Err("Forbidden secret scope".into());
            }
            Ok(capability.plugin_id.clone())
        }
    }
}

fn plugin_target_id(identity: &Identity, params: &Value) -> Result<String, String> {
    match identity {
        Identity::Master => Ok(str_param(params, "id")),
        Identity::Plugin(capability) => {
            let requested = str_param(params, "id");
            if !requested.is_empty() && requested != capability.plugin_id {
                return Err("Forbidden plugin id".into());
            }
            Ok(capability.plugin_id.clone())
        }
    }
}

/// Confines plugin filesystem RPCs to the plugin's own installed directory.
fn resolve_plugin_fs_path(
    state: &AppState,
    capability: &Capability,
    requested: &str,
    writing: bool,
) -> Result<String, String> {
    if requested.trim().is_empty() {
        return Err("path is required".into());
    }
    let candidate = Path::new(requested);
    if candidate.is_absolute() {
        return Err("Absolute paths are not allowed for plugins".into());
    }
    let root = state.cfg.plugins_dir().join(&capability.plugin_id);
    let root_canon = std::fs::canonicalize(&root)
        .map_err(|_| "Plugin directory is not available".to_string())?;
    let joined = root.join(candidate);
    let resolved = if joined.exists() {
        std::fs::canonicalize(&joined).map_err(|e| e.to_string())?
    } else {
        if !writing {
            return Err("Path does not exist".into());
        }
        let parent = joined
            .parent()
            .ok_or_else(|| "invalid plugin path".to_string())?;
        let parent_canon = std::fs::canonicalize(parent)
            .map_err(|_| "Parent directory is not available".to_string())?;
        let name = joined
            .file_name()
            .ok_or_else(|| "invalid plugin path".to_string())?;
        parent_canon.join(name)
    };
    if !resolved.starts_with(&root_canon) {
        return Err("Path escapes the plugin directory".into());
    }
    Ok(resolved.to_string_lossy().to_string())
}

async fn handle_notification(
    state: &Arc<AppState>,
    conn_id: u64,
    method: &str,
    params: Value,
    tx: &mpsc::Sender<Message>,
    ctx: &SharedCtx,
    identity: &Identity,
) {
    if let Identity::Plugin(capability) = identity {
        if !plugin_notification_allowed(capability, method) {
            return;
        }
    }
    match method {
        "log.write" => {
            let kind = params
                .get("type")
                .and_then(|v| v.as_str())
                .unwrap_or("info");
            let content = params.get("content").and_then(|v| v.as_str()).unwrap_or("");
            crate::log_line(state, kind, content);
        }
        "telemetry.setTopics" => {
            let topics: Vec<String> = params
                .get("topics")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            ctx.lock().unwrap().topics = topics.iter().cloned().collect();
            state
                .telemetry
                .set_topics(conn_id, topics, Some(tx.clone()));
        }
        "fs.watch" => {
            let id = params
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let raw_path = params
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if id.is_empty() || raw_path.is_empty() {
                return;
            }
            if let Identity::Plugin(capability) = identity {
                let path = match resolve_plugin_fs_path(state, capability, &raw_path, false) {
                    Ok(path) => path,
                    Err(error) => {
                        send_notification(
                            tx,
                            NOTIFY_FS_EVENT,
                            json!({ "id": id, "event": "error", "filename": error }),
                        );
                        return;
                    }
                };
                // Continue with the validated plugin path.
                return start_fs_watch(state, tx, ctx, id, path);
            }
            start_fs_watch(state, tx, ctx, id, raw_path);
        }
        "fs.unwatch" => {
            let id = params.get("id").and_then(|v| v.as_str()).unwrap_or("");
            ctx.lock().unwrap().watchers.remove(id);
        }
        "net.streamOpen" => {
            let id = params
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let request = params.get("request").cloned().unwrap_or(Value::Null);
            if id.is_empty() {
                return;
            }
            let existing = ctx.lock().unwrap().streams.len();
            let replacing = ctx.lock().unwrap().streams.contains_key(&id);
            if existing >= MAX_NET_STREAMS && !replacing {
                send_notification(
                    tx,
                    NOTIFY_NET_ERROR,
                    json!({ "id": id, "message": "Too many concurrent streams" }),
                );
                return;
            }
            let settings = state.settings.lock().unwrap().clone();
            spawn_net_stream(
                state.clone(),
                ctx.clone(),
                id,
                request,
                tx.clone(),
                settings,
            );
        }
        "net.streamAbort" => {
            let id = params.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let handle = ctx.lock().unwrap().streams.remove(id);
            if let Some(handle) = handle {
                handle.abort();
                send_notification(
                    tx,
                    NOTIFY_NET_ERROR,
                    json!({ "id": id, "message": "Aborted" }),
                );
            }
        }
        _ => {}
    }
}

fn start_fs_watch(
    _state: &Arc<AppState>,
    tx: &mpsc::Sender<Message>,
    ctx: &SharedCtx,
    id: String,
    path: String,
) {
    if ctx.lock().unwrap().watchers.len() >= MAX_WATCHERS
        && !ctx.lock().unwrap().watchers.contains_key(&id)
    {
        send_notification(
            tx,
            NOTIFY_FS_EVENT,
            json!({ "id": id, "event": "error", "filename": "Too many file watchers" }),
        );
        return;
    }
    let sender = tx.clone();
    let event_id = id.clone();
    let watcher =
        notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| match res {
            Ok(event) => {
                let kind = match event.kind {
                    notify::EventKind::Create(_) | notify::EventKind::Remove(_) => "rename",
                    notify::EventKind::Modify(_) | notify::EventKind::Access(_) => "change",
                    _ => "rename",
                };
                let filename = event
                    .paths
                    .first()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().to_string());
                send_notification(
                    &sender,
                    NOTIFY_FS_EVENT,
                    json!({ "id": event_id, "event": kind, "filename": filename }),
                );
            }
            Err(e) => {
                send_notification(
                    &sender,
                    NOTIFY_FS_EVENT,
                    json!({ "id": event_id, "event": "error", "filename": e.to_string() }),
                );
            }
        });
    match watcher {
        Ok(mut w) => match w.watch(Path::new(&path), notify::RecursiveMode::NonRecursive) {
            Ok(()) => {
                ctx.lock().unwrap().watchers.insert(id, w);
            }
            Err(e) => {
                send_notification(
                    tx,
                    NOTIFY_FS_EVENT,
                    json!({ "id": id, "event": "error", "filename": e.to_string() }),
                );
            }
        },
        Err(e) => {
            send_notification(
                tx,
                NOTIFY_FS_EVENT,
                json!({ "id": id, "event": "error", "filename": e.to_string() }),
            );
        }
    }
}

#[derive(Default)]
struct Utf8StreamDecoder {
    // At most the first three bytes of an unfinished UTF-8 code point.
    tail: Vec<u8>,
}

impl Utf8StreamDecoder {
    fn push(&mut self, chunk: &[u8]) -> String {
        let mut joined;
        let mut remaining = if self.tail.is_empty() {
            chunk
        } else {
            joined = std::mem::take(&mut self.tail);
            joined.extend_from_slice(chunk);
            joined.as_slice()
        };
        let mut text = String::with_capacity(remaining.len());
        loop {
            match std::str::from_utf8(remaining) {
                Ok(valid) => {
                    text.push_str(valid);
                    break;
                }
                Err(error) => {
                    let (valid, rest) = remaining.split_at(error.valid_up_to());
                    text.push_str(std::str::from_utf8(valid).expect("validated UTF-8 prefix"));
                    if let Some(invalid_len) = error.error_len() {
                        text.push('\u{fffd}');
                        remaining = &rest[invalid_len..];
                    } else {
                        self.tail.extend_from_slice(rest);
                        break;
                    }
                }
            }
        }
        text
    }

    fn finish(self) -> &'static str {
        if self.tail.is_empty() {
            ""
        } else {
            "\u{fffd}"
        }
    }
}

fn spawn_net_stream(
    _state: Arc<AppState>,
    ctx: SharedCtx,
    id: String,
    request: Value,
    tx: mpsc::Sender<Message>,
    settings: Value,
) {
    let task_ctx = ctx.clone();
    let task_id = id.clone();
    let completed = Arc::new(AtomicBool::new(false));
    let completed_task = completed.clone();
    let handle = tokio::spawn(async move {
        let result: Result<(), String> = async {
            let (response, origin) = net::open_stream(&settings, &request).await?;
            let status = response.status();
            if !status.is_success() {
                return Err(format!("HTTP {}", status.as_u16()));
            }
            let mut stream = response.bytes_stream();
            let mut total = 0usize;
            let mut decoder = Utf8StreamDecoder::default();
            while let Some(chunk) = stream.next().await {
                match chunk {
                    Ok(bytes) => {
                        total = total.saturating_add(bytes.len());
                        if total > MAX_NET_STREAM_BYTES {
                            return Err("Stream too large".into());
                        }
                        let text = decoder.push(&bytes);
                        if !text.is_empty() {
                            send_notification_async(
                                &tx,
                                NOTIFY_NET_CHUNK,
                                json!({ "id": task_id, "chunk": text }),
                            )
                            .await;
                        }
                    }
                    Err(e) => {
                        return Err(format!("Network request to {origin} failed: {e}"));
                    }
                }
            }
            let tail = decoder.finish();
            if !tail.is_empty() {
                send_notification_async(
                    &tx,
                    NOTIFY_NET_CHUNK,
                    json!({ "id": task_id, "chunk": tail }),
                )
                .await;
            }
            Ok(())
        }
        .await;
        match result {
            Ok(()) => send_notification_async(&tx, NOTIFY_NET_END, json!({ "id": task_id })).await,
            Err(e) => {
                send_notification_async(
                    &tx,
                    NOTIFY_NET_ERROR,
                    json!({ "id": task_id, "message": e }),
                )
                .await
            }
        }
        completed_task.store(true, Ordering::SeqCst);
        task_ctx.lock().unwrap().streams.remove(&task_id);
    });
    let mut guard = ctx.lock().unwrap();
    if let Some(old) = guard.streams.remove(&id) {
        old.abort();
    }
    if !completed.load(Ordering::SeqCst) {
        guard.streams.insert(id, handle.abort_handle());
    }
}

// ---------------------------------------------------------------------------
// RPC dispatch
// ---------------------------------------------------------------------------

fn str_param(params: &Value, key: &str) -> String {
    params
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn opt_str_param(params: &Value, key: &str) -> Option<String> {
    params.get(key).and_then(|v| v.as_str()).map(String::from)
}

async fn dispatch(
    state: &Arc<AppState>,
    method: &str,
    params: &Value,
    conn_id: u64,
    tx: &mpsc::Sender<Message>,
    ctx: &SharedCtx,
    identity: &Identity,
) -> (Value, Option<String>) {
    if let Identity::Plugin(capability) = identity {
        if !plugin_allowed(capability, method) {
            return (Value::Null, Some("Forbidden for plugin".into()));
        }
    }
    let outcome: Result<Value, String> = match method {
        "config.bootstrap" => {
            let overrides = state.overrides.lock().unwrap();
            let settings = state.settings.lock().unwrap().clone();
            Ok(json!({
                "paths": state.cfg.paths_json(),
                "settings": settings,
                "shortcuts": state.cfg.shortcuts(),
                "themes": Value::Object(state.cfg.themes()),
                "keyboards": Value::Object(state.cfg.keyboards()),
                "fonts": state.cfg.fonts(),
                "overrides": { "theme": overrides.theme, "keyboard": overrides.keyboard },
                "version": state.cfg.version
            }))
        }
        "settings.save" => {
            let incoming = params.get("settings").cloned().unwrap_or(Value::Null);
            if !incoming.is_object() {
                Err("Invalid settings".into())
            } else {
                state.cfg.save_settings(&incoming).map(|merged| {
                    let perf = merged
                        .get("performanceMode")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    state.telemetry.set_performance_mode(perf);
                    *state.settings.lock().unwrap() = merged;
                    Value::Bool(true)
                })
            }
        }
        "shortcuts.save" => {
            let shortcuts = params.get("shortcuts").cloned().unwrap_or(Value::Null);
            state
                .cfg
                .save_shortcuts(&shortcuts)
                .map(|_| Value::Bool(true))
        }
        "themes.list" => {
            let mut names: Vec<String> = state.cfg.themes().keys().cloned().collect();
            names.sort();
            Ok(json!(names))
        }
        "themes.read" => {
            let name = str_param(params, "name");
            let themes = state.cfg.themes();
            Ok(themes.get(&name).cloned().unwrap_or(Value::Null))
        }
        "themes.save" => {
            let name = str_param(params, "name");
            if !valid_name(&name) {
                Err("Invalid theme name".into())
            } else {
                let data = params.get("data").cloned().unwrap_or(Value::Null);
                crate::config::write_pretty(
                    &state.cfg.themes_dir().join(format!("{name}.json")),
                    &data,
                )
                .map(|_| Value::Bool(true))
            }
        }
        "themes.remove" => {
            let name = str_param(params, "name");
            if !valid_name(&name) {
                Err("Invalid theme name".into())
            } else {
                tokio::fs::remove_file(state.cfg.themes_dir().join(format!("{name}.json")))
                    .await
                    .map(|_| Value::Bool(true))
                    .map_err(|e| e.to_string())
            }
        }
        "keyboard.getOverride" => {
            let value = state.overrides.lock().unwrap().keyboard.clone();
            Ok(match value {
                Some(v) => Value::String(v),
                None => Value::Null,
            })
        }
        "keyboard.setOverride" => {
            let name = opt_str_param(params, "name");
            state.overrides.lock().unwrap().keyboard = name;
            Ok(Value::Bool(true))
        }
        "theme.getOverride" => {
            let value = state.overrides.lock().unwrap().theme.clone();
            Ok(match value {
                Some(v) => Value::String(v),
                None => Value::Null,
            })
        }
        "theme.setOverride" => {
            let name = opt_str_param(params, "name");
            state.overrides.lock().unwrap().theme = name;
            Ok(Value::Bool(true))
        }
        "fs.readFile" => {
            let path = match identity {
                Identity::Master => Ok(str_param(params, "path")),
                Identity::Plugin(capability) => {
                    resolve_plugin_fs_path(state, capability, &str_param(params, "path"), false)
                }
            };
            match path {
                Ok(path) => fsops::read_file(&path).await,
                Err(error) => Err(error),
            }
        }
        "fs.writeFile" => {
            let path = match identity {
                Identity::Master => Ok(str_param(params, "path")),
                Identity::Plugin(capability) => {
                    resolve_plugin_fs_path(state, capability, &str_param(params, "path"), true)
                }
            };
            match path {
                Ok(path) => {
                    let data = params.get("data").and_then(|v| v.as_str()).unwrap_or("");
                    fsops::write_file(&path, data).await
                }
                Err(error) => Err(error),
            }
        }
        "fs.readdir" => {
            let path = match identity {
                Identity::Master => Ok(str_param(params, "path")),
                Identity::Plugin(capability) => {
                    resolve_plugin_fs_path(state, capability, &str_param(params, "path"), false)
                }
            };
            match path {
                Ok(path) => fsops::readdir(&path).await,
                Err(error) => Err(error),
            }
        }
        "fs.stat" => {
            let path = match identity {
                Identity::Master => Ok(str_param(params, "path")),
                Identity::Plugin(capability) => {
                    resolve_plugin_fs_path(state, capability, &str_param(params, "path"), false)
                }
            };
            match path {
                Ok(path) => fsops::stat(&path).await,
                Err(error) => Err(error),
            }
        }
        "fs.lstat" => {
            let path = match identity {
                Identity::Master => Ok(str_param(params, "path")),
                Identity::Plugin(capability) => {
                    resolve_plugin_fs_path(state, capability, &str_param(params, "path"), false)
                }
            };
            match path {
                Ok(path) => fsops::lstat(&path).await,
                Err(error) => Err(error),
            }
        }
        "terminal.create" => {
            let cols = params.get("cols").and_then(|v| v.as_u64()).unwrap_or(80) as u16;
            let rows = params.get("rows").and_then(|v| v.as_u64()).unwrap_or(24) as u16;
            let primary = params
                .get("primary")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let settings = state.settings.lock().unwrap().clone();
            let env = settings
                .get("env")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let shell_cfg = ShellConfig {
                shell: settings
                    .get("shell")
                    .and_then(|v| v.as_str())
                    .unwrap_or("powershell.exe")
                    .to_string(),
                shell_args: settings
                    .get("shellArgs")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                cwd: settings
                    .get("cwd")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                version: state.cfg.version.clone(),
                env,
            };
            state
                .terminals
                .create(shell_cfg, cols, rows, primary)
                .map(|session| {
                    let ws_url = format!(
                        "ws://127.0.0.1:{}/terminal/{}?token={}",
                        port(),
                        session.id,
                        state.token
                    );
                    json!({ "id": session.id, "wsUrl": ws_url })
                })
        }
        "terminal.close" => {
            let id = params.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            Ok(Value::Bool(state.terminals.close(id)))
        }
        "telemetry.snapshot" => {
            let topics: Vec<String> = params
                .get("topics")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            Ok(state.telemetry.snapshot(topics).await)
        }
        "system.info" => Ok(telemetry::system_info(&state.gpu).await),
        "hardware.inventory" => Ok(crate::hardware::inventory().await),
        "gpu.info" => {
            Ok(serde_json::to_value(state.gpu.info().await).unwrap_or(Value::Array(vec![])))
        }
        "netstat.externalIP" => {
            let local = opt_str_param(params, "localAddress");
            Ok(match net::external_ip(local.as_deref()).await {
                Some(ip) => Value::String(ip),
                None => Value::Null,
            })
        }
        "netstat.ping" => {
            let addr = str_param(params, "addr");
            let port = params.get("port").and_then(|v| v.as_u64()).unwrap_or(80) as u16;
            let local = opt_str_param(params, "localAddress");
            Ok(match net::ping(&addr, port, local.as_deref()).await {
                Some(ms) => json!(ms),
                None => Value::Null,
            })
        }
        "net.fetch" => {
            let request = params.get("request").cloned().unwrap_or(Value::Null);
            let settings = state.settings.lock().unwrap().clone();
            net::fetch(&settings, &request).await
        }
        "secrets.get" => match plugin_secret_scope(identity, params) {
            Ok(scope) => secrets::get(&state.cfg, &scope, &str_param(params, "key")),
            Err(error) => Err(error),
        },
        "secrets.set" => match plugin_secret_scope(identity, params) {
            Ok(scope) => secrets::set(
                &state.cfg,
                &scope,
                &str_param(params, "key"),
                params.get("value").and_then(|v| v.as_str()).unwrap_or(""),
            ),
            Err(error) => Err(error),
        },
        "secrets.delete" => match plugin_secret_scope(identity, params) {
            Ok(scope) => secrets::delete(&state.cfg, &scope, &str_param(params, "key")),
            Err(error) => Err(error),
        },
        "plugins.list" => Ok(plugins::list(&state.cfg)),
        "plugins.setEnabled" => {
            let enabled = params
                .get("enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            plugins::set_enabled(&state.cfg, &str_param(params, "id"), enabled)
        }
        "plugins.folder" => plugins::folder(&state.cfg, opt_str_param(params, "id").as_deref()),
        "plugins.installFromFolder" => {
            plugins::install_from_folder(&state.cfg, &str_param(params, "source"))
        }
        "plugins.installBundled" => {
            plugins::install_bundled(&state.cfg, &str_param(params, "name"))
        }
        "plugins.issueCapability" => {
            let id = str_param(params, "id");
            if !plugins::valid_id(&id) {
                Err("Invalid plugin id".into())
            } else {
                match plugins::manifest_for(&state.cfg, &id) {
                    Ok(manifest) => {
                        let permission_list: Vec<String> = manifest
                            .get("permissions")
                            .and_then(Value::as_array)
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|v| v.as_str().map(String::from))
                                    .collect()
                            })
                            .unwrap_or_default();
                        let permissions: HashSet<String> =
                            permission_list.iter().cloned().collect();
                        let token = crate::random_token();
                        let mut caps = state.capabilities.lock().unwrap();
                        if caps.len() >= MAX_SECRET_SESSIONS {
                            Err("Too many plugin sessions".into())
                        } else {
                            caps.retain(|_, capability| capability.plugin_id != id);
                            caps.insert(
                                token.clone(),
                                Capability {
                                    plugin_id: id.clone(),
                                    permissions,
                                },
                            );
                            Ok(json!({
                                "token": token,
                                "pluginId": id,
                                "permissions": permission_list
                            }))
                        }
                    }
                    Err(error) => Err(error),
                }
            }
        }
        "plugins.revokeCapability" => {
            let id = str_param(params, "id");
            if !plugins::valid_id(&id) {
                Err("Invalid plugin id".into())
            } else {
                state
                    .capabilities
                    .lock()
                    .unwrap()
                    .retain(|_, capability| capability.plugin_id != id);
                Ok(Value::Bool(true))
            }
        }
        "plugins.getSettings" => match plugin_target_id(identity, params) {
            Ok(id) => plugins::get_map_entry(&state.cfg, state.cfg.plugin_settings_path(), &id),
            Err(error) => Err(error),
        },
        "plugins.setSettings" => match plugin_target_id(identity, params) {
            Ok(id) => plugins::set_map_entry(
                &state.cfg,
                state.cfg.plugin_settings_path(),
                &id,
                &params.get("data").cloned().unwrap_or(Value::Null),
            )
            .map(|_| Value::Bool(true)),
            Err(error) => Err(error),
        },
        "plugins.getData" => match plugin_target_id(identity, params) {
            Ok(id) => plugins::get_map_entry(&state.cfg, state.cfg.plugin_data_path(), &id),
            Err(error) => Err(error),
        },
        "plugins.setData" => match plugin_target_id(identity, params) {
            Ok(id) => plugins::set_map_entry(
                &state.cfg,
                state.cfg.plugin_data_path(),
                &id,
                &params.get("data").cloned().unwrap_or(Value::Null),
            )
            .map(|_| Value::Bool(true)),
            Err(error) => Err(error),
        },
        "update.check" => {
            let settings = state.settings.lock().unwrap().clone();
            if settings
                .get("checkUpdates")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                Ok(net::update_check(&state.http, &state.cfg.version).await)
            } else {
                Err("Update checks are disabled in settings".into())
            }
        }
        other => {
            let _ = (conn_id, tx, ctx);
            Err(format!("Unknown method: {other}"))
        }
    };
    match outcome {
        Ok(result) => (result, None),
        Err(error) => (Value::Null, Some(error)),
    }
}

pub fn _unused(_: Duration) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode_chunks<'a>(chunks: impl IntoIterator<Item = &'a [u8]>) -> String {
        let mut decoder = Utf8StreamDecoder::default();
        let mut actual = String::new();
        for chunk in chunks {
            actual.push_str(&decoder.push(chunk));
            assert!(decoder.tail.len() <= 3);
        }
        actual.push_str(decoder.finish());
        actual
    }

    fn assert_matches_whole_body(bytes: &[u8]) {
        let expected = String::from_utf8_lossy(bytes);
        for first_split in 0..=bytes.len() {
            for second_split in first_split..=bytes.len() {
                assert_eq!(
                    decode_chunks([
                        &bytes[..first_split],
                        &bytes[first_split..second_split],
                        &bytes[second_split..],
                    ]),
                    expected,
                );
            }
        }
        assert_eq!(decode_chunks(bytes.chunks(1)), expected);
    }

    #[test]
    fn utf8_stream_preserves_cyrillic_and_emoji_at_every_split() {
        assert_matches_whole_body("data: {\"text\": \"Привет! 🚀 漢\"}\n\n".as_bytes());
    }

    #[test]
    fn utf8_stream_replaces_malformed_sequences_like_whole_body_decode() {
        assert_matches_whole_body(b"\xff\xf0\x9fA\xd0\xb0\xe2\x82B\x80\xed\xa0\x80C");
        assert_matches_whole_body(b"\xf1\x80\x80\x80\xe0\x9f\xbf\xf4\x90\x80\x80");
    }

    #[test]
    fn utf8_stream_defers_incomplete_codepoint_until_eof() {
        let mut decoder = Utf8StreamDecoder::default();
        assert_eq!(decoder.push(b"prefix:\xf0"), "prefix:");
        assert_eq!(decoder.push(b"\x9f"), "");
        assert_eq!(decoder.push(b""), "");
        assert_eq!(decoder.push(b"\x9a"), "");
        assert_eq!(decoder.finish(), "\u{fffd}");
    }

    #[test]
    fn plugin_methods_are_limited_by_capability() {
        let mut permissions = HashSet::new();
        permissions.insert("secrets".to_string());
        let capability = Capability {
            plugin_id: "plugin-a".to_string(),
            permissions,
        };
        assert!(plugin_allowed(&capability, "secrets.get"));
        assert!(plugin_allowed(&capability, "secrets.set"));
        assert!(!plugin_allowed(&capability, "fs.readFile"));
        assert!(!plugin_allowed(&capability, "plugins.installFromFolder"));
        assert!(!plugin_allowed(&capability, "settings.save"));
        assert!(!plugin_allowed(&capability, "terminal.create"));
        assert!(!plugin_notification_allowed(&capability, "net.streamOpen"));
    }

    #[test]
    fn constant_time_eq_compares_contents() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
