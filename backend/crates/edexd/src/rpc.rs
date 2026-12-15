//! WebSocket connection handling: RPC dispatch, notifications, terminal streams.

use crate::config::valid_name;
use crate::net;
use crate::plugins;
use crate::secrets;
use crate::telemetry;
use crate::term::{ShellConfig, TermEvent};
use crate::{fsops, port, AppState};
use edex_protocol::{
    Notification, NOTIFY_FS_EVENT, NOTIFY_NET_CHUNK, NOTIFY_NET_END, NOTIFY_NET_ERROR,
};
use futures_util::{SinkExt, StreamExt};
use notify::Watcher;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{accept_hdr_async, WebSocketStream};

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

pub async fn handle_connection(stream: TcpStream, state: Arc<AppState>) {
    let expected = state.token.clone();
    let mut route = String::new();
    let ws = accept_hdr_async(stream, |req: &Request, resp: Response| {
        route = req.uri().path().to_string();
        let query = req.uri().query().unwrap_or("");
        let token = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("token="))
            .unwrap_or("");
        if constant_time_eq(token.as_bytes(), expected.as_bytes()) {
            Ok(resp)
        } else {
            Err(tokio_tungstenite::tungstenite::http::Response::builder()
                .status(401)
                .body(Some("Unauthorized".to_string()))
                .unwrap())
        }
    })
    .await;

    let ws = match ws {
        Ok(ws) => ws,
        Err(_) => return,
    };

    if let Some(rest) = route.strip_prefix("/terminal/") {
        if let Ok(id) = rest.parse::<u64>() {
            handle_terminal(ws, id, &state).await;
        }
        return;
    }
    if route.is_empty() || route == "/" {
        handle_rpc(ws, state).await;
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

fn send_notification(tx: &mpsc::UnboundedSender<Message>, method: &str, params: Value) {
    let text = serde_json::to_string(&Notification::new(method, params)).unwrap_or_default();
    let _ = tx.send(Message::Text(text));
}

async fn handle_rpc(ws: WebSocketStream<TcpStream>, state: Arc<AppState>) {
    let conn_id = state.conn_seq.fetch_add(1, Ordering::SeqCst);
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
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
                    let state = state.clone();
                    let tx = tx.clone();
                    let ctx = ctx.clone();
                    tokio::spawn(async move {
                        let (result, error) =
                            dispatch(&state, &method, &params, conn_id, &tx, &ctx).await;
                        let payload = match error {
                            Some(e) => json!({ "id": id, "error": e }),
                            None => json!({ "id": id, "result": result }),
                        };
                        let _ = tx.send(Message::Text(payload.to_string()));
                    });
                } else if let Some(method) = parsed.get("method").and_then(|v| v.as_str()) {
                    let params = parsed.get("params").cloned().unwrap_or(Value::Null);
                    handle_notification(&state, conn_id, method, params, &tx, &ctx).await;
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
// Notifications (fire-and-forget from the renderer)
// ---------------------------------------------------------------------------

async fn handle_notification(
    state: &Arc<AppState>,
    conn_id: u64,
    method: &str,
    params: Value,
    tx: &mpsc::UnboundedSender<Message>,
    ctx: &SharedCtx,
) {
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
            let path = params
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if id.is_empty() || path.is_empty() {
                return;
            }
            let sender = tx.clone();
            let event_id = id.clone();
            let watcher = notify::recommended_watcher(
                move |res: Result<notify::Event, notify::Error>| match res {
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
                },
            );
            match watcher {
                Ok(mut w) => match w.watch(
                    std::path::Path::new(&path),
                    notify::RecursiveMode::NonRecursive,
                ) {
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
            spawn_net_stream(state.clone(), ctx.clone(), id, request, tx.clone());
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

fn spawn_net_stream(
    state: Arc<AppState>,
    ctx: SharedCtx,
    id: String,
    request: Value,
    tx: mpsc::UnboundedSender<Message>,
) {
    let url = match net::valid_http_url(&request) {
        Ok(url) => url,
        Err(e) => {
            send_notification(&tx, NOTIFY_NET_ERROR, json!({ "id": id, "message": e }));
            return;
        }
    };
    let origin = url.origin().ascii_serialization();
    let client = state.http.clone();
    let task_ctx = ctx.clone();
    let task_id = id.clone();
    let handle = tokio::spawn(async move {
        let result: Result<(), String> = async {
            let response = net::send_stream_request(&client, &url, &request)
                .await
                .map_err(|e| format!("Network request to {origin} failed: {e}"))?;
            let status = response.status();
            if !status.is_success() {
                let body = response.text().await.unwrap_or_default();
                let snippet: String = body.chars().take(300).collect();
                return Err(format!("HTTP {}: {}", status.as_u16(), snippet));
            }
            let mut stream = response.bytes_stream();
            while let Some(chunk) = stream.next().await {
                match chunk {
                    Ok(bytes) => {
                        let text = String::from_utf8_lossy(&bytes).to_string();
                        if !text.is_empty() {
                            send_notification(
                                &tx,
                                NOTIFY_NET_CHUNK,
                                json!({ "id": task_id, "chunk": text }),
                            );
                        }
                    }
                    Err(e) => {
                        return Err(format!("Network request to {origin} failed: {e}"));
                    }
                }
            }
            Ok(())
        }
        .await;
        match result {
            Ok(()) => send_notification(&tx, NOTIFY_NET_END, json!({ "id": task_id })),
            Err(e) => send_notification(
                &tx,
                NOTIFY_NET_ERROR,
                json!({ "id": task_id, "message": e }),
            ),
        }
        task_ctx.lock().unwrap().streams.remove(&task_id);
    });
    ctx.lock()
        .unwrap()
        .streams
        .insert(id, handle.abort_handle());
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
    tx: &mpsc::UnboundedSender<Message>,
    ctx: &SharedCtx,
) -> (Value, Option<String>) {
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
        "fs.readFile" => fsops::read_file(&str_param(params, "path")).await,
        "fs.writeFile" => {
            fsops::write_file(
                &str_param(params, "path"),
                params.get("data").and_then(|v| v.as_str()).unwrap_or(""),
            )
            .await
        }
        "fs.readdir" => fsops::readdir(&str_param(params, "path")).await,
        "fs.stat" => fsops::stat(&str_param(params, "path")).await,
        "fs.lstat" => fsops::lstat(&str_param(params, "path")).await,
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
            net::fetch(&state.http, &request).await
        }
        "secrets.get" => secrets::get(
            &state.cfg,
            &str_param(params, "scope"),
            &str_param(params, "key"),
        ),
        "secrets.set" => secrets::set(
            &state.cfg,
            &str_param(params, "scope"),
            &str_param(params, "key"),
            params.get("value").and_then(|v| v.as_str()).unwrap_or(""),
        ),
        "secrets.delete" => secrets::delete(
            &state.cfg,
            &str_param(params, "scope"),
            &str_param(params, "key"),
        ),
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
        "plugins.getSettings" => plugins::get_map_entry(
            &state.cfg,
            state.cfg.plugin_settings_path(),
            &str_param(params, "id"),
        ),
        "plugins.setSettings" => plugins::set_map_entry(
            &state.cfg,
            state.cfg.plugin_settings_path(),
            &str_param(params, "id"),
            &params.get("data").cloned().unwrap_or(Value::Null),
        )
        .map(|_| Value::Bool(true)),
        "plugins.getData" => plugins::get_map_entry(
            &state.cfg,
            state.cfg.plugin_data_path(),
            &str_param(params, "id"),
        ),
        "plugins.setData" => plugins::set_map_entry(
            &state.cfg,
            state.cfg.plugin_data_path(),
            &str_param(params, "id"),
            &params.get("data").cloned().unwrap_or(Value::Null),
        )
        .map(|_| Value::Bool(true)),
        "update.check" => Ok(net::update_check(&state.http, &state.cfg.version).await),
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
