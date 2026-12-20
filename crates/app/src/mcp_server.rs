//! Local HTTP endpoint for the MCP server (`POST http://127.0.0.1:<port>/mcp`).
//!
//! Safety measures:
//! - It listens on the loopback address only, and is off until the user switches it on.
//! - Every request needs `Authorization: Bearer <token>`. Only a SHA-256 hash of the token is stored on
//!   disk; the token itself is shown once, when it is created.
//! - Requests that carry an `Origin` header (that is, from a web page) or a foreign `Host` header are
//!   refused, which blocks cross-site and DNS-rebinding attacks.
//! - Bodies are limited to 1 MB, connections time out, and every tool call is written to an audit log
//!   (tool, read or write, success, ids and counts; ids are file paths, so they include note titles, but never note text).

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::mcp::{self, Audit, Policy};
use crate::po::PoState;
use crate::service::Notes;

pub const DEFAULT_PORT: u16 = 47821;
const MAX_BODY: usize = 1024 * 1024;
const MAX_HEADERS: usize = 16 * 1024;
const AUDIT_ROTATE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    pub allow_write: bool,
    pub port: u16,
    /// Hex SHA-256 of the access token. Empty until a token has been created.
    pub token_hash: String,
    /// Notebook ids the assistant is limited to (with what is below them). Empty: the whole vault.
    #[serde(default)]
    pub folders: Vec<String>,
    /// Whether the customer list (names, contacts) may be read and changed. Off unless the user switches it on.
    #[serde(default)]
    pub share_customers: bool,
    /// Mask e-mail addresses, IBANs and phone numbers in what tools return (for an assistant that runs outside this computer). Never saved.
    #[serde(skip)]
    pub mask: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config { enabled: false, allow_write: false, port: DEFAULT_PORT, token_hash: String::new(), folders: Vec::new(), share_customers: false, mask: false }
    }
}

impl Config {
    pub fn load(dir: &Path) -> Config {
        fs::read_to_string(dir.join("mcp.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        let path = dir.join("mcp.json");
        fs::write(&path, serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        restrict(&path);
        Ok(())
    }
}

#[cfg(unix)]
fn restrict(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
}
#[cfg(not(unix))]
fn restrict(_: &Path) {}

pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// A new random token (256 bits, hex) with the `nfmcp_` prefix, so it is recognisable if it leaks.
pub fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("no secure random numbers available: {e}"))?;
    Ok(format!("nfmcp_{}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()))
}

/// Compares in time that does not depend on where the strings differ.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

// ---- audit log -----------------------------------------------------------------------------------------

pub fn audit_path(dir: &Path) -> PathBuf {
    dir.join("mcp-audit.log")
}

/// One line of the audit log, as shown in Settings.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct AuditLine {
    #[ts(type = "number")]
    pub ts_ms: u64,
    pub tool: String,
    pub write: bool,
    pub ok: bool,
    pub detail: String,
}

/// The newest `limit` lines of the audit log, newest first. Lines that cannot be read are skipped.
pub fn read_audit(dir: &Path, limit: usize) -> Vec<AuditLine> {
    let text = fs::read_to_string(audit_path(dir)).unwrap_or_default();
    text.lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter_map(|v| Some(AuditLine { ts_ms: v.get("ts_ms")?.as_u64()?, tool: v.get("tool")?.as_str()?.to_string(), write: v.get("write")?.as_bool()?, ok: v.get("ok")?.as_bool()?, detail: v.get("detail")?.as_str().unwrap_or("").to_string() }))
        .take(limit)
        .collect()
}

pub fn write_audit(dir: &Path, a: &Audit) {
    let path = audit_path(dir);
    if fs::metadata(&path).map(|m| m.len() > AUDIT_ROTATE_BYTES).unwrap_or(false) {
        let _ = fs::rename(&path, dir.join("mcp-audit.log.1"));
    }
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let line = json!({ "ts_ms": ms, "tool": a.tool, "write": a.write, "ok": a.ok, "detail": a.detail }).to_string();
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{line}");
        restrict(&path);
    }
}

// ---- HTTP ------------------------------------------------------------------------------------------------

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

fn read_request(stream: &mut TcpStream) -> Result<Request, (u16, &'static str)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > MAX_HEADERS {
            return Err((431, "headers too large"));
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return Err((400, "incomplete request")),
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    };
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split_whitespace();
    let (method, path) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
    if headers.iter().any(|(k, _)| k == "transfer-encoding") {
        return Err((411, "send a Content-Length instead of chunked encoding"));
    }
    let len: usize = headers.iter().find(|(k, _)| k == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return Err((413, "body too large"));
    }
    let mut body = buf[end + 4..].to_vec();
    while body.len() < len {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return Err((400, "incomplete body")),
            Ok(n) => body.extend_from_slice(&chunk[..n]),
        }
    }
    body.truncate(len);
    Ok(Request { method, path, headers, body })
}

fn respond(stream: &mut TcpStream, status: u16, body: &str, extra: &[(&str, &str)]) {
    let reason = match status {
        200 => "OK", 202 => "Accepted", 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found",
        405 => "Method Not Allowed", 411 => "Length Required", 413 => "Payload Too Large", 415 => "Unsupported Media Type", 431 => "Request Header Fields Too Large", _ => "Error",
    };
    let mut head = format!("HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n", body.len());
    if !body.is_empty() {
        head.push_str("Content-Type: application/json\r\n");
    }
    for (k, v) in extra {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

/// Decides what to answer. Separated from the socket so it can be tested.
/// Returns `(status, body, changed)`; `audit` is called for each tool call.
fn route(req: &Request, cfg: &Config, port: u16, notes: &Mutex<Notes>, po: Option<&PoState>, jira: Option<&crate::jira::Jira>, customers: Option<&crate::customers::CustomersState>, products: Option<&crate::products::ProductsState>, dir: &Path, audit: &mut dyn FnMut(&Audit)) -> (u16, String, bool) {
    let err = |s: u16, m: &str| (s, json!({ "error": m }).to_string(), false);
    if req.path != "/mcp" {
        return err(404, "not found");
    }
    // A browser always sends Origin; real MCP clients do not. Refusing it blocks web pages from using the token.
    if req.header("origin").is_some() {
        return err(403, "browser requests are not allowed");
    }
    let host_ok = matches!(req.header("host"), Some(h) if h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
    if !host_ok {
        return err(403, "unexpected Host header");
    }
    let given = req.header("authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    if cfg.token_hash.is_empty() || !same(&hash_token(given), &cfg.token_hash) {
        std::thread::sleep(Duration::from_millis(250)); // slows down guessing
        return err(401, "missing or wrong access token");
    }
    if req.method != "POST" {
        return err(405, "use POST");
    }
    if !req.header("content-type").is_some_and(|c| c.to_ascii_lowercase().starts_with("application/json")) {
        return err(415, "send application/json");
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&req.body) else {
        return (200, json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "parse error" } }).to_string(), false);
    };
    if msg.is_array() {
        return (200, json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32600, "message": "batches are not supported" } }).to_string(), false);
    }
    let Ok(mut guard) = notes.lock() else { return err(500, "internal state is unavailable") };
    let out = mcp::handle_with(&mut guard, &Policy { allow_write: cfg.allow_write, folders: cfg.folders.clone() }, &mcp::Ext { data_dir: Some(dir), po, jira, customers: customers.filter(|_| cfg.share_customers), products }, &msg);
    drop(guard);
    if let Some(a) = &out.audit {
        audit(a);
    }
    match out.response {
        Some(mut r) => {
            if cfg.mask {
                crate::claude::mask_json(&mut r);
            }
            (200, r.to_string(), out.changed)
        }
        None => (202, String::new(), false),
    }
}

// ---- server lifecycle ---------------------------------------------------------------------------------------

pub struct Running {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl Running {
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
    }
}

/// Starts listening on `127.0.0.1:<port>`. `on_change` runs after a tool call changed data.
pub fn start(
    cfg: Arc<Mutex<Config>>,
    notes: Arc<Mutex<Notes>>,
    po: Arc<PoState>,
    dir: PathBuf,
    on_change: Arc<dyn Fn() + Send + Sync>,
    observer: Option<Arc<dyn Fn(&Audit) + Send + Sync>>,
    jira: Option<Arc<crate::jira::Jira>>,
    customers: Option<Arc<crate::customers::CustomersState>>,
    products: Option<Arc<crate::products::ProductsState>>,
) -> Result<Running, String> {
    let port = cfg.lock().map_err(|_| "settings are unavailable")?.port;
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).map_err(|e| format!("cannot listen on 127.0.0.1:{port}: {e}"))?;
    if port == 0 {
        // port 0 means "any free port": remember which one it got, so the Host check below knows it
        let got = listener.local_addr().map_err(|e| e.to_string())?.port();
        cfg.lock().map_err(|_| "settings are unavailable")?.port = got;
    }
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let join = std::thread::spawn(move || {
        while !flag.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
                    let snapshot = match cfg.lock() {
                        Ok(c) => c.clone(),
                        Err(_) => continue,
                    };
                    match read_request(&mut stream) {
                        Err((status, msg)) => respond(&mut stream, status, &json!({ "error": msg }).to_string(), &[]),
                        Ok(req) => {
                            let (status, body, changed) = route(&req, &snapshot, snapshot.port, &notes, Some(&po), jira.as_deref(), customers.as_deref(), products.as_deref(), &dir, &mut |a| { write_audit(&dir, a); if let Some(o) = &observer { o(a); } });
                            let extra: &[(&str, &str)] = if status == 401 { &[("WWW-Authenticate", "Bearer")] } else if status == 405 { &[("Allow", "POST")] } else { &[] };
                            respond(&mut stream, status, &body, extra);
                            if changed {
                                on_change();
                            }
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(40)),
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        }
    });
    Ok(Running { stop, join: Some(join) })
}

/// Read-only access for one answer by Claude Code: a server on a free port of this computer, with a random one-time token, that can only read
/// and masks personal details in what it returns. It ends when this value is dropped.
pub struct ReadOnlyAccess {
    pub url: String,
    pub token: String,
    running: Option<Running>,
}

impl Drop for ReadOnlyAccess {
    fn drop(&mut self) {
        if let Some(r) = self.running.take() {
            r.stop();
        }
    }
}

pub fn start_read_only(notes: Arc<Mutex<Notes>>, po: Arc<PoState>, dir: PathBuf, observer: Option<Arc<dyn Fn(&Audit) + Send + Sync>>, jira: Option<Arc<crate::jira::Jira>>) -> Result<ReadOnlyAccess, String> {
    let token = new_token()?;
    let cfg = Arc::new(Mutex::new(Config { enabled: true, allow_write: false, port: 0, token_hash: hash_token(&token), folders: Vec::new(), share_customers: false, mask: true }));
    let running = start(cfg.clone(), notes, po, dir, Arc::new(|| {}), observer, jira, None, None)?;
    let port = cfg.lock().map_err(|_| "settings are unavailable")?.port;
    Ok(ReadOnlyAccess { url: format!("http://127.0.0.1:{port}/mcp"), token, running: Some(running) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(name: &str) -> (Mutex<Notes>, PathBuf) {
        let dir = std::env::temp_dir().join(format!("nf-mcpsrv-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        (Mutex::new(Notes::open_with_vault(dir.join("notes.db"), &dir.join("vault")).unwrap()), dir)
    }

    fn cfg(token: &str, write: bool) -> Config {
        Config { enabled: true, allow_write: write, port: 4000, token_hash: hash_token(token), folders: Vec::new(), share_customers: false, mask: false }
    }

    fn req(method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Request {
        Request { method: method.into(), path: path.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body: body.as_bytes().to_vec() }
    }

    const GOOD: [(&str, &str); 3] = [("host", "127.0.0.1:4000"), ("authorization", "Bearer secret"), ("content-type", "application/json")];
    const PING: &str = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;

    fn go(r: &Request, c: &Config, n: &Mutex<Notes>) -> (u16, String, bool) {
        route(r, c, 4000, n, None, None, None, None, std::path::Path::new("."), &mut |_| {})
    }

    #[test]
    fn a_correct_request_is_answered() {
        let (n, _) = setup("ok");
        let (s, body, _) = go(&req("POST", "/mcp", &GOOD, PING), &cfg("secret", false), &n);
        assert_eq!(s, 200);
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["result"], json!({}));
        // localhost is accepted as a host name too
        let h = [("host", "localhost:4000"), GOOD[1], GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &h, PING), &cfg("secret", false), &n).0, 200);
    }

    #[test]
    fn requests_without_the_right_token_are_refused() {
        let (n, _) = setup("auth");
        let c = cfg("secret", true);
        let wrong = [GOOD[0], ("authorization", "Bearer guess"), GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &wrong, PING), &c, &n).0, 401);
        let none = [GOOD[0], GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &none, PING), &c, &n).0, 401);
        let basic = [GOOD[0], ("authorization", "Basic c2VjcmV0"), GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &basic, PING), &c, &n).0, 401);
        // no token created yet: nothing gets in, not even an empty one
        let empty = Config { token_hash: String::new(), ..c.clone() };
        let blank = [GOOD[0], ("authorization", "Bearer "), GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &blank, PING), &empty, &n).0, 401);
    }

    #[test]
    fn web_pages_and_other_hosts_are_refused_even_with_the_token() {
        let (n, _) = setup("web");
        let c = cfg("secret", true);
        let mut h = GOOD.to_vec();
        h.push(("origin", "https://evil.example"));
        assert_eq!(go(&req("POST", "/mcp", &h, PING), &c, &n).0, 403);
        let rebinding = [("host", "evil.example:4000"), GOOD[1], GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &rebinding, PING), &c, &n).0, 403);
        let wrong_port = [("host", "127.0.0.1:9999"), GOOD[1], GOOD[2]];
        assert_eq!(go(&req("POST", "/mcp", &wrong_port, PING), &c, &n).0, 403);
    }

    #[test]
    fn method_path_and_content_checks() {
        let (n, _) = setup("shape");
        let c = cfg("secret", true);
        assert_eq!(go(&req("GET", "/mcp", &GOOD, ""), &c, &n).0, 405);
        assert_eq!(go(&req("POST", "/other", &GOOD, PING), &c, &n).0, 404);
        let text = [GOOD[0], GOOD[1], ("content-type", "text/plain")];
        assert_eq!(go(&req("POST", "/mcp", &text, PING), &c, &n).0, 415);
        assert!(go(&req("POST", "/mcp", &GOOD, "{not json"), &c, &n).1.contains("-32700"));
        assert!(go(&req("POST", "/mcp", &GOOD, "[]"), &c, &n).1.contains("batches"));
        // a notification gets 202 and no body
        let (s, body, _) = go(&req("POST", "/mcp", &GOOD, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#), &c, &n);
        assert_eq!((s, body.as_str()), (202, ""));
    }

    #[test]
    fn tool_calls_follow_the_write_switch_and_are_audited() {
        let (n, _) = setup("tools");
        let call = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Secret plans","body":"TOP SECRET TEXT"}}}"#;
        let mut log: Vec<Audit> = Vec::new();
        let (s, body, changed) = route(&req("POST", "/mcp", &GOOD, call), &cfg("secret", false), 4000, &n, None, None, None, None, std::path::Path::new("."), &mut |a| log.push(a.clone()));
        assert_eq!(s, 200);
        assert!(body.contains("\"isError\":true") && !changed);
        let (_, _, changed) = route(&req("POST", "/mcp", &GOOD, call), &cfg("secret", true), 4000, &n, None, None, None, None, std::path::Path::new("."), &mut |a| log.push(a.clone()));
        assert!(changed);
        assert_eq!(log.len(), 2);
        assert!(!log[0].ok && log[1].ok && log.iter().all(|a| a.write));
        assert!(log.iter().all(|a| !a.detail.contains("TOP SECRET")), "the log never holds note text");
        assert_eq!(log[1].detail, "created id=Secret plans.md", "it holds the id, which is the file path and so includes the title");
        assert_eq!(n.lock().unwrap().vault_info().notes, 1);
    }

    #[test]
    fn read_only_access_reads_and_masks_but_never_changes_anything() {
        let (notes, dir) = setup("scoped");
        let notes = Arc::new(notes);
        let po = Arc::new(PoState::default());
        let a = start_read_only(notes.clone(), po, dir.clone(), None, None).unwrap();
        assert!(a.url.starts_with("http://127.0.0.1:") && !a.url.ends_with(":0/mcp") && a.token.starts_with("nfmcp_"));
        let port: u16 = a.url.trim_start_matches("http://127.0.0.1:").trim_end_matches("/mcp").parse().unwrap();
        let post = |tok: &str, body: &str| -> String {
            use std::io::{Read, Write};
            let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {tok}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        let call = |name: &str, args: &str| format!(r#"{{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{{"name":"{name}","arguments":{args}}}}}"#);
        assert!(post("wrong", &call("get_overview", "{}")).contains("401"));
        assert!(post(&a.token, &call("get_overview", "{}")).contains("200 OK"));
        let w = post(&a.token, &call("create_note", r#"{"title":"nope","body":"x"}"#));
        assert!(w.contains("read-only") || w.contains("not allowed") || w.contains("isError"), "a change is refused: {w}");
        let url = a.url.clone();
        drop(a);
        std::thread::sleep(Duration::from_millis(100));
        assert!(std::net::TcpStream::connect(("127.0.0.1", url.trim_start_matches("http://127.0.0.1:").trim_end_matches("/mcp").parse::<u16>().unwrap())).is_err(), "it ends with the answer");
        let _ = fs::remove_dir_all(&dir);
    }

    /// Manual check with the real Claude Code (uses your Claude account, sends only made-up text): `cargo test -p noteforge-app real_claude_code -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_claude_code_uses_the_read_only_tools() {
        let (notes, dir) = setup("real");
        {
            let mut n = notes.lock().unwrap();
            n.create_note_in("", "Zebra project", "The Zebra launch is on 3 March 2027. Contact: anna@example.com", &[]).unwrap();
        }
        let a = start_read_only(Arc::new(notes), Arc::new(PoState::default()), dir.clone(), None, None).unwrap();
        let g = crate::claude::Grant { url: a.url.clone(), token: a.token.clone(), jira: false };
        let path = crate::claude::find_claude().expect("claude");
        let sys = format!("You answer questions about the user's notes.{}", crate::claude::LOOKUP_RULES);
        let out = crate::claude::complete(&crate::claude::Active { key: String::new(), model: "claude-haiku-5-5".into(), cli: Some(path), lookup: true }, &sys, "When is the Zebra launch, and who is the contact?", 500, Some(&g)).unwrap();
        println!("ANSWER: {out}");
        let log = fs::read_to_string(audit_path(&dir)).unwrap_or_default();
        println!("AUDIT: {log}");
        assert!(out.contains("3 March") || out.contains("March 3"), "{out}");
        assert!(!out.contains("anna@example.com"), "personal details stay masked");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn tokens_are_random_prefixed_and_only_their_hash_is_stored() {
        let (a, b) = (new_token().unwrap(), new_token().unwrap());
        assert_ne!(a, b);
        assert!(a.starts_with("nfmcp_") && a.len() == 6 + 64);
        let h = hash_token(&a);
        assert_eq!(h.len(), 64);
        assert!(!h.contains(&a));
        let (_, dir) = setup("cfg");
        let c = Config { enabled: true, allow_write: false, port: 5000, token_hash: h.clone(), folders: Vec::new(), share_customers: false, mask: false };
        c.save(&dir).unwrap();
        let on_disk = fs::read_to_string(dir.join("mcp.json")).unwrap();
        assert!(on_disk.contains(&h) && !on_disk.contains(&a), "the token itself is never written");
        assert_eq!(Config::load(&dir), c);
        assert_eq!(Config::load(&dir.join("missing")), Config::default());
        assert!(!Config::default().enabled && !Config::default().allow_write, "off and read-only by default");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(dir.join("mcp.json")).unwrap().permissions().mode() & 0o077, 0);
        }
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab"));
    }

    #[test]
    fn the_audit_log_appends_and_rotates() {
        let (_, dir) = setup("audit");
        let a = Audit { tool: "read_note".into(), write: false, ok: true, detail: "id=x.md".into() };
        write_audit(&dir, &a);
        write_audit(&dir, &Audit { write: true, ..a.clone() });
        let text = fs::read_to_string(audit_path(&dir)).unwrap();
        assert_eq!(text.lines().count(), 2);
        let first: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
        assert_eq!((first["tool"].as_str(), first["write"].as_bool()), (Some("read_note"), Some(false)));
        fs::write(audit_path(&dir), vec![b'x'; (AUDIT_ROTATE_BYTES + 1) as usize]).unwrap();
        write_audit(&dir, &a);
        assert!(dir.join("mcp-audit.log.1").exists());
        assert_eq!(fs::read_to_string(audit_path(&dir)).unwrap().lines().count(), 1);
    }

    #[test]
    fn it_really_listens_on_loopback_and_stops() {
        use std::io::{Read, Write};
        let (n, dir) = setup("live");
        let n = Arc::new(n);
        let port = 47890;
        let c = Arc::new(Mutex::new(Config { port, ..cfg("secret", false) }));
        let running = start(c, n.clone(), Arc::new(PoState::default()), dir, Arc::new(|| {}), None, None, None, None).unwrap();
        let body = PING;
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(s, "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer secret\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 200 OK"), "{out}");
        assert!(out.contains("\"result\":{}"));
        // a second listener on the same port is refused while the first runs
        assert!(TcpListener::bind(("127.0.0.1", port)).is_err());
        running.stop();
        assert!(TcpListener::bind(("127.0.0.1", port)).is_ok(), "the port is free again after stopping");
    }

    #[test]
    fn the_audit_log_is_read_newest_first_and_bad_lines_are_skipped() {
        let dir = std::env::temp_dir().join(format!("nf-audit-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for tool in ["a", "b", "c"] {
            write_audit(&dir, &Audit { tool: tool.into(), write: false, ok: true, detail: "d".into() });
        }
        fs::OpenOptions::new().append(true).open(audit_path(&dir)).unwrap().write_all(b"not json\n").unwrap();
        let rows = read_audit(&dir, 2);
        assert_eq!(rows.iter().map(|r| r.tool.as_str()).collect::<Vec<_>>(), vec!["c", "b"]);
        assert!(read_audit(&dir.join("missing"), 5).is_empty());
    }

}
