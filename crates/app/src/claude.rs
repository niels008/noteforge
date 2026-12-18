//! An optional second engine for the Ask screen: Claude, by Anthropic, instead of the model on this computer.
//!
//! It is OFF by default. Turning it on is a decision to send data outside this computer, so:
//! - Only the question, the last few chat turns and the passages found for it are sent, never whole notes or the vault.
//! - E-mail addresses, IBANs, phone numbers and 9-digit numbers (BSN-like) are replaced by placeholders first
//!   (`mask_personal`). Names cannot be recognised reliably: do not turn this on for notes that must not leave.
//! - The API key lives only in the system's secure store (Keychain, Credential Manager, Secret Service), like the Jira
//!   token. It is never written to a file, never returned to the window and never part of an error message.
//! - Traffic is https only, to api.anthropic.com, without redirects.
//! Nothing else uses this: the briefing, recap, Product search and meeting summaries stay on the local model.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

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
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { enabled: false, model: MODELS[0].into() }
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
    pub key: String,
    pub model: String,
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
        // the key is only looked up when it matters: showing the setting does not touch the keychain unless it is on
        if i.prefs.enabled {
            self.load(&mut i);
        }
        let key_set = if i.loaded { i.key.is_some() } else { self.store.get().ok().flatten().is_some_and(|k| !k.is_empty()) };
        ClaudeStatus { enabled: i.prefs.enabled && key_set, key_set, model: i.prefs.model.clone(), models: MODELS.iter().map(|m| m.to_string()).collect() }
    }

    /// The key and model when Ask should use Claude, otherwise None.
    pub fn active(&self) -> Option<Active> {
        let mut i = self.inner.lock().unwrap();
        if !i.prefs.enabled {
            return None;
        }
        self.load(&mut i);
        Some(Active { key: i.key.clone()?, model: i.prefs.model.clone() })
    }

    fn save_prefs(&self, p: &Prefs) -> Result<(), String> {
        let text = serde_json::to_string(p).map_err(|e| e.to_string())?;
        std::fs::write(self.dir.join("claude.json"), text).map_err(|_| "could not save the setting".to_string())
    }

    pub fn set(&self, enabled: bool, model: &str) -> Result<(), String> {
        if !MODELS.contains(&model) {
            return Err("unknown model".into());
        }
        let mut i = self.inner.lock().unwrap();
        if enabled {
            self.load(&mut i);
            if i.key.is_none() {
                return Err("save an API key first".into());
            }
        }
        let p = Prefs { enabled, model: model.into() };
        self.save_prefs(&p)?;
        i.prefs = p;
        Ok(())
    }

    /// Checks the key with a tiny request, then keeps it in the secure store. A wrong key is never saved.
    pub fn save_key(&self, key: &str) -> Result<(), String> {
        let key = key.trim();
        if !valid_key_shape(key) {
            return Err("that does not look like an Anthropic API key (it starts with sk-ant-)".into());
        }
        let model = self.inner.lock().unwrap().prefs.model.clone();
        complete(&Active { key: key.into(), model }, "Reply with the single word: ok", "ping", 8)?;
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
pub fn complete(a: &Active, system: &str, user: &str, max_tokens: u32) -> Result<String, String> {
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

#[tauri::command]
pub fn claude_remove_key(c: ClaudeShared) -> Result<ClaudeStatus, String> {
    c.remove_key()?;
    Ok(c.status())
}

#[tauri::command]
pub fn claude_set(c: ClaudeShared, enabled: bool, model: String) -> Result<ClaudeStatus, String> {
    c.set(enabled, &model)?;
    Ok(c.status())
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
        assert!(c.set(true, MODELS[0]).is_err(), "needs a key first");
        assert!(c.save_key("not-a-key").is_err());
        assert!(c.set(false, "gpt-4").is_err(), "unknown model");
        let c = state("on", Some("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"));
        assert!(c.status().key_set && !c.status().enabled && c.active().is_none(), "a stored key alone does not turn it on");
        c.set(true, "claude-haiku-5-5").unwrap();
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
}
