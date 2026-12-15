// Fallback custom protocol `edex://` (on Windows: http://edex.localhost/...).
// Serves only regular files below the allowed user-data directories
// (%APPDATA%\eDEX-Nova\fonts and \plugins) with CORS headers. The renderer
// normally uses Tauri's asset protocol; this handler is kept as a drop-in
// fallback in case a WebView2/asset-protocol edge case appears.

use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use tauri::http::{header, Method, Request, Response, StatusCode};

type ProtocolResponse = Response<Cow<'static, [u8]>>;

fn mime_for(path: &Path) -> String {
    let essence = mime_guess::from_path(path)
        .first_or_octet_stream()
        .essence_str()
        .to_owned();
    if essence.starts_with("text/")
        || essence == "application/javascript"
        || essence == "application/json"
        || essence == "image/svg+xml"
    {
        format!("{essence}; charset=utf-8")
    } else {
        essence
    }
}

fn respond(status: StatusCode, mime: &str, body: impl Into<Vec<u8>>) -> ProtocolResponse {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Cow::Owned(body.into()))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(&b""[..])))
}

pub fn handle(roots: &[PathBuf], request: &Request<Vec<u8>>) -> ProtocolResponse {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return respond(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain; charset=utf-8",
            "method not allowed",
        );
    }

    let raw = request.uri().path().trim_start_matches('/');
    let decoded = match percent_decode_str(raw).decode_utf8() {
        Ok(value) => value.into_owned(),
        Err(_) => {
            return respond(
                StatusCode::BAD_REQUEST,
                "text/plain; charset=utf-8",
                "bad path",
            )
        }
    };
    if decoded.trim().is_empty() {
        return respond(
            StatusCode::BAD_REQUEST,
            "text/plain; charset=utf-8",
            "missing path",
        );
    }

    // `convertFileSrc` percent-encodes the whole Windows path; accept both
    // "C:\dir\file" and "C:/dir/file" after decoding.
    let candidate = PathBuf::from(decoded.replace('/', "\\"));
    let canonical = match candidate.canonicalize() {
        Ok(path) => path,
        Err(_) => {
            return respond(
                StatusCode::NOT_FOUND,
                "text/plain; charset=utf-8",
                "not found",
            )
        }
    };

    let allowed = roots.iter().any(|root| match root.canonicalize() {
        Ok(canonical_root) => canonical.starts_with(&canonical_root),
        Err(_) => false,
    });
    if !allowed {
        return respond(
            StatusCode::FORBIDDEN,
            "text/plain; charset=utf-8",
            "forbidden",
        );
    }
    if !canonical.is_file() {
        return respond(
            StatusCode::FORBIDDEN,
            "text/plain; charset=utf-8",
            "not a file",
        );
    }

    match fs::read(&canonical) {
        Ok(bytes) => {
            let mime = mime_for(&canonical);
            if request.method() == Method::HEAD {
                respond(StatusCode::OK, &mime, Vec::new())
            } else {
                respond(StatusCode::OK, &mime, bytes)
            }
        }
        Err(_) => respond(
            StatusCode::NOT_FOUND,
            "text/plain; charset=utf-8",
            "not readable",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_root() -> PathBuf {
        let id = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "edex-nova-protocol-test-{}-{}",
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn request(uri: &str) -> Request<Vec<u8>> {
        Request::builder()
            .method("GET")
            .uri(uri)
            .body(Vec::new())
            .unwrap()
    }

    #[test]
    fn serves_whitelisted_file_and_rejects_outside_and_traversal() {
        let root = temp_root();
        let outside = root.parent().unwrap().join(format!(
            "edex-nova-protocol-outside-{}-{}.txt",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::write(&outside, "secret").unwrap();
        fs::create_dir_all(root.join("plugins")).unwrap();
        let style = root.join("plugins").join("style.css");
        fs::write(&style, "body { color: red; }").unwrap();

        let encoded_style = style.to_string_lossy().replace('\\', "/");
        let ok = handle(&[root.clone()], &request(&format!("/{encoded_style}")));
        assert_eq!(ok.status(), StatusCode::OK);
        assert!(ok.headers()[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("text/css"));

        let encoded_outside = percent_encoding::utf8_percent_encode(
            &outside.to_string_lossy(),
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let denied = handle(&[root.clone()], &request(&format!("/{encoded_outside}")));
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        // Traversal must never resolve to a served file; depending on the
        // process cwd the target either exists (403) or does not (404).
        let traversal = handle(
            &[root.clone()],
            &request("/..%2F..%2F..%2FWindows%2Fwin.ini"),
        );
        assert!(matches!(
            traversal.status(),
            StatusCode::FORBIDDEN | StatusCode::NOT_FOUND
        ));

        let missing = handle(
            &[root.clone()],
            &request("/C%3A%5C__missing__%5Cfile.woff2"),
        );
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        let _ = fs::remove_file(&outside);
        let _ = fs::remove_dir_all(&root);
    }
}
