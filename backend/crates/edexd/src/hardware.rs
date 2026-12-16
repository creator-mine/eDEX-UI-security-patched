//! Optional, read-only Windows inventory. Cached outside of the fast telemetry
//! sampler so a slow WMI provider cannot stall CPU/RAM updates.
use serde_json::{json, Value};

#[cfg(windows)]
pub async fn inventory() -> Value {
    use std::{
        process::Stdio,
        time::{Duration, Instant},
    };
    use tokio::{process::Command, sync::Mutex};

    static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::const_new(None);
    let mut cached = CACHE.lock().await;
    if let Some((at, value)) = cached.as_ref() {
        if at.elapsed() < Duration::from_secs(300) {
            return value.clone();
        }
    }
    const SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$r = [ordered]@{state='ready';memory=$null;disks=$null;fans=$null}
try { $r.memory = @(Get-CimInstance Win32_PhysicalMemory | Select-Object -First 64 @{N='name';E={[string]$_.DeviceLocator}},@{N='capacity';E={$_.Capacity}},@{N='speed';E={if ($_.ConfiguredClockSpeed -gt 0) {$_.ConfiguredClockSpeed}}},@{N='type';E={if ($_.SMBIOSMemoryType -gt 0) {$_.SMBIOSMemoryType}}}) } catch {}
try { $r.disks = @(Get-PhysicalDisk | Select-Object -First 32 | ForEach-Object {
  $disk = $_; $sensor = $null
  try { $sensor = $disk | Get-StorageReliabilityCounter } catch {}
  @{name=[string]$disk.FriendlyName;model=[string]$disk.Model;media=[string]$disk.MediaType;size=$disk.Size;health=[string]$disk.HealthStatus;temperature=$(if ($sensor.Temperature -gt 0) {$sensor.Temperature});wear=$(if ($sensor -and $null -ne $sensor.Wear -and $sensor.Wear -ge 0 -and $sensor.Wear -le 100) {$sensor.Wear})}
}) } catch {}
try { $r.fans = @(Get-CimInstance Win32_Fan | Select-Object -First 32 @{N='name';E={[string]$_.Name}}) } catch {}
ConvertTo-Json -InputObject $r -Depth 4 -Compress
"#;
    let Some(root) = std::env::var_os("SystemRoot") else {
        return json!({"state":"unknown"});
    };
    let exe = std::path::PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut cmd = Command::new(exe);
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        SCRIPT,
    ])
    .creation_flags(crate::win::CREATE_NO_WINDOW)
    .kill_on_drop(true)
    .stdin(Stdio::null())
    .stderr(Stdio::null());
    let result = match tokio::time::timeout(Duration::from_secs(12), cmd.output()).await {
        Ok(Ok(out)) if out.status.success() && out.stdout.len() <= 128 * 1024 => {
            serde_json::from_slice::<Value>(&out.stdout)
                .ok()
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({"state":"unknown"}))
        }
        _ => json!({"state":"unknown"}),
    };
    *cached = Some((Instant::now(), result.clone()));
    result
}

#[cfg(not(windows))]
pub async fn inventory() -> Value {
    json!({"state":"unsupported"})
}
