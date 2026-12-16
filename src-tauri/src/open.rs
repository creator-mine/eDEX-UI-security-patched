// Opening paths and external URLs from renderer commands.
// External URLs are restricted to http/https; file:, javascript: and custom
// schemes are rejected instead of being handed to ShellExecute.
// Files may only be opened from the eDEX-Nova data directory and only with a
// conservative, non-executable extension allowlist. Directories open in
// Explorer only.

use std::path::Path;

const ALLOWED_FILE_EXTENSIONS: &[&str] = &[
    "json", "txt", "log", "md", "pdf", "png", "jpg", "jpeg", "gif", "bmp", "webp",
];

fn allowed_file_path(canonical: &Path, data_root: &Path) -> Result<(), String> {
    let root = std::fs::canonicalize(data_root)
        .map_err(|_| "eDEX-Nova data directory is unavailable".to_string())?;
    if !canonical.starts_with(&root) {
        return Err("Files outside the eDEX-Nova data directory cannot be opened".into());
    }
    let extension = canonical
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !ALLOWED_FILE_EXTENSIONS.contains(&extension.as_str()) {
        return Err("File type not allowed for shell opening".into());
    }
    Ok(())
}

pub fn open_path(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_string());
    }
    let target = Path::new(trimmed);
    if !target.exists() {
        return Err(format!("path does not exist: {trimmed}"));
    }
    let canonical = target.canonicalize().map_err(|e| e.to_string())?;
    if !canonical.is_dir() {
        if !canonical.is_file() {
            return Err("Only regular files and directories can be opened".into());
        }
        let data_root =
            crate::data_migration::appdata_dir().join(crate::data_migration::TARGET_DIR_NAME);
        allowed_file_path(&canonical, &data_root)?;
    }
    open::that(canonical).map_err(|error| format!("could not open path: {error}"))
}

pub fn open_external(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|error| format!("invalid URL: {error}"))?;
    match parsed.scheme() {
        "http" | "https" => {
            open::that(parsed.as_str()).map_err(|error| format!("could not open URL: {error}"))
        }
        scheme => Err(format!("unsupported URL scheme: {scheme}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    #[test]
    fn external_urls_are_restricted_to_http_and_https() {
        assert!(open_external("javascript:alert(1)").is_err());
        assert!(open_external("file:///C:/Windows/win.ini").is_err());
        assert!(open_external("ms-settings:privacy").is_err());
        assert!(open_external("not a url").is_err());
        assert!(open_external("").is_err());
    }

    #[test]
    fn empty_or_missing_paths_are_rejected() {
        assert!(open_path("").is_err());
        assert!(open_path("   ").is_err());
        assert!(open_path(r"C:\definitely-missing-edex-nova-path-xyz").is_err());
    }

    #[test]
    fn file_allowlist_is_confined_to_data_dir() {
        let base = std::env::temp_dir().join(format!(
            "edex-open-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("data");
        let outside = base.join("outside");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let inside_json = root.join("settings.json");
        let inside_txt = root.join("notes.txt");
        let inside_exe = root.join("evil.exe");
        let inside_lnk = root.join("evil.lnk");
        let outside_txt = outside.join("file.txt");
        for file in [
            &inside_json,
            &inside_txt,
            &inside_exe,
            &inside_lnk,
            &outside_txt,
        ] {
            std::fs::write(file, "x").unwrap();
        }
        let root_canon = root.canonicalize().unwrap();
        assert!(allowed_file_path(&inside_json.canonicalize().unwrap(), &root_canon).is_ok());
        assert!(allowed_file_path(&inside_txt.canonicalize().unwrap(), &root_canon).is_ok());
        assert!(allowed_file_path(&inside_exe.canonicalize().unwrap(), &root_canon).is_err());
        assert!(allowed_file_path(&inside_lnk.canonicalize().unwrap(), &root_canon).is_err());
        assert!(allowed_file_path(&outside_txt.canonicalize().unwrap(), &root_canon).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }
}
