use crate::window_state;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const JOURNAL_LIMIT: usize = 500;
const EVENT_TYPES: &[&str] = &[
    "app_start",
    "app_exit",
    "settings_saved",
    "theme_saved",
    "plugin_installed",
    "plugin_removed",
    "plugin_enabled",
    "plugin_disabled",
    "plugin_settings_changed",
    "backend_disconnected",
    "backend_connected",
    "plugin_permissions_changed",
];

#[derive(Serialize, serde::Deserialize, Clone)]
struct Event {
    ts: u64,
    kind: String,
}

pub struct Security {
    journal: PathBuf,
    events: Mutex<Vec<Event>>,
    windows_cache: Mutex<Option<(Instant, Value)>>,
    daemon_exe: PathBuf,
}

impl Security {
    pub fn new(journal: PathBuf, daemon_exe: PathBuf) -> Self {
        let saved = if journal.metadata().is_ok_and(|m| m.len() <= 150_000) {
            window_state::read_state_file(&journal)
        } else {
            json!({})
        };
        let mut events: Vec<Event> =
            serde_json::from_value(saved["events"].clone()).unwrap_or_default();
        events.retain(|event| EVENT_TYPES.contains(&event.kind.as_str()));
        events.drain(..events.len().saturating_sub(JOURNAL_LIMIT));
        Self {
            journal,
            events: Mutex::new(events),
            windows_cache: Mutex::new(None),
            daemon_exe,
        }
    }
    pub fn record(&self, kind: &str) {
        if !EVENT_TYPES.contains(&kind) {
            return;
        }
        let Ok(mut events) = self.events.lock() else {
            return;
        };
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        if events
            .last()
            .is_some_and(|last| last.kind == kind && ts.saturating_sub(last.ts) < 1500)
        {
            return;
        }
        let drop_count = events.len().saturating_sub(JOURNAL_LIMIT - 1);
        events.drain(..drop_count);
        events.push(Event {
            ts,
            kind: kind.to_owned(),
        });
        window_state::save_window_state(&self.journal, &json!({ "events": &*events }));
    }
    pub fn events(&self) -> Value {
        self.events
            .lock()
            .map(|events| json!(&*events))
            .unwrap_or_else(|_| json!([]))
    }
    pub fn snapshot(&self) -> Value {
        let Ok(mut cache) = self.windows_cache.try_lock() else {
            return json!({ "state": "checking" });
        };
        if let Some((updated, value)) = cache.as_ref() {
            if updated.elapsed() < Duration::from_secs(30) {
                return value.clone();
            }
        }
        let mut result = windows_status();
        result["integrity"] = integrity_status(&self.daemon_exe).into();
        *cache = Some((Instant::now(), result.clone()));
        result
    }
}

fn integrity_status(path: &std::path::Path) -> &'static str {
    use sha2::{Digest, Sha256};
    let Some(expected) = option_env!("EDEX_DAEMON_SHA256").filter(|hash| hash.len() == 64) else {
        return "unknown";
    };
    if !path
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= 128 * 1024 * 1024)
    {
        return "unknown";
    }
    let Ok(file) = std::fs::File::open(path) else {
        return "unknown";
    };
    let mut sha = Sha256::new();
    if std::io::copy(
        &mut std::io::Read::take(file, 128 * 1024 * 1024 + 1),
        &mut sha,
    )
    .is_err()
    {
        return "unknown";
    }
    if format!("{:x}", sha.finalize()) == expected {
        "match"
    } else {
        "mismatch"
    }
}

#[cfg(windows)]
fn windows_status() -> Value {
    use std::{
        io::Read,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        sync::mpsc,
        thread,
    };
    // Fixed, read-only queries. No elevation, user-supplied script or commands,
    // shell/profile loading, machine changes or external update scan.
    const SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$r = [ordered]@{state='ready';defender=$null;firewall=$null;updateReboot=$null;bitlocker=$null;secureBoot=$null;tpm=$null;uac=$null;signature=$null}
try { $s = Get-MpComputerStatus
  $r.defender = @{enabled=$s.AntivirusEnabled;realTime=$s.RealTimeProtectionEnabled}
} catch {}
try { $r.firewall = @(Get-NetFirewallProfile | Select-Object -First 3 @{N='name';E={[string]$_.Name}},@{N='enabled';E={[string]$_.Enabled}})
} catch {}
try { $r.updateReboot = [bool](Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
} catch {}
try { $r.bitlocker = @(Get-BitLockerVolume | Select-Object -First 32 @{N='mount';E={[string]$_.MountPoint}},@{N='protection';E={[string]$_.ProtectionStatus}})
} catch {}
try { $value = Get-ItemPropertyValue 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' UEFISecureBootEnabled
  if ($value -in @(0,1)) { $r.secureBoot = ($value -eq 1) }
} catch {}
try { $s = Get-Tpm
  $version = $null
  try { $version = (Get-CimInstance -Namespace 'root\cimv2\Security\MicrosoftTpm' -ClassName Win32_Tpm | Select-Object -First 1).SpecVersion } catch {}
  $r.tpm = @{present=$s.TpmPresent;ready=$s.TpmReady;version=$version}
} catch {}
try { $value = Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' EnableLUA
  if ($value -in @(0,1)) { $r.uac = ($value -eq 1) }
} catch {}
try { if ($env:EDEX_SELF_EXE) { $r.signature = [string](Get-AuthenticodeSignature -LiteralPath $env:EDEX_SELF_EXE).Status } } catch {}
ConvertTo-Json -InputObject $r -Depth 4 -Compress
"#;
    let Some(root) = std::env::var_os("SystemRoot") else {
        return json!({"state":"unknown"});
    };
    let exe = PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut command = Command::new(exe);
    command
        .creation_flags(0x0800_0000)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Ok(path) = std::env::current_exe() {
        command.env("EDEX_SELF_EXE", path);
    }
    let Ok(mut child) = command.spawn() else {
        return json!({"state":"unknown"});
    };
    let (tx, rx) = mpsc::sync_channel(1);
    if let Some(out) = child.stdout.take() {
        thread::spawn(move || {
            let mut data = Vec::new();
            if out.take(64 * 1024).read_to_end(&mut data).is_ok() {
                let _ = tx.send(data);
            }
        });
    }
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return json!({"state":"unknown"});
                }
                return rx
                    .recv_timeout(Duration::from_millis(500))
                    .ok()
                    .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                    .filter(|value| value.is_object())
                    .unwrap_or_else(|| json!({"state":"unknown"}));
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return json!({"state":"unknown"});
            }
        }
    }
}

#[cfg(not(windows))]
fn windows_status() -> Value {
    json!({ "state": "unsupported" })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn journal_drops_private_payloads_and_caps_history() {
        let path = std::env::temp_dir().join(format!(
            "edex-dashboard-journal-{}.json",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        let service = Security::new(path.clone(), PathBuf::new());
        service.record("app_start");
        service.record("an API key or terminal output");
        assert_eq!(service.events().as_array().unwrap().len(), 1);
        service.events.lock().unwrap().resize(
            JOURNAL_LIMIT,
            Event {
                ts: 1,
                kind: "app_start".into(),
            },
        );
        service.record("settings_saved");
        assert_eq!(service.events().as_array().unwrap().len(), JOURNAL_LIMIT);
        let _ = std::fs::remove_file(path);
    }
}
