//! Network helpers: HTTP proxy for plugins, external IP, TCP ping and update checks.

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, USER_AGENT};
use serde_json::{json, Map, Value};
use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

pub fn valid_http_url(request: &Value) -> Result<reqwest::Url, String> {
    let raw = request
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or("Invalid network request")?;
    let url = reqwest::Url::parse(raw).map_err(|_| "Invalid URL".to_string())?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        _ => Err("Only http:// and https:// requests are allowed".into()),
    }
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

pub async fn fetch(client: &reqwest::Client, request: &Value) -> Result<Value, String> {
    let url = valid_http_url(request)?;
    let origin = url.origin().ascii_serialization();
    let timeout_ms = request
        .get("timeout")
        .and_then(|v| v.as_f64())
        .unwrap_or(120000.0) as u64;
    let mut builder = client
        .request(method_from_request(request), url.clone())
        .headers(headers_from_request(request))
        .timeout(Duration::from_millis(timeout_ms.max(1)));
    if let Some(body) = request.get("body") {
        match body {
            Value::String(s) => builder = builder.body(s.clone()),
            other if !other.is_null() => builder = builder.body(other.to_string()),
            _ => {}
        }
    }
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
    let body = response
        .text()
        .await
        .map_err(|e| format!("Network request to {origin} failed: {}", error_chain(&e)))?;
    Ok(json!({ "ok": ok, "status": status.as_u16(), "headers": headers, "body": body }))
}

/// Builds and sends a streaming request (used by `net.streamOpen`).
pub async fn send_stream_request(
    client: &reqwest::Client,
    url: &reqwest::Url,
    request: &Value,
) -> Result<reqwest::Response, String> {
    let mut builder = client
        .request(method_from_request(request), url.clone())
        .headers(headers_from_request(request));
    if let Some(body) = request.get("body") {
        match body {
            Value::String(s) => builder = builder.body(s.clone()),
            other if !other.is_null() => builder = builder.body(other.to_string()),
            _ => {}
        }
    }
    builder.send().await.map_err(|e| error_chain(&e))
}

pub async fn external_ip(local_address: Option<&str>) -> Option<String> {
    let mut builder = reqwest::Client::builder().timeout(Duration::from_millis(5000));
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
        Ok(release) => json!({
            "current": current,
            "latest": release.get("tag_name").cloned().unwrap_or(Value::Null),
            "name": release.get("name").cloned().unwrap_or(Value::Null),
            "url": release.get("html_url").cloned().unwrap_or(Value::Null),
            "body": release.get("body").cloned().unwrap_or(Value::Null),
            "publishedAt": release.get("published_at").cloned().unwrap_or(Value::Null)
        }),
        Err(e) => json!({ "current": current, "error": error_chain(&e) }),
    }
}
