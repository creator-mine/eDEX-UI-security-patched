//! ConPTY terminal sessions (portable-pty). One session per shell tab; the renderer
//! attaches through `/terminal/<id>` WebSockets and exchanges binary frames plus
//! `\0`-prefixed JSON control frames.

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::sync::broadcast;

#[derive(Clone, Debug)]
pub enum TermEvent {
    Output(Vec<u8>),
    /// Initial working directory (fallback = Windows, where cwd tracking is not available).
    Cwd {
        cwd: String,
        fallback: bool,
    },
    Exit(i32),
}

pub struct TermSession {
    pub id: u64,
    pub is_primary: bool,
    pub cwd: String,
    pub started: Instant,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pub events: broadcast::Sender<Arc<TermEvent>>,
    pub exited: Mutex<Option<i32>>,
    /// Output produced while no WebSocket client is attached (e.g. ConPTY's initial
    /// `ESC[6n` cursor query before the renderer connects). Replayed on attach.
    pub backlog: Mutex<Vec<u8>>,
}

const MAX_BACKLOG: usize = 256 * 1024;

pub fn push_backlog(backlog: &mut Vec<u8>, data: &[u8]) {
    backlog.extend_from_slice(data);
    if backlog.len() > MAX_BACKLOG {
        let excess = backlog.len() - MAX_BACKLOG;
        backlog.drain(0..excess);
    }
}

impl TermSession {
    pub fn write_input(&self, data: &[u8]) -> Result<(), String> {
        let mut writer = self.writer.lock().unwrap();
        writer.write_all(data).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        let master = self.master.lock().unwrap();
        master
            .resize(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())
    }

    pub fn kill(&self) {
        let mut killer = self.killer.lock().unwrap();
        let _ = killer.kill();
    }
}

pub struct ShellConfig {
    pub shell: String,
    pub shell_args: String,
    pub cwd: String,
    pub version: String,
    pub env: serde_json::Map<String, serde_json::Value>,
}

#[derive(Clone)]
pub struct Terminals {
    map: Arc<Mutex<HashMap<u64, Arc<TermSession>>>>,
    primary: Arc<Mutex<Option<u64>>>,
    next_id: Arc<AtomicU64>,
}

/// Maximum number of concurrent ConPTY sessions.
const MAX_TERMINAL_SESSIONS: usize = 16;

fn split_args(args: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    for ch in args.chars() {
        match quote {
            Some(q) => {
                if ch == q {
                    quote = None;
                } else {
                    current.push(ch);
                }
            }
            None => {
                if ch == '"' || ch == '\'' {
                    quote = Some(ch);
                } else if ch.is_whitespace() {
                    if !current.is_empty() {
                        out.push(std::mem::take(&mut current));
                    }
                } else {
                    current.push(ch);
                }
            }
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

impl Terminals {
    pub fn new() -> Self {
        Self {
            map: Arc::new(Mutex::new(HashMap::new())),
            primary: Arc::new(Mutex::new(None)),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }

    pub fn get(&self, id: u64) -> Option<Arc<TermSession>> {
        self.map.lock().unwrap().get(&id).cloned()
    }

    pub fn create(
        &self,
        cfg: ShellConfig,
        cols: u16,
        rows: u16,
        primary: bool,
    ) -> Result<Arc<TermSession>, String> {
        if primary {
            if let Some(existing_id) = *self.primary.lock().unwrap() {
                if let Some(existing) = self.get(existing_id) {
                    return Ok(existing);
                }
            }
        }
        if self.map.lock().unwrap().len() >= MAX_TERMINAL_SESSIONS {
            return Err("Too many terminal sessions".into());
        }

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("openpty failed: {e}"))?;

        let mut cmd = CommandBuilder::new(&cfg.shell);
        let args = split_args(&cfg.shell_args);
        if args.is_empty() {
            if !cfg!(windows) {
                cmd.arg("--login");
            }
        } else {
            for arg in &args {
                cmd.arg(arg);
            }
        }
        let cwd = if std::path::Path::new(&cfg.cwd).is_dir() {
            cfg.cwd.clone()
        } else {
            std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .unwrap_or_else(|_| ".".into())
        };
        cmd.cwd(&cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "eDEX-UI");
        cmd.env("TERM_PROGRAM_VERSION", &cfg.version);
        for (k, v) in &cfg.env {
            if let Some(s) = v.as_str() {
                cmd.env(k, s);
            } else if v.is_number() || v.is_boolean() {
                cmd.env(k, v.to_string());
            }
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn {}: {e}", cfg.shell))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("pty reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("pty writer: {e}"))?;
        let killer = child.clone_killer();
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (events, _) = broadcast::channel::<Arc<TermEvent>>(4096);

        let session = Arc::new(TermSession {
            id,
            is_primary: primary,
            cwd: cwd.clone(),
            started: Instant::now(),
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            killer: Mutex::new(killer),
            events: events.clone(),
            exited: Mutex::new(None),
            backlog: Mutex::new(Vec::new()),
        });

        self.map.lock().unwrap().insert(id, session.clone());
        if primary {
            *self.primary.lock().unwrap() = Some(id);
        }

        // PTY -> broadcast channel (+ backlog while no renderer is attached).
        let tx_reader = events.clone();
        let session_reader = session.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = &buf[..n];
                        if tx_reader.receiver_count() == 0 {
                            push_backlog(&mut session_reader.backlog.lock().unwrap(), data);
                        }
                        // If no receivers exist the send fails, but the data is in the
                        // backlog (or was delivered); keep draining the PTY so the child
                        // never blocks on a full pipe.
                        let _ = tx_reader.send(Arc::new(TermEvent::Output(data.to_vec())));
                    }
                    Err(_) => break,
                }
            }
        });

        // Child waiter -> exit event + map cleanup for non-primary sessions.
        let tx_wait = events.clone();
        let session_wait = session.clone();
        let map = self.map.clone();
        std::thread::spawn(move || {
            let code = match child.wait() {
                Ok(status) => status.exit_code() as i32,
                Err(_) => -1,
            };
            *session_wait.exited.lock().unwrap() = Some(code);
            let _ = tx_wait.send(Arc::new(TermEvent::Exit(code)));
            if !session_wait.is_primary {
                // Give attached WebSockets a moment to receive the exit event.
                std::thread::sleep(std::time::Duration::from_millis(500));
                map.lock().unwrap().remove(&session_wait.id);
            }
        });

        Ok(session)
    }

    pub fn close(&self, id: u64) -> bool {
        let Some(session) = self.map.lock().unwrap().remove(&id) else {
            return false;
        };
        session.kill();
        if *self.primary.lock().unwrap() == Some(id) {
            *self.primary.lock().unwrap() = None;
        }
        true
    }
}
