// One-time, atomic migration of user data from the Electron 3.0 data
// directory (`%APPDATA%\eDEX-UI`) to the eDEX-Nova directory
// (`%APPDATA%\eDEX-Nova`).
//
// Rules:
//   * the legacy directory is never modified or deleted;
//   * only an allowlist of user data is copied (themes, keyboards, fonts,
//     plugins, settings, shortcuts, secrets, window state, plugin data);
//     Electron/Chromium caches, logs and the old geoIP cache are not copied;
//   * data is copied into `eDEX-Nova.migrating-<pid>` first, a marker is
//     written, then the temp directory is atomically renamed to the target;
//   * any failure removes only the temp directory and falls back to the legacy
//     directory for this run (the migration is retried on the next start);
//   * an incomplete target (no settings.json and no marker) is renamed to a
//     timestamped `eDEX-Nova.incomplete-*` backup and never deleted;
//   * migrated plugin state is disabled and marked as requiring confirmation.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::json;

pub const TARGET_DIR_NAME: &str = "eDEX-Nova";
pub const LEGACY_DIR_NAME: &str = "eDEX-UI";
const MARKER_FILE: &str = ".migrated.json";
const SETTINGS_FILE: &str = "settings.json";

const ALLOWLIST_FILES: &[&str] = &[
    "settings.json",
    "shortcuts.json",
    "lastWindowState.json",
    "plugins.json",
    "plugin-settings.json",
    "plugin-data.json",
    "secrets.json",
    "versions_log.json",
];

const ALLOWLIST_DIRS: &[&str] = &["themes", "keyboards", "fonts", "plugins"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataDirSource {
    /// Target already contains settings or a migration marker.
    Existing,
    /// Legacy data was migrated into the target during this call.
    Migrated,
    /// No legacy profile exists; a fresh target directory was created.
    Fresh,
    /// Migration failed; this run uses the legacy directory.
    LegacyFallback,
}

#[derive(Debug, Clone)]
pub struct DataDirResolution {
    pub path: PathBuf,
    pub source: DataDirSource,
    pub warning: Option<String>,
}

pub fn appdata_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata);
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        return PathBuf::from(profile).join("AppData").join("Roaming");
    }
    PathBuf::from(".")
}

pub fn prepare_preview() -> io::Result<PathBuf> {
    let path = appdata_dir().join("eDEX-Nova-Preview");
    fs::create_dir_all(&path)?;
    // Reject a preview profile redirected to other application data.
    let metadata = fs::symlink_metadata(&path)?;
    if !metadata.file_type().is_dir() || metadata.file_type().is_symlink() {
        return Err(io::Error::other(
            "preview profile must be an ordinary directory",
        ));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::Error::other("preview profile must not be a junction"));
        }
    }
    Ok(path)
}

pub fn prepare() -> DataDirResolution {
    let appdata = appdata_dir();
    let resolution = resolve(&appdata);
    match resolution.source {
        DataDirSource::Existing => {
            eprintln!(
                "[eDEX-Nova] data dir: {} (existing)",
                resolution.path.display()
            );
        }
        DataDirSource::Migrated => {
            eprintln!(
                "[eDEX-Nova] migrated data from {} to {}",
                appdata.join(LEGACY_DIR_NAME).display(),
                resolution.path.display()
            );
        }
        DataDirSource::Fresh => {
            eprintln!(
                "[eDEX-Nova] data dir: {} (fresh profile)",
                resolution.path.display()
            );
        }
        DataDirSource::LegacyFallback => {
            eprintln!(
                "[eDEX-Nova] migration failed, using legacy data dir {}: {}",
                resolution.path.display(),
                resolution.warning.as_deref().unwrap_or("unknown error")
            );
        }
    }
    resolution
}

pub fn resolve(appdata: &Path) -> DataDirResolution {
    let target = appdata.join(TARGET_DIR_NAME);
    let legacy = appdata.join(LEGACY_DIR_NAME);

    if target.join(SETTINGS_FILE).is_file() || target.join(MARKER_FILE).is_file() {
        return DataDirResolution {
            path: target,
            source: DataDirSource::Existing,
            warning: None,
        };
    }

    if !legacy.join(SETTINGS_FILE).is_file() {
        // No legacy profile to migrate. Preserve any incomplete target in a
        // timestamped backup instead of deleting possible user files.
        let mut warning = None;
        if target.exists() {
            if let Err(error) = backup_incomplete_target(appdata, &target) {
                warning = Some(format!(
                    "could not preserve incomplete data dir {}: {error}",
                    target.display()
                ));
            }
        }
        return match fs::create_dir_all(&target) {
            Ok(()) => DataDirResolution {
                path: target,
                source: DataDirSource::Fresh,
                warning,
            },
            Err(error) => DataDirResolution {
                path: legacy,
                source: DataDirSource::LegacyFallback,
                warning: Some(format!("could not create {}: {error}", target.display())),
            },
        };
    }

    // Incomplete target without settings/marker: preserve it as a backup,
    // never touch the legacy directory, before the atomic rename.
    if target.exists() {
        if let Err(error) = backup_incomplete_target(appdata, &target) {
            let warning = format!(
                "could not preserve incomplete data dir {}: {error}",
                target.display()
            );
            return DataDirResolution {
                path: legacy,
                source: DataDirSource::LegacyFallback,
                warning: Some(warning),
            };
        }
    }

    let temp = appdata.join(format!(
        "{TARGET_DIR_NAME}.migrating-{}",
        std::process::id()
    ));
    if temp.exists() {
        let _ = remove_path(&temp);
    }

    match migrate_legacy(&legacy, &target, &temp) {
        Ok(()) => DataDirResolution {
            path: target,
            source: DataDirSource::Migrated,
            warning: None,
        },
        Err(error) => {
            let _ = remove_path(&temp);
            DataDirResolution {
                path: legacy,
                source: DataDirSource::LegacyFallback,
                warning: Some(error),
            }
        }
    }
}

/// Copies the allowlisted legacy entries into `temp`, writes the marker and
/// renames `temp` to `target`. On error the caller removes `temp`; the legacy
/// and target directories are not modified by this function except for the
/// final rename.
fn migrate_legacy(legacy: &Path, target: &Path, temp: &Path) -> Result<(), String> {
    if target.exists() {
        return Err(format!("target already exists: {}", target.display()));
    }
    fs::create_dir_all(temp).map_err(|e| format!("create temp dir {}: {e}", temp.display()))?;

    let mut copied: Vec<String> = Vec::new();
    for file in ALLOWLIST_FILES {
        let source = legacy.join(file);
        let metadata = match fs::symlink_metadata(&source) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("inspect {}: {error}", source.display())),
        };
        if !metadata.file_type().is_file() {
            // Skip symlinks, directories and special files; never follow a link
            // out of the legacy directory.
            continue;
        }
        fs::copy(&source, temp.join(file))
            .map_err(|e| format!("copy {}: {e}", source.display()))?;
        copied.push((*file).to_string());
    }

    for dir in ALLOWLIST_DIRS {
        let source = legacy.join(dir);
        let metadata = match fs::symlink_metadata(&source) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("inspect {}: {error}", source.display())),
        };
        if !metadata.file_type().is_dir() {
            continue;
        }
        fs::create_dir_all(temp.join(dir))
            .map_err(|e| format!("create {}: {e}", temp.join(dir).display()))?;
        copy_tree(&source, &temp.join(dir), dir, &mut copied)?;
    }

    // Settings written by Electron contain absolute paths inside the legacy
    // data directory (notably `cwd`, which defaults to the data dir). Rewrite
    // them to the new directory so terminals and file pickers do not keep
    // pointing at the old profile.
    if copied.iter().any(|entry| entry == SETTINGS_FILE) {
        rewrite_settings_paths(&temp.join(SETTINGS_FILE), legacy, target)?;
    }
    if copied.iter().any(|entry| entry == "plugins.json") {
        disable_plugins_in_place(&temp.join("plugins.json"))?;
    }

    let marker = json!({
        "from": legacy.to_string_lossy(),
        "at": SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "files": copied,
    });
    let marker_bytes = serde_json::to_vec_pretty(&marker)
        .map_err(|e| format!("serialize migration marker: {e}"))?;
    fs::write(temp.join(MARKER_FILE), marker_bytes)
        .map_err(|e| format!("write migration marker: {e}"))?;

    fs::rename(temp, target)
        .map_err(|e| format!("rename {} -> {}: {e}", temp.display(), target.display()))?;
    Ok(())
}

fn backup_incomplete_target(appdata: &Path, target: &Path) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let mut backup = appdata.join(format!("{TARGET_DIR_NAME}.incomplete-{stamp}"));
    let mut suffix = 1u32;
    while backup.exists() {
        backup = appdata.join(format!("{TARGET_DIR_NAME}.incomplete-{stamp}-{suffix}"));
        suffix += 1;
    }
    fs::rename(target, &backup).map_err(|error| {
        format!(
            "rename {} -> {}: {error}",
            target.display(),
            backup.display()
        )
    })?;
    Ok(backup)
}

fn disable_plugins_in_place(file: &Path) -> Result<(), String> {
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("read {}: {error}", file.display())),
    };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&text) else {
        // Malformed state is treated as empty and disabled by default in edexd.
        return Ok(());
    };
    let Some(map) = value.as_object_mut() else {
        return Ok(());
    };
    for entry in map.values_mut() {
        if let Some(obj) = entry.as_object_mut() {
            obj.insert("enabled".into(), json!(false));
            obj.insert("requiresConfirmation".into(), json!(true));
        } else {
            *entry = json!({ "enabled": false, "requiresConfirmation": true });
        }
    }
    let bytes = serde_json::to_vec_pretty(&value)
        .map_err(|error| format!("serialize {}: {error}", file.display()))?;
    fs::write(file, bytes).map_err(|error| format!("write {}: {error}", file.display()))
}

fn rewrite_settings_paths(file: &Path, legacy: &Path, target: &Path) -> Result<(), String> {
    let text = fs::read_to_string(file).map_err(|e| format!("read {}: {e}", file.display()))?;
    let mut value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => return Ok(()), // keep malformed settings untouched; edexd sanitizes them
    };
    let legacy_text = legacy.to_string_lossy().replace('/', "\\");
    let target_text = target.to_string_lossy().replace('/', "\\");
    let legacy_text = legacy_text.trim_end_matches('\\').to_string();
    let target_text = target_text.trim_end_matches('\\').to_string();
    let mut changed = false;
    rewrite_value_paths(&mut value, &legacy_text, &target_text, &mut changed);
    if changed {
        let rewritten = serde_json::to_vec_pretty(&value)
            .map_err(|e| format!("serialize {}: {e}", file.display()))?;
        fs::write(file, rewritten).map_err(|e| format!("write {}: {e}", file.display()))?;
    }
    Ok(())
}

fn rewrite_value_paths(
    value: &mut serde_json::Value,
    legacy: &str,
    target: &str,
    changed: &mut bool,
) {
    use serde_json::Value;
    match value {
        Value::String(text) => {
            if let Some(rest) = strip_path_prefix(text, legacy) {
                if rest.is_empty()
                    || rest.starts_with('\\')
                    || rest.starts_with('/')
                    || legacy.len() == 2
                {
                    let mut next = String::with_capacity(target.len() + rest.len());
                    next.push_str(target);
                    next.push_str(rest);
                    *text = next;
                    *changed = true;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                rewrite_value_paths(item, legacy, target, changed);
            }
        }
        Value::Object(map) => {
            for item in map.values_mut() {
                rewrite_value_paths(item, legacy, target, changed);
            }
        }
        _ => {}
    }
}

fn strip_path_prefix<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    // `get` avoids slicing inside a multi-byte UTF-8 character for non-ASCII
    // user-profile paths; a real prefix match is always on a char boundary.
    let head = text.get(..prefix.len())?;
    if head.eq_ignore_ascii_case(prefix) {
        text.get(prefix.len()..)
    } else {
        None
    }
}

fn copy_tree(
    source_dir: &Path,
    target_dir: &Path,
    relative_prefix: &str,
    copied: &mut Vec<String>,
) -> Result<(), String> {
    let entries =
        fs::read_dir(source_dir).map_err(|e| format!("read dir {}: {e}", source_dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("read entry in {}: {e}", source_dir.display()))?;
        let name = entry.file_name();
        let name_text = name.to_string_lossy().replace('\\', "/");
        let source = entry.path();
        let target = target_dir.join(&name);
        let relative = format!("{relative_prefix}/{name_text}");
        let metadata = fs::symlink_metadata(&source)
            .map_err(|e| format!("inspect {}: {e}", source.display()))?;
        let file_type = metadata.file_type();
        if file_type.is_symlink() {
            // Do not follow symlinks/junctions: they could point outside the
            // legacy data directory.
            continue;
        }
        if file_type.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|e| format!("create dir {}: {e}", target.display()))?;
            copy_tree(&source, &target, &relative, copied)?;
        } else if file_type.is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("create dir {}: {e}", parent.display()))?;
            }
            fs::copy(&source, &target).map_err(|e| format!("copy {}: {e}", source.display()))?;
            copied.push(relative);
        }
    }
    Ok(())
}

fn remove_path(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_type().is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn test_appdata(name: &str) -> PathBuf {
        let id = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "edex-nova-migration-test-{}-{}-{}",
            std::process::id(),
            name,
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, data: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, data).unwrap();
    }

    fn seed_legacy(appdata: &Path) -> PathBuf {
        let legacy = appdata.join(LEGACY_DIR_NAME);
        write(
            &legacy.join("settings.json"),
            &format!(
                "{{\"theme\":\"tron\",\"cwd\":{},\"nested\":{{\"p\":{}}}}}",
                serde_json::to_string(&legacy.join("work").to_string_lossy()).unwrap(),
                serde_json::to_string(&legacy.join("work").to_string_lossy()).unwrap()
            ),
        );
        write(&legacy.join("shortcuts.json"), "[]");
        write(
            &legacy.join("lastWindowState.json"),
            "{\"useFullscreen\":true}",
        );
        write(&legacy.join("secrets.json"), "{\"enc\":\"dpapi\"}");
        write(&legacy.join("themes/custom.json"), "{}");
        write(&legacy.join("keyboards/ru-RU.json"), "{\"layout\":\"ru\"}");
        write(&legacy.join("fonts/fira_code.woff2"), "font-bytes");
        write(&legacy.join("plugins/ai-assistant/main.js"), "// plugin");
        write(
            &legacy.join("plugins.json"),
            "{\"ai-assistant\":{\"enabled\":true,\"installedAt\":1}}",
        );
        write(&legacy.join("Cache/data_0"), "cache");
        write(&legacy.join("Code Cache/js/index"), "cache");
        write(&legacy.join("Local Storage/leveldb/000001.log"), "ls");
        write(&legacy.join("geoIPcache/GeoLite2-City.mmdb"), "geoip");
        write(&legacy.join("edex.log"), "log");
        write(&legacy.join("Preferences"), "{}");
        legacy
    }

    #[test]
    fn migrates_only_allowlisted_entries_and_keeps_legacy() {
        let appdata = test_appdata("allowlist");
        let legacy = seed_legacy(&appdata);
        let resolution = resolve(&appdata);
        assert_eq!(resolution.source, DataDirSource::Migrated);
        assert!(resolution.warning.is_none());
        let target = appdata.join(TARGET_DIR_NAME);
        assert_eq!(resolution.path, target);

        for allowed in [
            "settings.json",
            "shortcuts.json",
            "lastWindowState.json",
            "secrets.json",
            "themes/custom.json",
            "keyboards/ru-RU.json",
            "fonts/fira_code.woff2",
            "plugins/ai-assistant/main.js",
            ".migrated.json",
        ] {
            assert!(target.join(allowed).is_file(), "missing {allowed}");
        }
        for excluded in [
            "Cache/data_0",
            "Code Cache/js/index",
            "Local Storage/leveldb/000001.log",
            "geoIPcache/GeoLite2-City.mmdb",
            "edex.log",
            "Preferences",
        ] {
            assert!(!target.join(excluded).exists(), "unexpected {excluded}");
        }
        assert!(legacy.join("settings.json").is_file());
        assert!(legacy.join("Cache/data_0").is_file());
        let migrated_settings: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(target.join("settings.json")).unwrap())
                .unwrap();
        let expected_cwd = target.join("work").to_string_lossy().replace('/', "\\");
        assert_eq!(migrated_settings["cwd"], expected_cwd.as_str());
        assert_eq!(migrated_settings["nested"]["p"], expected_cwd.as_str());
        assert!(!appdata
            .join(format!(
                "{TARGET_DIR_NAME}.migrating-{}",
                std::process::id()
            ))
            .exists());

        let migrated_plugins: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(target.join("plugins.json")).unwrap())
                .unwrap();
        assert_eq!(migrated_plugins["ai-assistant"]["enabled"], false);
        assert_eq!(
            migrated_plugins["ai-assistant"]["requiresConfirmation"],
            true
        );
        assert_eq!(migrated_plugins["ai-assistant"]["installedAt"], 1);

        let marker: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(target.join(MARKER_FILE)).unwrap()).unwrap();
        assert_eq!(marker["appVersion"], env!("CARGO_PKG_VERSION"));
        assert!(marker["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "settings.json"));

        let _ = fs::remove_dir_all(&appdata);
    }

    #[test]
    fn second_run_does_not_remigrate() {
        let appdata = test_appdata("existing");
        seed_legacy(&appdata);
        let first = resolve(&appdata);
        assert_eq!(first.source, DataDirSource::Migrated);
        fs::write(first.path.join("settings.json"), "{\"changed\":true}").unwrap();
        let second = resolve(&appdata);
        assert_eq!(second.source, DataDirSource::Existing);
        assert_eq!(second.path, first.path);
        assert_eq!(
            fs::read_to_string(second.path.join("settings.json")).unwrap(),
            "{\"changed\":true}"
        );
        let _ = fs::remove_dir_all(&appdata);
    }

    #[test]
    fn fresh_profile_without_legacy() {
        let appdata = test_appdata("fresh");
        let resolution = resolve(&appdata);
        assert_eq!(resolution.source, DataDirSource::Fresh);
        assert!(appdata.join(TARGET_DIR_NAME).is_dir());
        assert!(!appdata.join(LEGACY_DIR_NAME).exists());
        let _ = fs::remove_dir_all(&appdata);
    }

    #[test]
    fn incomplete_target_is_replaced_by_migration() {
        let appdata = test_appdata("incomplete");
        seed_legacy(&appdata);
        let target = appdata.join(TARGET_DIR_NAME);
        write(&target.join("stale.txt"), "junk");
        let resolution = resolve(&appdata);
        assert_eq!(resolution.source, DataDirSource::Migrated);
        assert!(!target.join("stale.txt").exists());
        assert!(target.join("settings.json").is_file());
        let backups: Vec<_> = fs::read_dir(&appdata)
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("eDEX-Nova.incomplete-")
            })
            .collect();
        assert_eq!(backups.len(), 1);
        assert!(backups[0].path().join("stale.txt").is_file());
        let _ = fs::remove_dir_all(&appdata);
    }

    #[test]
    fn incomplete_target_without_legacy_is_preserved_in_backup() {
        let appdata = test_appdata("incomplete-fresh");
        let target = appdata.join(TARGET_DIR_NAME);
        write(&target.join("user-note.txt"), "important user file");
        let resolution = resolve(&appdata);
        assert_eq!(resolution.source, DataDirSource::Fresh);
        assert!(resolution.path.join("user-note.txt").exists() == false);
        let backups: Vec<_> = fs::read_dir(&appdata)
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("eDEX-Nova.incomplete-")
            })
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(
            fs::read_to_string(backups[0].path().join("user-note.txt")).unwrap(),
            "important user file"
        );
        let _ = fs::remove_dir_all(&appdata);
    }

    #[test]
    fn failed_migration_returns_error_and_leaves_legacy_untouched() {
        let appdata = test_appdata("failure");
        let legacy = seed_legacy(&appdata);
        let target = appdata.join(TARGET_DIR_NAME);
        let blocking_file = appdata.join("not-a-directory");
        fs::write(&blocking_file, "x").unwrap();
        let result = migrate_legacy(&legacy, &target, &blocking_file);
        assert!(result.is_err());
        assert!(!target.exists());
        assert!(legacy.join("settings.json").is_file());
        let _ = fs::remove_dir_all(&appdata);
    }
}
