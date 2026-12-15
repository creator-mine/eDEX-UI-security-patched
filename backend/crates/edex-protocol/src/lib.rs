//! Wire protocol shared by the eDEX-UI renderer client and `edexd`.
//!
//! Transport: one authenticated loopback WebSocket (`ws://127.0.0.1:<port>/?token=...`).
//! * Path `/`            — JSON-RPC 2.0-like request/response plus server notifications.
//! * Path `/terminal/<id>` — raw binary frames (PTY output / keyboard input) and
//!   `\0`-prefixed JSON control frames (`resize` from the client, `cwd` / `exit` from the server).
//!
//! This crate only carries the envelope and topic constants; payloads are plain JSON objects
//! because they map directly onto the renderer widgets.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Request sent by the renderer: `{"id": 1, "method": "fs.readdir", "params": {...}}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Request {
    pub id: Value,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

/// Successful response: `{"id": 1, "result": ...}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Response {
    pub id: Value,
    pub result: Value,
}

/// Error response: `{"id": 1, "error": "message"}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorResponse {
    pub id: Value,
    pub error: String,
}

/// Fire-and-forget message from the renderer: `{"method": "...", "params": {...}}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Notification {
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

impl Notification {
    pub fn new(method: &str, params: Value) -> Self {
        Self {
            method: method.to_string(),
            params,
        }
    }
}

/// Prefix for terminal control frames sent by the renderer inside text WebSocket messages.
/// A NUL byte can never be confused with shell input typed by a user.
pub const TERMINAL_CONTROL_PREFIX: char = '\u{0}';

/// Telemetry topics. Each topic has its own sampling cadence on the daemon side.
pub const TOPICS: &[&str] = &[
    "cpu",
    "mem",
    "processes",
    "disks",
    "net",
    "connections",
    "gpu",
    "thermals",
    "battery",
];

/// Envelope of a telemetry push: `{"method": "telemetry.snapshot", "params": {"ts": ms, "data": {...}}}`.
pub const NOTIFY_TELEMETRY: &str = "telemetry.snapshot";
pub const NOTIFY_FS_EVENT: &str = "fs.event";
pub const NOTIFY_NET_CHUNK: &str = "net.chunk";
pub const NOTIFY_NET_END: &str = "net.end";
pub const NOTIFY_NET_ERROR: &str = "net.error";

pub fn is_topic(topic: &str) -> bool {
    TOPICS.contains(&topic)
}
