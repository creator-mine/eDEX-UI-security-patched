// Opening paths and external URLs from renderer commands.
// External URLs are restricted to http/https; file:, javascript: and custom
// schemes are rejected instead of being handed to ShellExecute.

pub fn open_path(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_string());
    }
    let target = std::path::Path::new(trimmed);
    if !target.exists() {
        return Err(format!("path does not exist: {trimmed}"));
    }
    open::that(target).map_err(|error| format!("could not open path: {error}"))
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
}
