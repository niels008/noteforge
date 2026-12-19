//! An optional second engine for the Ask screen: Claude, by Anthropic, instead of the model on this computer.
//!
//! It is OFF by default. Turning it on is a decision to send data outside this computer, so:
//! - Only the question, the last few chat turns and the passages found for it are sent, never whole notes or the vault.
//! - E-mail addresses, IBANs, phone numbers and 9-digit numbers (BSN-like) are replaced by placeholders first
//!   (`mask_personal`). Names cannot be recognised reliably: do not turn this on for notes that must not leave.
//! - The API key lives only in the system's secure store (Keychain, Credential Manager, Secret Service), like the Jira
//!   token. It is never written to a file, never returned to the window and never part of an error message.
//! - Traffic is https only, to api.anthropic.com, without redirects.
//! There are two ways to connect, chosen in Settings:
//! - **Claude account (via Claude Code)**: Noteforge starts the `claude` program that is already installed and signed in on this
//!   computer (`claude -p`) in an empty temporary folder with no tools, no MCP servers, no skills and no saved session, and reads its
//!   answer. Noteforge never sees a password, token or key; the sign-in belongs to Claude Code. Usage counts against that account.
//! - **API key**: your own Anthropic key, kept in the system keychain (see above).
//! Nothing else uses this: the briefing, recap, Product search and meeting summaries stay on the local model.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::secrets::{KeyStore, OsKeyStore};

const URL: &str = "https://api.anthropic.com/v1/messages";
pub const MODELS: [&str; 3] = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];

#[derive(Serialize, Deserialize, Clone)]
struct Prefs {
    enabled: bool,
    model: String,
    /// "cli" (the signed-in Claude Code on this computer) or "api" (your own key).
    #[serde(default = "default_engine")]
    engine: String,
    /// Claude Code may look things up in Noteforge itself while answering (read-only, see `Grant`).
    #[serde(default = "yes")]
    lookup: bool,
    /// Notebooks (and everything below them) whose notes and tasks are never sent to Claude.
    #[serde(default)]
    private_books: Vec<String>,
    /// Your Jira issues (key, title, status, priority, due date; masked) may be part of what Claude is sent. Off by default.
    #[serde(default)]
    share_jira: bool,
}

fn yes() -> bool {
    true
}

fn default_engine() -> String {
    "api".into()
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { enabled: false, model: MODELS[0].into(), engine: "cli".into(), lookup: true, private_books: Vec::new(), share_jira: false }
    }
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct ClaudeStatus {
    /// Ask answers with Claude (needs a key).
    pub enabled: bool,
    pub key_set: bool,
    pub model: String,
    pub models: Vec<String>,
    /// "cli" (Claude account via Claude Code) or "api" (own key).
    pub engine: String,
    /// Where Claude Code was found on this computer, if it was.
    pub cli_path: Option<String>,
    /// Claude Code may look things up in your notes while answering (read-only, personal details masked).
    pub lookup: bool,
    /// Notebooks kept away from Claude: their notes and tasks are not sent, and Claude may not look things up while any are set.
    pub private_books: Vec<String>,
    /// Your Jira issues may be sent to Claude with a question (they are always available to the model on this computer).
    pub share_jira: bool,
}

pub struct ClaudeState {
    dir: PathBuf,
    store: Box<dyn KeyStore>,
    inner: Mutex<Inner>,
}

struct Inner {
    prefs: Prefs,
    key: Option<String>,
    /// The secure store has been read (it is read on first use, not at start-up).
    loaded: bool,
}

pub type ClaudeShared<'a> = State<'a, Arc<ClaudeState>>;

/// What the Ask screen needs to call Claude.
pub struct Active {
    /// The API key; empty when Claude Code answers.
    pub key: String,
    pub model: String,
    /// Set when Claude Code answers (the program to start).
    pub cli: Option<PathBuf>,
    /// Claude Code is given read-only access to Noteforge for the answer.
    pub lookup: bool,
}

impl ClaudeState {
    pub fn open(dir: &Path) -> ClaudeState {
        ClaudeState::with_store(dir, Box::new(OsKeyStore::with_account("anthropic-api")))
    }

    pub fn with_store(dir: &Path, store: Box<dyn KeyStore>) -> ClaudeState {
        let prefs: Prefs = std::fs::read(dir.join("claude.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let prefs = Prefs { model: if MODELS.contains(&prefs.model.as_str()) { prefs.model } else { MODELS[0].into() }, ..prefs };
        ClaudeState { dir: dir.to_path_buf(), store, inner: Mutex::new(Inner { prefs, key: None, loaded: false }) }
    }

    fn load(&self, i: &mut Inner) {
        if !i.loaded {
            i.loaded = true;
            i.key = self.store.get().ok().flatten().filter(|k| !k.is_empty());
        }
    }

    pub fn status(&self) -> ClaudeStatus {
        let mut i = self.inner.lock().unwrap();
        let cli = find_claude();
        let key_set = if i.loaded { i.key.is_some() } else { self.store.get().ok().flatten().is_some_and(|k| !k.is_empty()) };
        // the keychain is only read when the key matters: showing the setting does not touch it unless the key is in use
        if i.prefs.enabled && i.prefs.engine == "api" {
            self.load(&mut i);
        }
        let ready = if i.prefs.engine == "cli" { cli.is_some() } else { key_set };
        ClaudeStatus {
            enabled: i.prefs.enabled && ready, key_set, model: i.prefs.model.clone(), models: MODELS.iter().map(|m| m.to_string()).collect(),
            engine: i.prefs.engine.clone(), cli_path: cli.map(|p| p.to_string_lossy().to_string()), lookup: i.prefs.lookup, private_books: i.prefs.private_books.clone(), share_jira: i.prefs.share_jira,
        }
    }

    /// The key or program and model when Ask should use Claude, otherwise None.
    pub fn active(&self) -> Option<Active> {
        let mut i = self.inner.lock().unwrap();
        if !i.prefs.enabled {
            return None;
        }
        if i.prefs.engine == "cli" {
            return Some(Active { key: String::new(), model: i.prefs.model.clone(), cli: Some(find_claude()?), lookup: i.prefs.lookup });
        }
        self.load(&mut i);
        Some(Active { key: i.key.clone()?, model: i.prefs.model.clone(), cli: None, lookup: false })
    }

    fn save_prefs(&self, p: &Prefs) -> Result<(), String> {
        let text = serde_json::to_string(p).map_err(|e| e.to_string())?;
        std::fs::write(self.dir.join("claude.json"), text).map_err(|_| "could not save the setting".to_string())
    }

    pub fn set(&self, enabled: bool, model: &str, engine: &str) -> Result<(), String> {
        if !MODELS.contains(&model) {
            return Err("unknown model".into());
        }
        if !["cli", "api"].contains(&engine) {
            return Err("unknown way to connect".into());
        }
        let mut i = self.inner.lock().unwrap();
        if enabled && engine == "api" {
            self.load(&mut i);
            if i.key.is_none() {
                return Err("save an API key first".into());
            }
        }
        if enabled && engine == "cli" && find_claude().is_none() {
            return Err("Claude Code was not found on this computer: install it and sign in once by running `claude` in a terminal".into());
        }
        let p = Prefs { enabled, model: model.into(), engine: engine.into(), lookup: i.prefs.lookup, private_books: i.prefs.private_books.clone(), share_jira: i.prefs.share_jira };
        self.save_prefs(&p)?;
        i.prefs = p;
        Ok(())
    }

    pub fn set_lookup(&self, on: bool) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        let p = Prefs { lookup: on, ..i.prefs.clone() };
        self.save_prefs(&p)?;
        i.prefs = p;
        Ok(())
    }

    pub fn share_jira(&self) -> bool {
        self.inner.lock().unwrap().prefs.share_jira
    }

    pub fn set_share_jira(&self, on: bool) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        let p = Prefs { share_jira: on, ..i.prefs.clone() };
        self.save_prefs(&p)?;
        i.prefs = p;
        Ok(())
    }

    pub fn private_books(&self) -> Vec<String> {
        self.inner.lock().unwrap().prefs.private_books.clone()
    }

    pub fn set_private_books(&self, books: Vec<String>) -> Result<(), String> {
        let mut i = self.inner.lock().unwrap();
        let mut books = books;
        books.sort();
        books.dedup();
        let p = Prefs { private_books: books, ..i.prefs.clone() };
        self.save_prefs(&p)?;
        i.prefs = p;
        Ok(())
    }

    /// Asks Claude Code for one word, to show that it is installed and signed in.
    pub fn test_cli(&self) -> Result<(), String> {
        let path = find_claude().ok_or("Claude Code was not found on this computer")?;
        let model = self.inner.lock().unwrap().prefs.model.clone();
        complete(&Active { key: String::new(), model, cli: Some(path), lookup: false }, "Reply with the single word: ok", "ping", 8, None).map(|_| ())
    }

    /// Checks the key with a tiny request, then keeps it in the secure store. A wrong key is never saved.
    pub fn save_key(&self, key: &str) -> Result<(), String> {
        let key = key.trim();
        if !valid_key_shape(key) {
            return Err("that does not look like an Anthropic API key (it starts with sk-ant-)".into());
        }
        let model = self.inner.lock().unwrap().prefs.model.clone();
        complete(&Active { key: key.into(), model, cli: None, lookup: false }, "Reply with the single word: ok", "ping", 8, None)?;
        self.store.set(key)?;
        let mut i = self.inner.lock().unwrap();
        i.key = Some(key.to_string());
        i.loaded = true;
        Ok(())
    }

    /// Forgets the key and turns Claude off.
    pub fn remove_key(&self) -> Result<(), String> {
        self.store.set("")?;
        let mut i = self.inner.lock().unwrap();
        i.key = None;
        i.loaded = true;
        i.prefs.enabled = false;
        let p = i.prefs.clone();
        self.save_prefs(&p)
    }
}

fn valid_key_shape(k: &str) -> bool {
    k.starts_with("sk-ant-") && (20..=300).contains(&k.len()) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().https_only(true).max_redirects(0).http_status_as_error(false).timeout_global(Some(Duration::from_secs(90))).build().into()
}

/// A short message for a failed answer. It never includes the request, so it cannot leak the key or the notes.
pub fn http_error(status: u16, body: &str) -> String {
    match status {
        401 | 403 => "Anthropic did not accept the API key".into(),
        402 => "the Anthropic account has no credit left".into(),
        404 => "that model is not available for this key; choose another in Settings".into(),
        413 => "the question and notes were too long to send".into(),
        429 => "Anthropic asks to slow down; try again in a moment".into(),
        500..=599 => "Anthropic is busy or down right now; try again later".into(),
        400 => {
            let v: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
            let m = v.pointer("/error/message").and_then(|m| m.as_str()).unwrap_or("the request was rejected");
            format!("Anthropic: {}", m.chars().take(160).collect::<String>())
        }
        s => format!("Anthropic answered with HTTP {s}"),
    }
}

/// Sends one question to Claude and returns the text of the answer. Blocking: call it off the UI thread.
/// Read-only access to Noteforge for one answer: a private address on this computer and a one-time token (see `mcp_server::start_read_only`).
pub struct Grant {
    pub url: String,
    pub token: String,
    /// Whether the user's Jira issues may be read too (only when they allowed it).
    pub jira: bool,
}

/// The only Noteforge tools Claude Code may call: the ones that read. (The server also refuses every change for this access.)
pub const READ_TOOLS: [&str; 10] = ["get_overview", "search_notes", "read_note", "list_tags_and_folders", "list_tasks", "list_events", "note_action_items", "tasks_for_note", "get_briefing", "list_product_ideas"];

/// The extra read tool for the user's Jira issues, given only when they allowed Claude to see them.
pub const JIRA_TOOL: &str = "list_jira_issues";

/// Added to the rules when the Jira tool is given.
pub const JIRA_RULES: &str = " list_jira_issues returns the user's Jira issues (key, title, status, priority, due date): use it for questions about their Jira work, and name the issue key.";

/// Tells Claude Code that the tools exist and how to treat what they return.
pub const LOOKUP_RULES: &str = " You also have read-only tools (mcp__noteforge__*) to look things up in the user's notes, tasks and events: use them when the excerpts do not answer the question, for example search_notes and then read_note. The excerpts keep their numbers [1], [2]; for a note you found yourself, name its title in plain words instead of inventing a number. Never try to change anything.";

pub fn complete(a: &Active, system: &str, user: &str, max_tokens: u32, grant: Option<&Grant>) -> Result<String, String> {
    if let Some(cli) = &a.cli {
        return complete_cli(cli, &a.model, system, user, Duration::from_secs(if grant.is_some() { 240 } else { 180 }), grant);
    }
    let body = serde_json::json!({
        "model": a.model, "max_tokens": max_tokens, "system": system,
        "messages": [{ "role": "user", "content": user }],
    });
    let mut r = agent()
        .post(URL)
        .header("x-api-key", &a.key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .send(body.to_string())
        .map_err(|e| format!("could not reach Anthropic: {}", e.to_string().chars().take(120).collect::<String>().replace(&a.key, "…")))?;
    let status = r.status().as_u16();
    let text = r.body_mut().read_to_string().unwrap_or_default();
    if status != 200 {
        return Err(http_error(status, &text));
    }
    let v: serde_json::Value = serde_json::from_str(&text).map_err(|_| "Anthropic sent something unexpected".to_string())?;
    let out: String = v.get("content").and_then(|c| c.as_array()).map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(|t| t.as_str())).collect::<Vec<_>>().join("")).unwrap_or_default();
    Ok(out)
}


// ---- Claude Code as the engine ---------------------------------------------------------------------------------------------------

/// Where the `claude` program is: the usual install places, then the folders in PATH (an app started from the Dock has a short PATH).
pub fn find_claude() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let mut dirs: Vec<PathBuf> = vec![home.join(".local/bin"), home.join(".claude/local"), home.join(".npm-global/bin"), home.join(".bun/bin"), PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")];
    if let Some(p) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&p));
    }
    find_in(&dirs)
}

fn find_in(dirs: &[PathBuf]) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

/// A readable message for a failed run. It never includes the question or the notes.
fn cli_error(detail: &str) -> String {
    let d = detail.to_lowercase();
    if d.contains("not logged in") || d.contains("/login") || d.contains("log in") || d.contains("authentication") || d.contains("401") {
        "Claude Code is not signed in: open a terminal, run `claude`, and sign in with /login".into()
    } else if d.contains("usage limit") || d.contains("rate limit") || d.contains("limit reached") || d.contains("429") {
        "your Claude usage limit is reached for now; try again later".into()
    } else if d.contains("model") && (d.contains("not found") || d.contains("not available") || d.contains("invalid")) {
        "that model is not available for your Claude account; choose another in Settings".into()
    } else {
        "Claude Code could not answer; run `claude` in a terminal to see why".into()
    }
}

/// Reads what `claude -p --output-format json` printed: the answer, or the reason it failed.
fn parse_cli_output(stdout: &str) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).map_err(|_| "Claude Code sent something unexpected".to_string())?;
    let result = v.get("result").and_then(|r| r.as_str()).unwrap_or("");
    if v.get("is_error").and_then(|e| e.as_bool()).unwrap_or(false) {
        return Err(cli_error(result));
    }
    Ok(result.to_string())
}

/// Runs Claude Code once: in an empty temporary folder, with no tools, MCP servers, skills, settings or saved session, so it can only
/// answer the text it is given. The text goes in on standard input (not on the command line, where other programs could read it).
fn complete_cli(path: &Path, model: &str, system: &str, user: &str, limit: Duration, grant: Option<&Grant>) -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("noteforge-claude-{}-{}", std::process::id(), Instant::now().elapsed().as_nanos() ^ rand_tag()));
    std::fs::create_dir_all(&dir).map_err(|_| "could not prepare a temporary folder".to_string())?;
    let result = (|| {
        let mut cmd = Command::new(path);
        cmd.current_dir(&dir)
            .args(["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands", "--model", model, "--system-prompt", system]);
        if let Some(g) = grant {
            // The address and token go in a private file in the temporary folder (not on the command line), and only the read tools are allowed.
            let file = dir.join("noteforge-mcp.json");
            let cfg = serde_json::json!({ "mcpServers": { "noteforge": { "type": "http", "url": g.url, "headers": { "Authorization": format!("Bearer {}", g.token) } } } });
            std::fs::write(&file, cfg.to_string()).map_err(|_| "could not prepare a temporary file".to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600));
            }
            let allowed = READ_TOOLS.iter().chain(g.jira.then_some(&JIRA_TOOL)).map(|t| format!("mcp__noteforge__{t}")).collect::<Vec<_>>().join(",");
            cmd.arg("--mcp-config").arg(&file).args(["--allowedTools", &allowed]);
        }
        let mut child = cmd
            .env_remove("CLAUDECODE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "could not start Claude Code".to_string())?;
        let mut stdin = child.stdin.take().ok_or("could not talk to Claude Code")?;
        let input = user.to_string();
        let writer = std::thread::spawn(move || { let _ = stdin.write_all(input.as_bytes()); }); // dropped at the end: closes the input
        let (mut out, mut err) = (child.stdout.take().ok_or("no output")?, child.stderr.take().ok_or("no output")?);
        let rd_out = std::thread::spawn(move || { let mut s = String::new(); let _ = out.read_to_string(&mut s); s });
        let rd_err = std::thread::spawn(move || { let mut s = String::new(); let _ = err.read_to_string(&mut s); s });
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break s,
                Ok(None) if started.elapsed() > limit => { let _ = child.kill(); let _ = child.wait(); return Err("Claude Code took too long to answer".to_string()); }
                Ok(None) => std::thread::sleep(Duration::from_millis(40)),
                Err(_) => return Err("lost contact with Claude Code".to_string()),
            }
        };
        let _ = writer.join();
        let (stdout, stderr) = (rd_out.join().unwrap_or_default(), rd_err.join().unwrap_or_default());
        if !status.success() {
            return Err(cli_error(&format!("{stdout} {stderr}")));
        }
        parse_cli_output(&stdout)
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

fn rand_tag() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
}

/// Masks every text inside a JSON value (what a tool returns), keeping its shape.
pub fn mask_json(v: &mut serde_json::Value) {
    match v {
        // tool results carry JSON as text: mask the texts inside it, not the JSON punctuation around them
        serde_json::Value::String(s) => match serde_json::from_str::<serde_json::Value>(s) {
            Ok(mut inner) if inner.is_object() || inner.is_array() => { mask_json(&mut inner); *s = inner.to_string(); }
            _ => *s = mask_personal(s),
        },
        serde_json::Value::Array(a) => a.iter_mut().for_each(mask_json),
        serde_json::Value::Object(o) => o.values_mut().for_each(mask_json),
        _ => {}
    }
}

// ---- taking personal details out before anything is sent ------------------------------------------------------

fn is_email(t: &str) -> bool {
    let Some((local, domain)) = t.split_once('@') else { return false };
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "._%+-".contains(c));
    ok(local) && ok(domain) && domain.contains('.') && !domain.ends_with('.') && domain.rsplit('.').next().is_some_and(|tld| tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic()))
}

fn iban_start(t: &str) -> bool {
    let b = t.as_bytes();
    b.len() >= 4 && b[0].is_ascii_uppercase() && b[1].is_ascii_uppercase() && b[2].is_ascii_digit() && b[3].is_ascii_digit() && t.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Replaces e-mail addresses, IBANs, phone numbers and 9-digit numbers by `[email]`, `[iban]`, `[phone]`, `[number]`.
pub fn mask_personal(text: &str) -> String {
    // words (with the punctuation around them kept), so e-mail addresses and IBANs are found one word at a time
    let mut words: Vec<(String, String, String)> = Vec::new(); // (before, core, after) plus the separator in `after`
    let mut rest = text;
    let mut seps: Vec<String> = Vec::new();
    while !rest.is_empty() {
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let (w, tail) = rest.split_at(end);
        let sep_end = tail.find(|c: char| !c.is_whitespace()).unwrap_or(tail.len());
        let (sep, next) = tail.split_at(sep_end);
        let trim = |c: char| "()[]<>,;:\"'“”".contains(c);
        let core_start = w.len() - w.trim_start_matches(trim).len();
        let core_end = w.trim_end_matches(|c: char| trim(c) || c == '.').len().max(core_start);
        words.push((w[..core_start].to_string(), w[core_start..core_end].to_string(), w[core_end..].to_string()));
        seps.push(sep.to_string());
        rest = next;
    }
    let mut out = String::new();
    let mut i = 0;
    while i < words.len() {
        let (pre, core, post) = (&words[i].0, words[i].1.clone(), &words[i].2);
        let mut consumed = 1;
        let mut shown = core.clone();
        if is_email(&core) {
            shown = "[email]".into();
        } else if iban_start(&core) && core.len() >= 4 {
            if core.len() >= 15 {
                shown = "[iban]".into();
            } else if core.len() == 4 || core.len() == 8 {
                // a spaced IBAN: NL91 ABNA 0417 1643 00
                let mut j = i + 1;
                let mut groups = 0;
                while j < words.len() && j < i + 8 {
                    let g = &words[j].1;
                    let ok = !g.is_empty() && g.len() <= 4 && g.chars().all(|c| c.is_ascii_alphanumeric()) && words[j].0.is_empty() && words[j - 1].2.is_empty();
                    if !ok { break; }
                    groups += 1;
                    j += 1;
                    if g.len() < 4 { break; }
                }
                if groups >= 3 {
                    shown = "[iban]".into();
                    consumed = 1 + groups;
                }
            }
        }
        let last = i + consumed - 1;
        out.push_str(pre);
        out.push_str(&shown);
        out.push_str(&words[last].2);
        let _ = post;
        out.push_str(&seps[last]);
        i += consumed;
    }
    mask_numbers(&out)
}

/// Phone numbers and 9-digit numbers: runs of digits that may hold spaces and hyphens.
fn mask_numbers(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let starts = (c.is_ascii_digit() || c == '+') && (i == 0 || !(chars[i - 1].is_alphanumeric() || chars[i - 1] == '.' || chars[i - 1] == ','));
        if !starts {
            out.push(c);
            i += 1;
            continue;
        }
        let mut j = i;
        while j < chars.len() && (chars[j].is_ascii_digit() || chars[j] == '+' || ((chars[j] == ' ' || chars[j] == '-') && j + 1 < chars.len() && chars[j + 1].is_ascii_digit())) {
            j += 1;
        }
        let run: String = chars[i..j].iter().collect();
        let digits: String = run.chars().filter(char::is_ascii_digit).collect();
        let next = chars.get(j).copied();
        let glued = next.is_some_and(|n| n.is_alphanumeric() || n == '.' && chars.get(j + 1).is_some_and(|d| d.is_ascii_digit()));
        let separated = run.contains([' ', '-']);
        let phone_like = run.starts_with('+') || run.starts_with("00") || (run.starts_with('0') && digits.len() >= 9);
        let replacement = if glued || run.is_empty() {
            None
        } else if phone_like && (9..=15).contains(&digits.len()) {
            Some("[phone]")
        } else if !separated && digits.len() == 9 {
            Some("[number]")
        } else {
            None
        };
        match replacement {
            Some(r) => out.push_str(r),
            None => out.push_str(&run),
        }
        i = j.max(i + 1);
    }
    out
}

// ---- commands --------------------------------------------------------------------------------------------------

#[tauri::command]
pub fn claude_status(c: ClaudeShared) -> ClaudeStatus {
    c.status()
}

/// Checks the key with Anthropic and saves it in the system's secure store.
#[tauri::command]
pub async fn claude_save_key(c: ClaudeShared<'_>, key: String) -> Result<ClaudeStatus, String> {
    let cc = c.inner().clone();
    let cc2 = cc.clone();
    tauri::async_runtime::spawn_blocking(move || cc2.save_key(&key)).await.map_err(|e| e.to_string())??;
    Ok(cc.status())
}

/// Lets Claude Code look things up in Noteforge itself while answering (read-only), or not.
#[tauri::command]
pub fn claude_set_lookup(c: ClaudeShared, enabled: bool) -> Result<ClaudeStatus, String> {
    c.set_lookup(enabled)?;
    Ok(c.status())
}

/// Lets your Jira issues be part of what Claude is sent with a question, or not.
#[tauri::command]
pub fn claude_set_share_jira(c: ClaudeShared, enabled: bool) -> Result<ClaudeStatus, String> {
    c.set_share_jira(enabled)?;
    Ok(c.status())
}

/// Chooses the notebooks that are never sent to Claude.
#[tauri::command]
pub fn claude_set_private_books(c: ClaudeShared, books: Vec<String>) -> Result<ClaudeStatus, String> {
    c.set_private_books(books)?;
    Ok(c.status())
}

#[tauri::command]
pub fn claude_remove_key(c: ClaudeShared) -> Result<ClaudeStatus, String> {
    c.remove_key()?;
    Ok(c.status())
}

#[tauri::command]
pub fn claude_set(c: ClaudeShared, enabled: bool, model: String, engine: String) -> Result<ClaudeStatus, String> {
    c.set(enabled, &model, &engine)?;
    Ok(c.status())
}

/// Checks that Claude Code is installed and signed in by asking it for one word.
#[tauri::command]
pub async fn claude_test(c: ClaudeShared<'_>) -> Result<ClaudeStatus, String> {
    let cc = c.inner().clone();
    let cc2 = cc.clone();
    tauri::async_runtime::spawn_blocking(move || cc2.test_cli()).await.map_err(|e| e.to_string())??;
    Ok(cc.status())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Mem(Mutex<Option<String>>);
    impl KeyStore for Mem {
        fn get(&self) -> Result<Option<String>, String> { Ok(self.0.lock().unwrap().clone()) }
        fn set(&self, v: &str) -> Result<(), String> { *self.0.lock().unwrap() = Some(v.to_string()); Ok(()) }
    }
    fn state(name: &str, key: Option<&str>) -> ClaudeState {
        let dir = std::env::temp_dir().join(format!("nf-claude-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        ClaudeState::with_store(&dir, Box::new(Mem(Mutex::new(key.map(str::to_string)))))
    }

    #[test]
    fn personal_details_are_masked_and_ordinary_text_is_not() {
        let m = mask_personal("Mail anna.de-vries@example.nl, call +31 6 1234 5678 or 06-12345678. IBAN NL91 ABNA 0417 1643 00 (also NL91ABNA0417164300). BSN 123456782. Meet on 2026-12-18 at 10:00, budget 4000 euro, 12 March.");
        assert!(m.contains("[email]") && !m.contains("example.nl"), "{m}");
        assert_eq!(m.matches("[phone]").count(), 2, "{m}");
        assert_eq!(m.matches("[iban]").count(), 2, "{m}");
        assert!(m.contains("[number]") && !m.contains("123456782"), "{m}");
        assert!(m.contains("2026-12-18 at 10:00, budget 4000 euro, 12 March."), "{m}");
        assert_eq!(mask_personal("Line one\nLine two  spaced"), "Line one\nLine two  spaced");
        assert_eq!(mask_personal("version 1.2.3 and 1234567890123 stay"), "version 1.2.3 and 1234567890123 stay");
    }

    #[test]
    fn it_is_off_until_a_key_is_saved_and_the_key_never_shows() {
        let c = state("off", None);
        let s = c.status();
        assert!(!s.enabled && !s.key_set && c.active().is_none());
        assert!(c.set(true, MODELS[0], "api").is_err(), "needs a key first");
        assert!(c.save_key("not-a-key").is_err());
        assert!(c.set(false, "gpt-4", "api").is_err(), "unknown model");
        let c = state("on", Some("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"));
        assert!(c.status().key_set && !c.status().enabled && c.active().is_none(), "a stored key alone does not turn it on");
        c.set(true, "claude-haiku-5-5", "api").unwrap();
        let a = c.active().unwrap();
        assert_eq!((a.model.as_str(), a.key.starts_with("sk-ant-")), ("claude-haiku-5-5", true));
        assert!(!serde_json::to_string(&c.status()).unwrap().contains("sk-ant"), "the status never holds the key");
        c.remove_key().unwrap();
        assert!(c.active().is_none() && !c.status().key_set);
    }

    #[test]
    fn errors_never_contain_the_request_or_key() {
        for s in [400, 401, 402, 404, 413, 429, 500, 529, 418] {
            let e = http_error(s, "{\"error\":{\"message\":\"bad\"}}");
            assert!(!e.contains("sk-ant") && !e.is_empty());
        }
        assert_eq!(http_error(400, "{\"error\":{\"message\":\"max_tokens too big\"}}"), "Anthropic: max_tokens too big");
        assert!(valid_key_shape("sk-ant-api03-abcdefghijklmnopqrstuvwxyz") && !valid_key_shape("sk-ant-api03-ab cd") && !valid_key_shape("sk-proj-abcdefghijklmnopqrstuvwxyz"));
    }

    #[test]
    fn claude_code_output_is_read_and_failures_are_explained_without_the_question() {
        assert_eq!(parse_cli_output("{\"result\":\"Hello\",\"is_error\":false}").unwrap(), "Hello");
        assert!(parse_cli_output("{\"result\":\"Not logged in · Please run /login\",\"is_error\":true}").unwrap_err().contains("not signed in"));
        assert!(parse_cli_output("not json").is_err());
        assert!(cli_error("Claude usage limit reached").contains("usage limit"));
        assert!(cli_error("something odd with my secret notes").find("secret").is_none());
    }

    #[cfg(unix)]
    fn fake_claude(dir: &Path, script: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join("claude");
        std::fs::write(&p, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    #[cfg(unix)]
    #[test]
    fn claude_code_is_started_locked_down_with_the_text_on_stdin() {
        let dir = std::env::temp_dir().join(format!("nf-fakeclaude-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // writes what it was given (arguments, folder, input) next to itself and answers with the input's length
        let p = fake_claude(&dir, &format!("echo \"$@\" > {d}/args; pwd > {d}/cwd; cat > {d}/stdin; printf '{{\"result\":\"got %s\",\"is_error\":false}}' \"$(wc -c < {d}/stdin | tr -d ' ')\"", d = dir.display()));
        assert_eq!(find_in(&[dir.clone()]), Some(p.clone()));
        let out = complete_cli(&p, "claude-haiku-5-5", "SYS PROMPT", "private question text", Duration::from_secs(20), None).unwrap();
        assert_eq!(out, "got 21");
        let args = std::fs::read_to_string(dir.join("args")).unwrap();
        for must in ["-p", "--output-format json", "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "--model claude-haiku-5-5", "--tools"] {
            assert!(args.contains(must), "{must} in {args}");
        }
        assert!(!args.contains("private question text"), "the question is not on the command line");
        assert_eq!(std::fs::read_to_string(dir.join("stdin")).unwrap(), "private question text");
        let cwd = std::fs::read_to_string(dir.join("cwd")).unwrap();
        assert!(cwd.contains("noteforge-claude-") && !cwd.contains("nf-fakeclaude"), "runs in its own empty folder: {cwd}");
        assert!(!Path::new(cwd.trim()).exists(), "and removes it afterwards");
    }

    #[cfg(unix)]
    #[test]
    fn read_only_access_is_given_through_a_private_file_and_only_read_tools_are_allowed() {
        let dir = std::env::temp_dir().join(format!("nf-fakeclaude-mcp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // copies the MCP config file it is pointed at, and what it may call, before the folder is removed
        let p = fake_claude(&dir, &format!("echo \"$@\" > {d}/args; f=$(echo \"$@\" | sed 's/.*--mcp-config \\([^ ]*\\).*/\\1/'); cp \"$f\" {d}/mcp.json; cat > /dev/null; printf '{{\"result\":\"ok\",\"is_error\":false}}'", d = dir.display()));
        let g = Grant { url: "http://127.0.0.1:4999/mcp".into(), token: "nfmcp_onetime".into(), jira: false };
        assert_eq!(complete_cli(&p, "claude-haiku-5-5", "s", "q", Duration::from_secs(20), Some(&g)).unwrap(), "ok");
        let args = std::fs::read_to_string(dir.join("args")).unwrap();
        assert!(!args.contains("nfmcp_onetime"), "the token is not on the command line: {args}");
        assert!(args.contains("--strict-mcp-config") && args.contains("--tools"), "{args}");
        let allowed = args.split("--allowedTools ").nth(1).unwrap().split_whitespace().next().unwrap().to_string();
        for t in allowed.split(',') {
            assert!(t.starts_with("mcp__noteforge__"), "{t}");
            let name = t.trim_start_matches("mcp__noteforge__");
            assert!(READ_TOOLS.contains(&name), "{name}");
        }
        assert!(READ_TOOLS.iter().all(|t| !t.starts_with("create_") && !t.starts_with("update_") && !t.starts_with("delete_") && !t.starts_with("trash_")));
        let cfg = std::fs::read_to_string(dir.join("mcp.json")).unwrap();
        assert!(cfg.contains("Bearer nfmcp_onetime") && cfg.contains("127.0.0.1:4999"));
    }

    #[test]
    fn the_jira_tool_is_read_only_and_only_given_when_allowed() {
        assert_eq!(crate::mcp::tool_flags(JIRA_TOOL), Some((false, false)));
        assert!(!READ_TOOLS.contains(&JIRA_TOOL), "never part of the always-allowed list");
        let mut n = crate::service::Notes::open_with_vault(std::env::temp_dir().join(format!("nf-jt-{}.db", std::process::id())), &std::env::temp_dir().join(format!("nf-jt-v-{}", std::process::id()))).unwrap();
        let o = crate::mcp::handle(&mut n, &crate::mcp::Policy { allow_write: false }, &serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": JIRA_TOOL, "arguments": {} } }));
        let r = o.response.unwrap().to_string();
        assert!(r.contains("not shared") && r.contains("isError"), "without the grant the tool refuses: {r}");
    }

    #[test]
    fn what_tools_return_is_masked_text_by_text() {
        let mut v = serde_json::json!({ "content": [{ "text": "mail anna@example.com about NL91ABNA0417164300" }], "n": 3 });
        mask_json(&mut v);
        let mut nested = serde_json::json!({ "content": [{ "type": "text", "text": "{\"notes\":[{\"preview\":\"call anna@example.com\"}]}" }] });
        mask_json(&mut nested);
        assert!(!nested.to_string().contains("anna@example.com") && nested.to_string().contains("[email]"), "{nested}");
        let s = v.to_string();
        assert!(!s.contains("anna@example.com") && !s.contains("NL91ABNA") && s.contains("[email]") && s.contains("[iban]") && s.contains("\"n\":3"), "{s}");
    }

    #[test]
    fn every_read_tool_exists_and_none_of_them_writes() {
        for name in READ_TOOLS.iter().chain([&JIRA_TOOL]) {
            let t = crate::mcp::tool_flags(name).unwrap_or_else(|| panic!("no such tool {name}"));
            assert!(!t.0 && !t.1, "{name} must not write or delete");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_failing_or_stuck_claude_code_gives_a_clear_error() {
        let dir = std::env::temp_dir().join(format!("nf-fakeclaude2-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let bad = fake_claude(&dir, "cat >/dev/null; echo 'Not logged in' >&2; exit 1");
        assert!(complete_cli(&bad, "claude-sonnet-5-5", "s", "q", Duration::from_secs(20), None).unwrap_err().contains("not signed in"));
        let slow = fake_claude(&dir, "sleep 30");
        assert!(complete_cli(&slow, "claude-sonnet-5-5", "s", "q", Duration::from_millis(300), None).unwrap_err().contains("too long"));
        assert!(complete_cli(&dir.join("missing"), "m", "s", "q", Duration::from_secs(1), None).is_err());
    }

    #[test]
    fn the_two_ways_to_connect_are_chosen_in_settings() {
        let c = state("engine", Some("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"));
        assert!(c.set(false, MODELS[0], "carrier-pigeon").is_err());
        c.set(true, MODELS[0], "api").unwrap();
        assert!(c.active().unwrap().cli.is_none());
        assert_eq!(c.status().engine, "api");
    }
}
