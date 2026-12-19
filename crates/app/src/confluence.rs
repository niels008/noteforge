//! Confluence (Cloud) as a read-only source for Ask.
//!
//! It uses the Atlassian sign-in already saved for Jira (same site, same API token in the system keychain).
//! You choose which spaces Noteforge may read; with none chosen it does nothing. Pages are never copied or
//! stored: when you ask a question, one search is made in the chosen spaces and only the page titles and a
//! short excerpt of the best matches are used for that answer. Noteforge never writes to Confluence.
//! Claude only sees these pages when you allowed it (off by default).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use ts_rs::TS;

use crate::gcal::pct;
use crate::jira::{agent, auth_header, Creds, Jira};

const MAX_SPACES: usize = 20;
const MAX_RESULTS: usize = 8;

#[derive(Serialize, Deserialize, Clone)]
struct Prefs {
    spaces: Vec<String>,
    /// Whether Claude may be shown these pages when it answers. Off by default.
    #[serde(default)]
    share_claude: bool,
    /// Whether Product may read recently changed pages of these spaces to find ideas (read on this computer by the local model only).
    #[serde(default = "yes")]
    ideas: bool,
}

fn yes() -> bool {
    true
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { spaces: Vec::new(), share_claude: false, ideas: true }
    }
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct ConfluenceSpace {
    pub key: String,
    pub name: String,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct ConfluenceStatus {
    /// Whether an Atlassian sign-in exists (it is the one from Settings > Atlassian).
    pub connected: bool,
    pub spaces: Vec<String>,
    pub share_claude: bool,
    /// Product also reads recently changed pages of the chosen spaces to find ideas.
    pub ideas: bool,
}

/// A page read in full for the idea finder. Memory only.
pub struct PageText {
    pub id: String,
    pub title: String,
    pub url: String,
    pub text: String,
    pub modified_ms: u64,
}

/// A page found for a question. `id` is `c:<page id>`.
#[derive(Clone, Debug, PartialEq)]
pub struct Page {
    pub id: String,
    pub title: String,
    pub excerpt: String,
    pub url: String,
}

pub struct Confluence {
    dir: PathBuf,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    prefs: Prefs,
    /// Address of each page found last, so a source chip can open it. Memory only.
    urls: Vec<(String, String)>,
}

/// A space key as Confluence uses it: letters, digits, `_`, `-` or `~` (personal spaces), up to 255 characters.
fn valid_space(k: &str) -> bool {
    !k.is_empty() && k.len() <= 60 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '~')
}

/// The words of a question that are worth searching for: letters and digits only, so they can sit inside a search query safely.
fn search_words(q: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in q.split(|c: char| !c.is_alphanumeric()) {
        let w = w.to_lowercase();
        if w.chars().count() >= 4 && w.chars().count() <= 40 && !STOP.contains(&w.as_str()) && !out.contains(&w) {
            out.push(w);
        }
        if out.len() == 6 {
            break;
        }
    }
    out
}

const STOP: [&str; 24] = [
    "what", "which", "where", "when", "does", "this", "that", "with", "from", "have", "about", "there", "their", "were", "been", "will", "would", "could", "should", "your", "wiki", "page", "pages", "confluence",
];

/// The Confluence search for these words in these spaces. Only checked words and keys go in.
fn cql(words: &[String], spaces: &[String], all: bool) -> Option<String> {
    if words.is_empty() || spaces.is_empty() || !spaces.iter().all(|s| valid_space(s)) {
        return None;
    }
    let w = words.iter().map(|w| format!("text ~ \"{w}\"")).collect::<Vec<_>>().join(if all { " AND " } else { " OR " });
    let s = spaces.iter().map(|s| format!("\"{s}\"")).collect::<Vec<_>>().join(",");
    Some(format!("type = page AND space in ({s}) AND ({w})"))
}

/// Confluence marks matches in excerpts with `@@@hl@@@`…`@@@endhl@@@`; those and HTML entities are removed.
fn clean_excerpt(s: &str) -> String {
    let t = s.replace("@@@hl@@@", "").replace("@@@endhl@@@", "").replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ");
    t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(400).collect()
}

fn parse_pages(site: &str, v: &serde_json::Value) -> Vec<Page> {
    let Some(list) = v.get("results").and_then(|r| r.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|r| {
            let content = r.get("content").unwrap_or(r);
            let id = content.get("id")?.as_str()?;
            if id.is_empty() || id.len() > 20 || !id.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            // The address comes from the site that was entered: a path on it, never another host.
            let rel = r.get("url").and_then(|u| u.as_str()).filter(|u| u.starts_with('/') && !u.starts_with("//") && !u.contains(char::is_whitespace))?;
            let title: String = r.get("title").and_then(|t| t.as_str()).or_else(|| content.get("title").and_then(|t| t.as_str())).unwrap_or("").chars().take(200).collect();
            Some(Page { id: format!("c:{id}"), title: clean_excerpt(&title), excerpt: clean_excerpt(r.get("excerpt").and_then(|e| e.as_str()).unwrap_or("")), url: format!("{site}/wiki{rel}") })
        })
        .take(MAX_RESULTS)
        .collect()
}

/// Confluence page bodies are HTML-like; this keeps the readable text: tags removed, entities decoded, blank runs squeezed.
pub(crate) fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    let mut in_tag = false;
    let mut tag = String::new();
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                tag.clear();
            }
            '>' if in_tag => {
                in_tag = false;
                let name = tag.trim_start_matches('/').split(|c: char| !c.is_ascii_alphanumeric()).next().unwrap_or("").to_ascii_lowercase();
                if matches!(name.as_str(), "p" | "br" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "div") {
                    out.push('\n');
                } else if matches!(name.as_str(), "td" | "th") {
                    out.push(' ');
                }
            }
            c if in_tag => tag.push(c),
            c => out.push(c),
        }
    }
    let out = out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">");
    out.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
}

fn parse_page_texts(site: &str, v: &serde_json::Value, limit: usize, max_chars: usize) -> Vec<PageText> {
    let Some(list) = v.get("results").and_then(|r| r.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|r| {
            let id = r.get("id")?.as_str().filter(|i| !i.is_empty() && i.len() <= 20 && i.chars().all(|c| c.is_ascii_digit()))?;
            let rel = r.pointer("/_links/webui").and_then(|u| u.as_str()).filter(|u| u.starts_with('/') && !u.starts_with("//") && !u.contains(char::is_whitespace))?;
            let text: String = html_to_text(r.pointer("/body/storage/value").and_then(|b| b.as_str()).unwrap_or("")).chars().take(max_chars).collect();
            if text.chars().count() < 40 {
                return None;
            }
            let modified_ms = r.pointer("/version/when").and_then(|w| w.as_str()).and_then(|w| chrono::DateTime::parse_from_rfc3339(w).ok()).map(|d| d.timestamp_millis().max(0) as u64).unwrap_or(0);
            Some(PageText { id: format!("c:{id}"), title: clean_excerpt(r.get("title").and_then(|t| t.as_str()).unwrap_or("")), url: format!("{site}/wiki{rel}"), text, modified_ms })
        })
        .take(limit)
        .collect()
}

fn http_error(status: u16) -> String {
    match status {
        401 => "Atlassian did not accept the email or API token".into(),
        403 => "this account may not read Confluence".into(),
        404 => "this site has no Confluence".into(),
        429 => "Confluence asks to slow down; try again soon".into(),
        300..=399 => "the site address redirects somewhere else".into(),
        s => format!("Confluence answered with HTTP {s}"),
    }
}

fn get(c: &Creds, path_and_query: &str) -> Result<serde_json::Value, String> {
    let url = format!("{}{}", c.site, path_and_query);
    let mut r = agent().get(&url).header("Authorization", auth_header(c)).header("Accept", "application/json").call().map_err(|e| format!("could not reach Confluence: {}", e.to_string().chars().take(80).collect::<String>().replace(&c.token, "")))?;
    let status = r.status().as_u16();
    let body = r.body_mut().read_to_string().unwrap_or_default();
    if status != 200 {
        return Err(http_error(status));
    }
    serde_json::from_str(&body).map_err(|_| "Confluence sent something unexpected".to_string())
}

impl Confluence {
    pub fn open(dir: &Path) -> Confluence {
        let prefs = std::fs::read(dir.join("confluence.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Confluence { dir: dir.to_path_buf(), inner: Mutex::new(Inner { prefs, urls: vec![] }) }
    }

    pub fn status(&self, connected: bool) -> ConfluenceStatus {
        let i = self.inner.lock().unwrap();
        ConfluenceStatus { connected, spaces: i.prefs.spaces.clone(), share_claude: i.prefs.share_claude, ideas: i.prefs.ideas }
    }

    pub fn share_claude(&self) -> bool {
        self.inner.lock().unwrap().prefs.share_claude
    }

    pub fn use_for_ideas(&self) -> bool {
        let i = self.inner.lock().unwrap();
        i.prefs.ideas && !i.prefs.spaces.is_empty()
    }

    pub fn set_ideas(&self, on: bool) {
        let mut i = self.inner.lock().unwrap();
        i.prefs.ideas = on;
        self.save(&i.prefs);
    }

    pub fn has_spaces(&self) -> bool {
        !self.inner.lock().unwrap().prefs.spaces.is_empty()
    }

    fn save(&self, p: &Prefs) {
        if let Ok(b) = serde_json::to_vec_pretty(p) {
            let tmp = self.dir.join("confluence.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("confluence.json"));
            }
        }
    }

    pub fn set_spaces(&self, keys: Vec<String>) -> Result<(), String> {
        let mut clean: Vec<String> = Vec::new();
        for k in keys {
            let k = k.trim().to_string();
            if !valid_space(&k) {
                return Err("that is not a Confluence space key".into());
            }
            if !clean.contains(&k) {
                clean.push(k);
            }
        }
        if clean.len() > MAX_SPACES {
            return Err(format!("choose at most {MAX_SPACES} spaces"));
        }
        let mut i = self.inner.lock().unwrap();
        i.prefs.spaces = clean;
        self.save(&i.prefs);
        Ok(())
    }

    pub fn set_share_claude(&self, on: bool) {
        let mut i = self.inner.lock().unwrap();
        i.prefs.share_claude = on;
        self.save(&i.prefs);
    }

    /// The spaces this account can see, to choose from.
    pub fn list_spaces(&self, c: &Creds) -> Result<Vec<ConfluenceSpace>, String> {
        let v = get(c, "/wiki/rest/api/space?limit=100&type=global")?;
        Ok(v.get("results")
            .and_then(|r| r.as_array())
            .map(|a| a.iter().filter_map(|s| Some(ConfluenceSpace { key: s.get("key")?.as_str().filter(|k| valid_space(k))?.into(), name: s.get("name")?.as_str()?.chars().take(120).collect() })).collect())
            .unwrap_or_default())
    }

    /// One search in the chosen spaces for a question. Nothing is kept except the addresses of the pages found.
    pub fn search(&self, c: &Creds, question: &str) -> Result<Vec<Page>, String> {
        self.search_for(c, question, false, None)
    }

    /// Like `search`, but only in these spaces (those of the active product) when there are any; they must be spaces you chose.
    pub fn search_in(&self, c: &Creds, question: &str, spaces: &[String]) -> Result<Vec<Page>, String> {
        self.search_for(c, question, false, Some(spaces))
    }

    /// Pages that contain all the important words of a short text (an idea's title): what is already written down about it.
    pub fn search_all(&self, c: &Creds, title: &str, only: &[String]) -> Result<Vec<Page>, String> {
        self.search_for(c, title, true, Some(only))
    }

    fn search_for(&self, c: &Creds, question: &str, all: bool, only: Option<&[String]>) -> Result<Vec<Page>, String> {
        let mut spaces = self.inner.lock().unwrap().prefs.spaces.clone();
        if let Some(only) = only.filter(|o| !o.is_empty()) {
            spaces.retain(|s| only.contains(s)); // never a space you did not choose
        }
        let mut words = search_words(question);
        if all {
            words.truncate(4);
        }
        let Some(q) = cql(&words, &spaces, all) else { return Ok(vec![]) };
        let v = get(c, &format!("/wiki/rest/api/search?limit={MAX_RESULTS}&cql={}", pct(&q)))?;
        let pages = parse_pages(&c.site, &v);
        let mut i = self.inner.lock().unwrap();
        for p in &pages {
            i.urls.retain(|(id, _)| id != &p.id);
            i.urls.push((p.id.clone(), p.url.clone()));
        }
        let extra = i.urls.len().saturating_sub(100);
        i.urls.drain(..extra);
        Ok(pages)
    }

    /// The pages of the chosen spaces that changed in the last `days` days, newest first, as plain text (at most `limit`, each cut to `max_chars`).
    /// They are read by the model on this computer and kept nowhere.
    pub fn recent_pages(&self, c: &Creds, days: u32, limit: usize, max_chars: usize, only: &[String]) -> Result<Vec<PageText>, String> {
        let mut spaces = self.inner.lock().unwrap().prefs.spaces.clone();
        if !only.is_empty() {
            spaces.retain(|s| only.contains(s)); // the active product's spaces, never one you did not choose
        }
        if spaces.is_empty() || !spaces.iter().all(|s| valid_space(s)) {
            return Ok(vec![]);
        }
        let since = (chrono::Utc::now() - chrono::Duration::days(i64::from(days))).format("%Y-%m-%d");
        let s = spaces.iter().map(|s| format!("\"{s}\"")).collect::<Vec<_>>().join(",");
        let q = format!("type = page AND space in ({s}) AND lastmodified >= \"{since}\" ORDER BY lastmodified DESC");
        let v = get(c, &format!("/wiki/rest/api/content/search?limit={limit}&expand=body.storage,version&cql={}", pct(&q)))?;
        Ok(parse_page_texts(&c.site, &v, limit, max_chars))
    }

    pub fn url_of(&self, id: &str) -> Option<String> {
        id.strip_prefix("c:")?;
        self.inner.lock().unwrap().urls.iter().find(|(i, _)| i == id).map(|(_, u)| u.clone())
    }
}

// ---- commands ------------------------------------------------------------------------------------------

pub type ConfluenceShared<'a> = tauri::State<'a, Arc<Confluence>>;

#[tauri::command]
pub fn confluence_status(c: ConfluenceShared, j: crate::jira::JiraState) -> ConfluenceStatus {
    c.status(j.creds().is_some())
}

#[tauri::command]
pub async fn confluence_list_spaces(app: tauri::AppHandle) -> Result<Vec<ConfluenceSpace>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let creds = app.state::<Arc<Jira>>().creds().ok_or("connect Jira in Settings first: Confluence uses the same sign-in")?;
        app.state::<Arc<Confluence>>().list_spaces(&creds)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn confluence_set_spaces(c: ConfluenceShared, j: crate::jira::JiraState, spaces: Vec<String>) -> Result<ConfluenceStatus, String> {
    c.set_spaces(spaces)?;
    Ok(c.status(j.creds().is_some()))
}

#[tauri::command]
pub fn confluence_set_share_claude(c: ConfluenceShared, j: crate::jira::JiraState, enabled: bool) -> ConfluenceStatus {
    c.set_share_claude(enabled);
    c.status(j.creds().is_some())
}

#[tauri::command]
pub fn confluence_set_ideas(c: ConfluenceShared, j: crate::jira::JiraState, enabled: bool) -> ConfluenceStatus {
    c.set_ideas(enabled);
    c.status(j.creds().is_some())
}

#[tauri::command]
pub fn confluence_open(c: ConfluenceShared, id: String) -> Result<(), String> {
    let url = c.url_of(&id).ok_or("that page is not loaded")?;
    crate::gcal::open_in_browser(&url);
    Ok(())
}

/// Opens a page address saved with an idea, only when it is a Confluence page on the connected site.
#[tauri::command]
pub fn confluence_open_page(j: crate::jira::JiraState, url: String) -> Result<(), String> {
    let site = j.creds().ok_or("connect Atlassian in Settings first")?.site;
    if !page_url_ok(&site, &url) {
        return Err("that is not a Confluence page on your site".into());
    }
    crate::gcal::open_in_browser(&url);
    Ok(())
}

fn page_url_ok(site: &str, url: &str) -> bool {
    url.strip_prefix(&format!("{site}/wiki/")).is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace) && !rest.contains('@') && !url.contains(".."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn creds(site: &str) -> Creds {
        Creds { site: site.into(), email: "tester@example.test".into(), token: "fake-token-000000".into() }
    }

    #[test]
    fn a_question_becomes_a_safe_search_in_the_chosen_spaces_only() {
        let w = search_words("What does the \"payroll\" export do? OR space = SECRET");
        assert_eq!(w, vec!["payroll", "export", "space", "secret"]);
        let q = cql(&w, &["PAY".into(), "~me".into()], false).unwrap();
        assert_eq!(q, "type = page AND space in (\"PAY\",\"~me\") AND (text ~ \"payroll\" OR text ~ \"export\" OR text ~ \"space\" OR text ~ \"secret\")");
        assert!(!q.contains("SECRET\" OR"));
        assert_eq!(cql(&w, &[], false), None, "no spaces chosen: no search");
        assert_eq!(cql(&[], &["PAY".into()], false), None);
        assert_eq!(cql(&w, &["PAY\") OR space = (\"X".into()], false), None);
    }

    #[test]
    fn only_confluence_pages_on_the_connected_site_can_be_opened() {
        let site = "https://acme.atlassian.net";
        assert!(page_url_ok(site, "https://acme.atlassian.net/wiki/spaces/PAY/pages/1/Title"));
        for bad in ["https://evil.example/wiki/spaces/A", "https://acme.atlassian.net.evil.com/wiki/x", "https://acme.atlassian.net/wiki/", "https://acme.atlassian.net/browse/PAY-1", "https://acme.atlassian.net/wiki/../x", "file:///etc/passwd"] {
            assert!(!page_url_ok(site, bad), "{bad}");
        }
        let w = vec!["salary".to_string(), "insight".to_string()];
        assert!(cql(&w, &["PAY".into()], true).unwrap().contains("text ~ \"salary\" AND text ~ \"insight\""));
    }

    #[test]
    fn page_bodies_become_plain_text_and_short_or_odd_pages_are_skipped() {
        let v = serde_json::json!({"results": [
            {"id": "7", "title": "Customer interviews Q4", "_links": {"webui": "/spaces/RES/pages/7/Interviews"}, "version": {"when": "2026-12-10T09:30:00.000Z"},
             "body": {"storage": {"value": "<h1>Findings</h1><p>Admins say &quot;exports take hours&quot;</p><ul><li>No bulk PDF</li><li>No audit trail</li></ul><table><tr><td>a</td><td>b</td></tr></table>"}}},
            {"id": "8", "title": "Tiny", "_links": {"webui": "/spaces/RES/pages/8/T"}, "body": {"storage": {"value": "<p>hi</p>"}}},
            {"id": "x/9", "title": "Bad id", "_links": {"webui": "/spaces/RES/pages/9/T"}, "body": {"storage": {"value": "<p>this text is long enough to be kept as a page body</p>"}}}
        ]});
        let p = parse_page_texts("https://acme.atlassian.net", &v, 8, 12_000);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].id, "c:7");
        assert_eq!(p[0].url, "https://acme.atlassian.net/wiki/spaces/RES/pages/7/Interviews");
        assert!(p[0].text.contains("Findings\nAdmins say \"exports take hours\"\nNo bulk PDF\nNo audit trail"), "{}", p[0].text);
        assert!(!p[0].text.contains('<') && p[0].modified_ms > 0);
        assert_eq!(parse_page_texts("https://a.atlassian.net", &v, 8, 60)[0].text.chars().count(), 60, "cut to the limit");
    }

    #[test]
    fn spaces_are_validated_and_saved() {
        let d = std::env::temp_dir().join(format!("nf-conf-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let c = Confluence::open(&d);
        assert!(!c.has_spaces());
        assert!(c.set_spaces(vec!["PAY".into(), "PAY".into(), "HR2".into()]).is_ok());
        assert_eq!(c.status(true).spaces, vec!["PAY", "HR2"]);
        assert!(c.set_spaces(vec!["a b".into()]).is_err());
        assert!(c.set_spaces(vec!["X\"".into()]).is_err());
        assert!(!c.share_claude(), "Claude must not see Confluence until it is allowed");
        c.set_share_claude(true);
        let again = Confluence::open(&d);
        assert_eq!(again.status(true).spaces, vec!["PAY", "HR2"]);
        assert!(again.share_claude());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn found_pages_keep_title_and_a_short_clean_excerpt_and_an_address_on_the_site() {
        let v = serde_json::json!({"results": [
            {"title": "Payroll @@@hl@@@export@@@endhl@@@", "excerpt": "How the @@@hl@@@export@@@endhl@@@ works &amp; when", "url": "/spaces/PAY/pages/123/Payroll+export", "content": {"id": "123", "type": "page"}},
            {"title": "Evil", "excerpt": "x", "url": "https://evil.example/x", "content": {"id": "124"}},
            {"title": "Evil2", "excerpt": "x", "url": "//evil.example/x", "content": {"id": "125"}},
            {"title": "Bad id", "excerpt": "x", "url": "/spaces/A/pages/1", "content": {"id": "12/../3"}}
        ]});
        let p = parse_pages("https://acme.atlassian.net", &v);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].id, "c:123");
        assert_eq!(p[0].title, "Payroll export");
        assert_eq!(p[0].excerpt, "How the export works & when");
        assert_eq!(p[0].url, "https://acme.atlassian.net/wiki/spaces/PAY/pages/123/Payroll+export");
    }

    /// One fake Confluence answer on this computer; returns the site and the request head it received.
    fn fake(status: u16, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = s.read(&mut chunk).unwrap();
                assert!(n > 0);
                buf.extend_from_slice(&chunk[..n]);
            }
            let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            String::from_utf8_lossy(&buf).to_string()
        });
        (site, h)
    }

    #[test]
    fn a_question_searches_only_the_chosen_spaces_with_the_sign_in_and_pages_can_be_opened_by_id() {
        let (site, h) = fake(200, r#"{"results":[{"title":"Payroll export","excerpt":"How it works","url":"/spaces/PAY/pages/123/Payroll","content":{"id":"123"}}]}"#);
        let d = std::env::temp_dir().join(format!("nf-conf2-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let c = Confluence::open(&d);
        c.set_spaces(vec!["PAY".into()]).unwrap();
        let pages = c.search(&creds(&site), "How does the payroll export work?").unwrap();
        let head = h.join().unwrap();
        assert_eq!(pages.len(), 1);
        assert!(head.starts_with("GET /wiki/rest/api/search?"), "{head}");
        assert!(head.contains("space+in") || head.contains("space%20in"), "{head}");
        assert!(head.to_ascii_lowercase().contains("authorization: basic "), "{head}");
        assert_eq!(c.url_of("c:123").unwrap(), format!("{site}/wiki/spaces/PAY/pages/123/Payroll"));
        assert_eq!(c.url_of("c:999"), None);
        assert_eq!(c.url_of("123"), None);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn without_spaces_nothing_is_requested_and_errors_never_show_the_token() {
        let d = std::env::temp_dir().join(format!("nf-conf3-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let c = Confluence::open(&d);
        // No server exists at this address: a request would fail, so an empty Ok proves none was made.
        assert_eq!(c.search(&creds("http://127.0.0.1:9"), "payroll export").unwrap(), vec![]);
        assert!(http_error(401).find("fake-token").is_none());
        let (site, h) = fake(401, "{}");
        let e = get(&creds(&site), "/wiki/rest/api/space").unwrap_err();
        h.join().unwrap();
        assert!(e.contains("did not accept") && !e.contains("fake-token"), "{e}");
        let _ = std::fs::remove_dir_all(d);
    }
}
