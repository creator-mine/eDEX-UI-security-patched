//! Network helpers: policy-checked HTTP proxy for plugins, external IP,
//! TCP ping and update checks.

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, USER_AGENT};
use reqwest::Url;
use serde_json::{json, Map, Value};
use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
pub const DEFAULT_LOCAL_ALLOWLIST: &str = "http://localhost:11434,http://127.0.0.1:11434,http://[::1]:11434,http://localhost:1234,http://127.0.0.1:1234,http://[::1]:1234";
const UPDATE_REPO_PATH: &str = "/creator-mine/eDEX-UI-security-patched/releases/";

/// Parses a request URL and enforces basic syntax rules. Network destination
/// policy (HTTPS-only, private-network blocking, DNS pinning) is applied by
/// `resolve_allowed` before any connection is made.
pub fn parse_http_url(request: &Value) -> Result<Url, String> {
    let raw = request
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or("Invalid network request")?;
    let url = Url::parse(raw).map_err(|_| "Invalid URL".to_string())?;
    match url.scheme() {
        "http" | "https" => {}
        _ => return Err("Only http:// and https:// requests are allowed".into()),
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URL credentials are not allowed".into());
    }
    if url.host_str().map(|h| h.is_empty()).unwrap_or(true) {
        return Err("URL host is required".into());
    }
    Ok(url)
}

fn allowlist_origins(settings: &Value) -> Vec<String> {
    let raw = settings
        .get("localNetworkAllowlist")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_LOCAL_ALLOWLIST);
    raw.split(',')
        .filter_map(|entry| {
            let trimmed = entry.trim();
            if trimmed.is_empty() {
                return None;
            }
            Url::parse(trimmed)
                .ok()
                .filter(|url| matches!(url.scheme(), "http" | "https"))
                .filter(|url| url.username().is_empty() && url.password().is_none())
                .map(|url| url.origin().ascii_serialization())
        })
        .collect()
}

pub fn is_allowlisted(url: &Url, settings: &Value) -> bool {
    let origin = url.origin().ascii_serialization();
    allowlist_origins(settings)
        .iter()
        .any(|entry| entry == &origin)
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64) // carrier-grade NAT
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
                || o[0] >= 240
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
                return true;
            }
            // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible addresses.
            if s[..5] == [0, 0, 0, 0, 0] && (s[5] == 0xffff || s[5] == 0) {
                let v4 = std::net::Ipv4Addr::new(
                    (s[6] >> 8) as u8,
                    s[6] as u8,
                    (s[7] >> 8) as u8,
                    s[7] as u8,
                );
                return is_blocked_ip(IpAddr::V4(v4));
            }
            // Unique local (fc00::/7), link-local (fe80::/10), site-local (fec0::/10).
            (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xffc0) == 0xfec0
        }
    }
}

/// Resolves the destination and applies the local/private network policy.
/// Returns the resolved addresses so the HTTP client can pin them and avoid
/// a second, unvalidated DNS lookup (DNS rebinding).
pub async fn resolve_allowed(settings: &Value, url: &Url) -> Result<Vec<SocketAddr>, String> {
    let host = url.host_str().ok_or("URL has no host")?;
    let port = url.port_or_known_default().ok_or("URL has no valid port")?;
    let allowlisted = is_allowlisted(url, settings);
    let host_unbracketed = host.trim_start_matches('[').trim_end_matches(']');
    let mut addrs: Vec<SocketAddr> = Vec::new();
    if let Ok(ip) = host_unbracketed.parse::<IpAddr>() {
        addrs.push(SocketAddr::new(ip, port));
    } else {
        let lookup = tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| format!("Could not resolve {host}: {e}"))?;
        addrs.extend(lookup);
    }
    if addrs.is_empty() {
        return Err(format!("Could not resolve {host}"));
    }
    if !allowlisted {
        if url.scheme() != "https" {
            return Err("Remote requests require HTTPS".into());
        }
        let lower = host.to_ascii_lowercase();
        let local_name =
            lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local");
        if local_name || addrs.iter().any(|addr| is_blocked_ip(addr.ip())) {
            return Err("Local or private network destinations are not allowed".into());
        }
    }
    Ok(addrs)
}

fn timeout_ms(request: &Value) -> Duration {
    let ms = request
        .get("timeout")
        .and_then(|v| v.as_f64())
        .unwrap_or(120_000.0);
    Duration::from_millis(ms.clamp(1.0, 120_000.0) as u64)
}

fn build_pinned_client(
    host: &str,
    addrs: &[SocketAddr],
    timeout: Duration,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .user_agent("eDEX-UI")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout);
    let host_trim = host.trim_start_matches('[').trim_end_matches(']');
    if host_trim.parse::<IpAddr>().is_err() {
        builder = builder.resolve_to_addrs(host, addrs);
    }
    builder.build().map_err(|e| error_chain(&e))
}

fn headers_from_request(request: &Value) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if let Some(map) = request.get("headers").and_then(|v| v.as_object()) {
        for (k, v) in map {
            if let (Ok(name), Some(value)) = (HeaderName::from_bytes(k.as_bytes()), v.as_str()) {
                if let Ok(val) = HeaderValue::from_str(value) {
                    headers.insert(name, val);
                }
            }
        }
    }
    headers
}

fn method_from_request(request: &Value) -> reqwest::Method {
    request
        .get("method")
        .and_then(|v| v.as_str())
        .and_then(|m| reqwest::Method::from_bytes(m.to_ascii_uppercase().as_bytes()).ok())
        .unwrap_or(reqwest::Method::GET)
}

fn error_chain(err: &reqwest::Error) -> String {
    let mut text = err.to_string();
    let mut source: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(err);
    while let Some(cause) = source {
        text.push_str(": ");
        text.push_str(&cause.to_string());
        source = cause.source();
    }
    text
}

fn apply_body(builder: reqwest::RequestBuilder, request: &Value) -> reqwest::RequestBuilder {
    match request.get("body") {
        Some(Value::String(s)) => builder.body(s.clone()),
        Some(other) if !other.is_null() => builder.body(other.to_string()),
        _ => builder,
    }
}

/// Proxies one bounded HTTP(S) request after policy/DNS validation.
pub async fn fetch(settings: &Value, request: &Value) -> Result<Value, String> {
    let url = parse_http_url(request)?;
    let origin = url.origin().ascii_serialization();
    let host = url.host_str().ok_or("URL has no host")?.to_string();
    let timeout = timeout_ms(request);
    let addrs = resolve_allowed(settings, &url).await?;
    let client = build_pinned_client(&host, &addrs, timeout)?;
    let builder = client
        .request(method_from_request(request), url.clone())
        .headers(headers_from_request(request))
        .timeout(timeout);
    let builder = apply_body(builder, request);
    let response = builder
        .send()
        .await
        .map_err(|e| format!("Network request to {origin} failed: {}", error_chain(&e)))?;
    let status = response.status();
    let ok = status.is_success();
    let mut headers = Map::new();
    for (k, v) in response.headers() {
        if let Ok(text) = v.to_str() {
            headers.insert(k.as_str().to_string(), Value::String(text.to_string()));
        }
    }
    let mut response = response;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Network request to {origin} failed: {}", error_chain(&e)))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err("Response too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Ok(json!({ "ok": ok, "status": status.as_u16(), "headers": headers, "body": body }))
}

/// Validates, resolves, pins and sends a streaming request (used by
/// `net.streamOpen`). Returns the response and its validated origin.
pub async fn open_stream(
    settings: &Value,
    request: &Value,
) -> Result<(reqwest::Response, String), String> {
    let url = parse_http_url(request)?;
    let origin = url.origin().ascii_serialization();
    let host = url.host_str().ok_or("URL has no host")?.to_string();
    let timeout = timeout_ms(request);
    let addrs = resolve_allowed(settings, &url).await?;
    let client = build_pinned_client(&host, &addrs, timeout)?;
    let builder = client
        .request(method_from_request(request), url.clone())
        .headers(headers_from_request(request))
        .timeout(timeout);
    let builder = apply_body(builder, request);
    let response = builder
        .send()
        .await
        .map_err(|e| format!("Network request to {origin} failed: {}", error_chain(&e)))?;
    Ok((response, origin))
}

pub async fn external_ip(local_address: Option<&str>) -> Option<String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_millis(5000))
        .redirect(reqwest::redirect::Policy::none());
    if let Some(local) = local_address.and_then(|l| l.parse::<IpAddr>().ok()) {
        builder = builder.local_address(local);
    }
    let client = builder.build().ok()?;
    let response = client
        .get("https://myexternalip.com/json")
        .header(USER_AGENT, "eDEX-UI")
        .send()
        .await
        .ok()?;
    let value: Value = response.json().await.ok()?;
    value
        .get("ip")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

pub async fn ping(addr: &str, port: u16, local_address: Option<&str>) -> Option<u64> {
    let started = Instant::now();
    let remote_host = addr.to_string();
    let result = tokio::time::timeout(Duration::from_millis(2000), async {
        match local_address.and_then(|l| l.parse::<IpAddr>().ok()) {
            Some(local) => {
                let socket = if local.is_ipv4() {
                    tokio::net::TcpSocket::new_v4()
                } else {
                    tokio::net::TcpSocket::new_v6()
                }?;
                socket.bind(SocketAddr::new(local, 0))?;
                let addrs = tokio::net::lookup_host((remote_host.as_str(), port)).await?;
                let target = addrs.into_iter().next().ok_or_else(|| {
                    std::io::Error::new(std::io::ErrorKind::NotFound, "resolve failed")
                })?;
                socket.connect(target).await?;
                Ok::<(), std::io::Error>(())
            }
            None => {
                tokio::net::TcpStream::connect((remote_host.as_str(), port)).await?;
                Ok(())
            }
        }
    })
    .await;
    match result {
        Ok(Ok(())) => Some(started.elapsed().as_millis() as u64),
        _ => None,
    }
}

pub fn valid_release_tag(tag: &str) -> bool {
    if tag.is_empty() || tag.len() > 64 {
        return false;
    }
    let Some(rest) = tag.strip_prefix('v') else {
        return false;
    };
    let core_end = rest.find(['-', '+']).unwrap_or(rest.len());
    let (core, suffix) = rest.split_at(core_end);
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() < 2
        || parts
            .iter()
            .any(|p| p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()))
    {
        return false;
    }
    suffix
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
}

pub fn valid_release_url(raw: &str) -> bool {
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.path().starts_with(UPDATE_REPO_PATH)
        && url.username().is_empty()
        && url.password().is_none()
}

fn sanitize_release(current: &str, release: &Value) -> Value {
    let latest = release
        .get("tag_name")
        .and_then(Value::as_str)
        .filter(|tag| valid_release_tag(tag))
        .map(|tag| Value::String(tag.to_string()))
        .unwrap_or(Value::Null);
    let url = release
        .get("html_url")
        .and_then(Value::as_str)
        .filter(|url| valid_release_url(url))
        .map(|url| Value::String(url.to_string()))
        .unwrap_or(Value::Null);
    let name = release
        .get("name")
        .and_then(Value::as_str)
        .map(|text| Value::String(text.chars().take(256).collect()))
        .unwrap_or(Value::Null);
    let body = release
        .get("body")
        .and_then(Value::as_str)
        .map(|text| Value::String(text.chars().take(16_384).collect()))
        .unwrap_or(Value::Null);
    let published_at = release
        .get("published_at")
        .and_then(Value::as_str)
        .map(|text| Value::String(text.chars().take(64).collect()))
        .unwrap_or(Value::Null);
    json!({
        "current": current,
        "latest": latest,
        "name": name,
        "url": url,
        "body": body,
        "publishedAt": published_at
    })
}

pub async fn update_check(client: &reqwest::Client, current: &str) -> Value {
    let repo = "creator-mine/eDEX-UI-security-patched";
    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let response = match client.get(url).header(USER_AGENT, "eDEX-UI").send().await {
        Ok(r) => r,
        Err(e) => return json!({ "current": current, "error": error_chain(&e) }),
    };
    if !response.status().is_success() {
        let error = if response.status().as_u16() == 404 {
            "no-releases".to_string()
        } else {
            format!("HTTP {}", response.status().as_u16())
        };
        return json!({ "current": current, "error": error });
    }
    match response.json::<Value>().await {
        Ok(release) => sanitize_release(current, &release),
        Err(e) => json!({ "current": current, "error": error_chain(&e) }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_settings() -> Value {
        json!({ "localNetworkAllowlist": DEFAULT_LOCAL_ALLOWLIST })
    }

    #[test]
    fn parses_only_http_urls_without_credentials() {
        assert!(parse_http_url(&json!({ "url": "ftp://example.com/x" })).is_err());
        assert!(parse_http_url(&json!({ "url": "file:///C:/Windows/win.ini" })).is_err());
        assert!(parse_http_url(&json!({ "url": "https://user:pass@example.com/" })).is_err());
        assert!(parse_http_url(&json!({ "url": "not a url" })).is_err());
        assert!(parse_http_url(&json!({ "url": "https://example.com/x" })).is_ok());
    }

    #[tokio::test]
    async fn blocks_private_metadata_and_non_allowlisted_loopback() {
        let settings = default_settings();
        for raw in [
            "https://127.0.0.1/",
            "https://10.0.0.1/",
            "https://192.168.1.1/",
            "https://169.254.169.254/latest/meta-data/",
            "https://[::1]/",
            "http://example.com/",
            "http://192.168.1.1/",
        ] {
            let url = parse_http_url(&json!({ "url": raw })).unwrap();
            assert!(
                resolve_allowed(&settings, &url).await.is_err(),
                "expected {raw} to be rejected"
            );
        }
        // Explicit loopback allowlist entries remain usable over HTTP.
        for raw in ["http://localhost:11434/", "http://127.0.0.1:11434/"] {
            let url = parse_http_url(&json!({ "url": raw })).unwrap();
            assert!(
                resolve_allowed(&settings, &url).await.is_ok(),
                "expected {raw} to be allowed"
            );
        }
        // A different localhost port is not in the allowlist.
        let other_port = parse_http_url(&json!({ "url": "http://127.0.0.1:9999/" })).unwrap();
        assert!(resolve_allowed(&settings, &other_port).await.is_err());
        // Public literal HTTPS destinations are allowed.
        let public = parse_http_url(&json!({ "url": "https://8.8.8.8/" })).unwrap();
        assert!(resolve_allowed(&settings, &public).await.is_ok());
    }

    #[test]
    fn release_metadata_is_sanitized() {
        assert!(valid_release_tag("v4.0.1"));
        assert!(valid_release_tag("v4.1.0-rc.1"));
        assert!(!valid_release_tag("<svg/onload=alert(1)>"));
        assert!(!valid_release_tag("v4.0.0' onclick='x"));
        assert!(!valid_release_tag("4.0.0"));
        assert!(valid_release_url(
            "https://github.com/creator-mine/eDEX-UI-security-patched/releases/tag/v4.0.1"
        ));
        assert!(!valid_release_url("javascript:alert(1)"));
        assert!(!valid_release_url(
            "https://github.com/evil/repo/releases/tag/v4.0.1"
        ));
        assert!(!valid_release_url(
            "https://github.com/creator-mine/eDEX-UI-security-patched/releases/../../evil"
        ));
        let release = json!({
            "tag_name": "<svg/onload=alert(1)>",
            "html_url": "javascript:alert(1)",
            "name": { "nested": true },
            "body": null,
            "published_at": 123
        });
        let out = sanitize_release("4.0.0", &release);
        assert!(out["latest"].is_null());
        assert!(out["url"].is_null());
        assert!(out["name"].is_null());
        assert!(out["body"].is_null());
        assert!(out["publishedAt"].is_null());
    }
}
