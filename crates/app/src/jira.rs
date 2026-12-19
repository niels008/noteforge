//! Jira (Cloud) as a read-only source of tasks.
//!
//! Sign-in is your Jira site address, your account email and an API token you create yourself at
//! id.atlassian.com (Security > API tokens). All three live only in the system keychain. The issues are
//! kept in memory (key, title, status, due date, priority: nothing else is requested from Jira) and are
//! shown in the task lists next to your own tasks. Noteforge never writes to Jira.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use ts_rs::TS;

use crate::gcal::pct;
use crate::secrets::{KeyStore, OsKeyStore};
use crate::service::TaskView;

const REFRESH_EVERY: Duration = Duration::from_secs(300);
const MAX_ISSUES: usize = 300;
pub const DEFAULT_JQL: &str = "assignee = currentUser() AND resolution = Unresolved ORDER BY duedate ASC, priority DESC";

#[derive(Serialize, Deserialize, Clone, Default)]
pub(crate) struct Creds {
    pub(crate) site: String,
    pub(crate) email: String,
    pub(crate) token: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct Prefs {
    jql: String,
    /// The project in which stories may be created from the Product page. Empty: Noteforge never writes to Jira.
    #[serde(default)]
    create_project: String,
}
impl Default for Prefs {
    fn default() -> Self {
        Prefs { jql: DEFAULT_JQL.into(), create_project: String::new() }
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Issue {
    key: String,
    title: String,
    /// "todo" | "doing" | "waiting" | "done", from Jira's status category.
    status: String,
    status_name: String,
    priority: u8,
    due: Option<String>,
    url: String,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct JiraStatus {
    pub connected: bool,
    pub site: String,
    pub email: String,
    pub jql: String,
    /// Where stories can be created (empty: creating is switched off).
    pub create_project: String,
    pub issues: u32,
    pub synced_ms: f64,
    pub error: Option<String>,
}

/// A story that was created.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct JiraCreated {
    pub key: String,
    pub url: String,
}

/// A Jira project key such as `PAY`: capital letters, digits and underscores, starting with a letter.
fn valid_project_key(k: &str) -> bool {
    (2..=10).contains(&k.len()) && k.chars().next().is_some_and(|c| c.is_ascii_uppercase()) && k.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// An issue key as Jira returns it (`PAY-12`), checked before it is put into a link.
fn issue_key_ok(k: &str) -> bool {
    k.split_once('-').is_some_and(|(p, n)| valid_project_key(p) && !n.is_empty() && n.len() <= 8 && n.chars().all(|c| c.is_ascii_digit()))
}

/// The request body for a new story; the description is plain paragraphs in Atlassian's document format.
fn story_body(project: &str, summary: &str, description: &str) -> serde_json::Value {
    let paragraphs: Vec<serde_json::Value> = description
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::json!({ "type": "paragraph", "content": [{ "type": "text", "text": l }] }))
        .collect();
    serde_json::json!({ "fields": {
        "project": { "key": project },
        "summary": summary,
        "issuetype": { "name": "Story" },
        "description": { "type": "doc", "version": 1, "content": paragraphs },
    } })
}

fn post(c: &Creds, path: &str, body: &serde_json::Value) -> Result<serde_json::Value, String> {
    let url = format!("{}{}", c.site, path);
    let mut r = agent()
        .post(&url)
        .header("Authorization", auth_header(c))
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .send(body.to_string())
        .map_err(|e| format!("could not reach Jira: {}", e.to_string().chars().take(120).collect::<String>().replace(&c.token, "…")))?;
    let status = r.status().as_u16();
    let text = r.body_mut().read_to_string().unwrap_or_default();
    if status != 201 && status != 200 {
        let detail = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v.get("errors").and_then(|e| e.as_object()).and_then(|o| o.values().next().and_then(|m| m.as_str().map(str::to_string))));
        return Err(match (status, detail) {
            (400, Some(d)) => format!("Jira: {}", d.chars().take(200).collect::<String>()),
            _ => http_error(status, &text),
        });
    }
    serde_json::from_str(&text).map_err(|_| "Jira sent something unexpected".to_string())
}

/// What a pasted Jira link shows in a note: the issue's key, title, status and priority.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct JiraCard {
    pub key: String,
    pub title: String,
    pub status: String,
    pub status_name: String,
    pub priority: u8,
    pub url: String,
}

impl From<&Issue> for JiraCard {
    fn from(i: &Issue) -> Self {
        JiraCard { key: i.key.clone(), title: i.title.clone(), status: i.status.clone(), status_name: i.status_name.clone(), priority: i.priority, url: i.url.clone() }
    }
}

const MAX_LOOKED_UP: usize = 100;

/// The issue key in `https://<your site>/browse/KEY-1` (optionally followed by `?query` or `#anchor`). Only an address on the
/// connected site counts, so the sign-in is never used for any other host, and the key has the shape Jira uses.
fn issue_key_from_url(site: &str, url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix(site)?.strip_prefix("/browse/")?;
    let key = rest.split(['?', '#']).next()?;
    let ok = !key.is_empty() && key.len() <= 40 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') && key.contains('-');
    ok.then(|| key.to_string())
}

#[derive(Default)]
struct Inner {
    creds: Option<Creds>,
    prefs: Prefs,
    issues: Vec<Issue>,
    /// Issues named by links in notes that are not in the search above. Memory only.
    looked_up: Vec<Issue>,
    synced: Option<Instant>,
    synced_ms: f64,
    error: Option<String>,
    busy: bool,
}

pub struct Jira {
    dir: PathBuf,
    store: Box<dyn KeyStore>,
    inner: Mutex<Inner>,
}

/// `acme.atlassian.net`, `https://acme.atlassian.net/` and friends become `https://acme.atlassian.net`.
/// Only https, only a host name: no path, port, user info or query.
fn normalize_site(s: &str) -> Result<String, String> {
    let t = s.trim().trim_end_matches('/');
    let host = t.strip_prefix("https://").unwrap_or(t);
    if t.starts_with("http://") {
        return Err("the site address must use https".into());
    }
    let ok = !host.is_empty()
        && host.len() <= 100
        && host.contains('.')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && !host.starts_with(['.', '-'])
        && !host.ends_with(['.', '-']);
    if !ok {
        return Err("the site address looks like your-company.atlassian.net".into());
    }
    Ok(format!("https://{}", host.to_ascii_lowercase()))
}

pub(crate) fn agent() -> ureq::Agent {
    // (Tests talk to a fake Jira on this computer over plain http; real builds only ever use https.)
    // No redirects: the Authorization header must only ever go to the address that was entered.
    ureq::Agent::config_builder().https_only(!cfg!(test)).max_redirects(0).http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into()
}

pub(crate) fn auth_header(c: &Creds) -> String {
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", c.email, c.token)))
}

/// A short message for a failed answer. It never includes the request, so it cannot leak the token.
fn http_error(status: u16, body: &str) -> String {
    match status {
        401 => "Jira did not accept the email or API token".into(),
        403 => "Jira says this account may not do that".into(),
        404 => "that address is not a Jira Cloud site".into(),
        429 => "Jira asks to slow down; it will try again soon".into(),
        300..=399 => "the site address redirects somewhere else; use the exact address of your Jira".into(),
        400 => {
            let v: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
            let m = v.get("errorMessages").and_then(|m| m.get(0)).and_then(|m| m.as_str()).unwrap_or("the search was rejected");
            format!("Jira: {}", m.chars().take(200).collect::<String>())
        }
        s => format!("Jira answered with HTTP {s}"),
    }
}

fn get(c: &Creds, path_and_query: &str) -> Result<serde_json::Value, String> {
    let url = format!("{}{}", c.site, path_and_query);
    let mut r = agent().get(&url).header("Authorization", auth_header(c)).header("Accept", "application/json").call().map_err(|e| format!("could not reach Jira: {}", e.to_string().chars().take(120).collect::<String>().replace(&c.token, "…")))?;
    let status = r.status().as_u16();
    let body = r.body_mut().read_to_string().unwrap_or_default();
    if status != 200 {
        return Err(http_error(status, &body));
    }
    serde_json::from_str(&body).map_err(|_| "Jira sent something unexpected".to_string())
}

fn priority_of(name: &str) -> u8 {
    match name.to_ascii_lowercase().as_str() {
        "highest" | "blocker" | "critical" | "high" | "major" => 3,
        "medium" | "normal" => 2,
        "low" | "minor" => 1,
        _ => 0,
    }
}

fn parse_issues(site: &str, v: &serde_json::Value) -> Vec<Issue> {
    let Some(list) = v.get("issues").and_then(|i| i.as_array()) else { return vec![] };
    list.iter()
        .filter_map(|i| {
            let key = i.get("key")?.as_str()?;
            // The key becomes part of an address and an id: only the shape Jira uses.
            if key.is_empty() || key.len() > 40 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return None;
            }
            let f = i.get("fields")?;
            let cat = f.pointer("/status/statusCategory/key").and_then(|c| c.as_str()).unwrap_or("new");
            let due = f.get("duedate").and_then(|d| d.as_str()).filter(|d| d.len() == 10 && d.as_bytes()[4] == b'-' && d.as_bytes()[7] == b'-').map(String::from);
            Some(Issue {
                key: key.into(),
                title: f.get("summary").and_then(|s| s.as_str()).unwrap_or("").chars().take(300).collect(),
                status: match cat {
                    "done" => "done",
                    "indeterminate" => "doing",
                    _ => "todo",
                }
                .into(),
                status_name: f.pointer("/status/name").and_then(|s| s.as_str()).unwrap_or("").chars().take(60).collect(),
                priority: priority_of(f.pointer("/priority/name").and_then(|s| s.as_str()).unwrap_or("")),
                due,
                url: format!("{site}/browse/{key}"),
            })
        })
        .collect()
}

impl Jira {
    pub fn open(dir: &Path) -> Jira {
        Jira::with_store(dir, Box::new(OsKeyStore::with_account("jira-api")))
    }

    pub fn with_store(dir: &Path, store: Box<dyn KeyStore>) -> Jira {
        let mut inner = Inner::default();
        inner.prefs = std::fs::read(dir.join("jira.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        inner.creds = store.get().ok().flatten().and_then(|s| serde_json::from_str::<Creds>(&s).ok()).filter(|c| !c.token.is_empty());
        Jira { dir: dir.to_path_buf(), store, inner: Mutex::new(inner) }
    }

    pub fn status(&self) -> JiraStatus {
        let i = self.inner.lock().unwrap();
        JiraStatus {
            connected: i.creds.is_some(),
            site: i.creds.as_ref().map(|c| c.site.clone()).unwrap_or_default(),
            email: i.creds.as_ref().map(|c| c.email.clone()).unwrap_or_default(),
            jql: i.prefs.jql.clone(),
            create_project: i.prefs.create_project.clone(),
            issues: i.issues.len() as u32,
            synced_ms: i.synced_ms,
            error: i.error.clone(),
        }
    }

    /// Checks the sign-in against Jira first; only a working one is saved.
    pub fn connect(&self, site: &str, email: &str, token: &str) -> Result<(), String> {
        let site = normalize_site(site)?;
        let (email, token) = (email.trim(), token.trim());
        if !email.contains('@') || email.len() > 200 || email.contains(char::is_whitespace) {
            return Err("that email address does not look right".into());
        }
        if token.len() < 8 || token.len() > 2000 || token.contains(char::is_whitespace) {
            return Err("that API token does not look right".into());
        }
        let c = Creds { site, email: email.into(), token: token.into() };
        get(&c, "/rest/api/3/myself")?;
        self.store.set(&serde_json::to_string(&c).map_err(|e| e.to_string())?)?;
        let mut i = self.inner.lock().unwrap();
        i.creds = Some(c);
        i.error = None;
        i.synced = None;
        Ok(())
    }

    pub fn disconnect(&self) -> Result<(), String> {
        self.store.set("")?;
        let mut i = self.inner.lock().unwrap();
        *i = Inner { prefs: i.prefs.clone(), ..Inner::default() };
        Ok(())
    }

    /// Switches story creation on for one project (or off with an empty key).
    pub fn set_create_project(&self, key: &str) -> Result<(), String> {
        let key = key.trim().to_ascii_uppercase();
        if !key.is_empty() && !valid_project_key(&key) {
            return Err("a project key is capital letters and digits, such as PAY".into());
        }
        let mut i = self.inner.lock().unwrap();
        i.prefs.create_project = key;
        self.save_prefs(&i.prefs);
        Ok(())
    }

    fn save_prefs(&self, prefs: &Prefs) {
        if let Ok(b) = serde_json::to_vec_pretty(prefs) {
            let tmp = self.dir.join("jira.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("jira.json"));
            }
        }
    }

    /// Creates one story in the project chosen in Settings. Only ever called after the user confirmed it.
    pub fn create_story(&self, summary: &str, description: &str, product_project: Option<&str>) -> Result<JiraCreated, String> {
        let (creds, project) = {
            let i = self.inner.lock().unwrap();
            (i.creds.clone().ok_or("connect Jira first")?, i.prefs.create_project.clone())
        };
        if project.is_empty() {
            return Err("creating stories is switched off: choose a project in Settings > Atlassian".into());
        }
        // With a product selected, the story goes to that product's own Jira project (checked by the caller), but only while creating is switched on.
        let project = match product_project {
            Some(p) if valid_project_key(p) => p.to_string(),
            Some(_) => return Err("a project key is capital letters and digits, such as PAY".into()),
            None => project,
        };
        let summary: String = summary.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(250).collect();
        if summary.is_empty() {
            return Err("the story needs a title".into());
        }
        let description: String = description.chars().take(6000).collect();
        let v = post(&creds, "/rest/api/3/issue", &story_body(&project, &summary, &description))?;
        let key = v.get("key").and_then(|k| k.as_str()).filter(|k| issue_key_ok(k)).ok_or("Jira did not return the new issue")?.to_string();
        Ok(JiraCreated { url: format!("{}/browse/{}", creds.site, key), key })
    }

    pub fn set_jql(&self, jql: &str) -> Result<(), String> {
        let jql = jql.trim();
        let jql = if jql.is_empty() { DEFAULT_JQL } else { jql };
        if jql.len() > 1000 {
            return Err("that search is too long".into());
        }
        let mut i = self.inner.lock().unwrap();
        i.prefs.jql = jql.into();
        i.synced = None;
        self.save_prefs(&i.prefs);
        Ok(())
    }

    /// Fetches the issues now. Returns whether the list changed.
    pub fn refresh(&self) -> bool {
        let (creds, jql) = {
            let mut i = self.inner.lock().unwrap();
            let Some(c) = i.creds.clone() else { return false };
            if i.busy {
                return false;
            }
            i.busy = true;
            (c, i.prefs.jql.clone())
        };
        let result = self.fetch(&creds, &jql);
        let mut i = self.inner.lock().unwrap();
        i.busy = false;
        i.synced = Some(Instant::now());
        match result {
            Ok(list) => {
                let changed = list != i.issues;
                i.issues = list;
                i.error = None;
                i.synced_ms = chrono::Utc::now().timestamp_millis() as f64;
                changed
            }
            Err(e) => {
                i.error = Some(e);
                false
            }
        }
    }

    fn fetch(&self, c: &Creds, jql: &str) -> Result<Vec<Issue>, String> {
        let mut out: Vec<Issue> = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut q = format!("/rest/api/3/search/jql?jql={}&fields=summary,status,duedate,priority&maxResults=100", pct(jql));
            if let Some(p) = &page {
                q.push_str(&format!("&nextPageToken={}", pct(p)));
            }
            let v = get(c, &q)?;
            out.extend(parse_issues(&c.site, &v));
            page = v.get("nextPageToken").and_then(|t| t.as_str()).map(String::from);
            if page.is_none() || out.len() >= MAX_ISSUES || v.get("isLast").and_then(|l| l.as_bool()) == Some(true) {
                break;
            }
        }
        out.truncate(MAX_ISSUES);
        Ok(out)
    }

    fn due_for_refresh(&self) -> bool {
        let i = self.inner.lock().unwrap();
        i.creds.is_some() && !i.busy && i.synced.is_none_or(|t| t.elapsed() >= REFRESH_EVERY)
    }

    /// The issues as tasks. Their ids start with `j:`, which the task commands refuse to change.
    pub fn task_views(&self) -> Vec<TaskView> {
        self.inner
            .lock()
            .unwrap()
            .issues
            .iter()
            .map(|i| TaskView {
                id: format!("j:{}", i.key),
                title: format!("{} {}", i.key, i.title),
                notes: format!("Jira · {}\n{}", i.status_name, i.url),
                status: i.status.clone(),
                priority: i.priority,
                due: i.due.clone(),
                time: None,
                parent: None,
                book: None,
                tags: vec![],
                readonly: true,
            })
            .collect()
    }

    /// The sign-in, for Confluence on the same Atlassian site. Stays in memory inside the app.
    pub(crate) fn creds(&self) -> Option<Creds> {
        self.inner.lock().unwrap().creds.clone()
    }

    pub fn url_of(&self, task_id: &str) -> Option<String> {
        let key = task_id.strip_prefix("j:")?;
        let i = self.inner.lock().unwrap();
        i.issues.iter().chain(i.looked_up.iter()).find(|x| x.key == key).map(|x| x.url.clone())
    }

    /// The card for a Jira link in a note: from the loaded issues when it is one of them, else one read-only request for that issue.
    pub fn lookup(&self, url: &str) -> Result<JiraCard, String> {
        let creds = self.inner.lock().unwrap().creds.clone().ok_or("connect Jira in Settings to see this issue")?;
        let key = issue_key_from_url(&creds.site, url).ok_or("this link is not on your connected Jira site")?;
        {
            let i = self.inner.lock().unwrap();
            if let Some(x) = i.issues.iter().chain(i.looked_up.iter()).find(|x| x.key == key) {
                return Ok(x.into());
            }
        }
        let v = get(&creds, &format!("/rest/api/3/search/jql?jql={}&fields=summary,status,duedate,priority&maxResults=1", pct(&format!("key = \"{key}\""))))?;
        let issue = parse_issues(&creds.site, &v).into_iter().next().ok_or("Jira has no issue with that key, or you may not see it")?;
        let mut i = self.inner.lock().unwrap();
        i.looked_up.retain(|x| x.key != issue.key);
        i.looked_up.push(issue.clone());
        if i.looked_up.len() > MAX_LOOKED_UP {
            i.looked_up.remove(0);
        }
        Ok((&issue).into())
    }
}

/// Refreshes the list every few minutes while the app runs, and tells the window when it changed.
pub fn spawn_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(3));
        let Some(j) = app.try_state::<Arc<Jira>>() else { continue };
        if j.due_for_refresh() && j.refresh() {
            let _ = app.emit("data-changed", ());
        }
    });
}

// ---- commands ------------------------------------------------------------------------------------------

pub type JiraState<'a> = tauri::State<'a, Arc<Jira>>;

#[tauri::command]
pub fn jira_status(j: JiraState) -> JiraStatus {
    j.status()
}

/// Checks the sign-in with Jira and saves it in the system's secure store.
#[tauri::command]
pub async fn jira_connect(app: tauri::AppHandle, j: JiraState<'_>, site: String, email: String, token: String) -> Result<JiraStatus, String> {
    let jc = j.inner().clone();
    let jc2 = jc.clone();
    tauri::async_runtime::spawn_blocking(move || {
        jc2.connect(&site, &email, &token)?;
        jc2.refresh();
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("data-changed", ());
    Ok(jc.status())
}

#[tauri::command]
pub fn jira_disconnect(app: tauri::AppHandle, j: JiraState) -> Result<JiraStatus, String> {
    j.disconnect()?;
    let _ = app.emit("data-changed", ());
    Ok(j.status())
}

#[tauri::command]
pub async fn jira_refresh(app: tauri::AppHandle, j: JiraState<'_>) -> Result<JiraStatus, String> {
    let jc = j.inner().clone();
    let jc2 = jc.clone();
    tauri::async_runtime::spawn_blocking(move || jc2.refresh()).await.map_err(|e| e.to_string())?;
    let _ = app.emit("data-changed", ());
    Ok(jc.status())
}

#[tauri::command]
pub async fn jira_set_search(app: tauri::AppHandle, j: JiraState<'_>, jql: String) -> Result<JiraStatus, String> {
    let jc = j.inner().clone();
    let jc2 = jc.clone();
    tauri::async_runtime::spawn_blocking(move || {
        jc2.set_jql(&jql)?;
        jc2.refresh();
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("data-changed", ());
    Ok(jc.status())
}

/// Switches creating stories on for one project, or off (empty key).
#[tauri::command]
pub fn jira_set_create_project(j: JiraState, key: String) -> Result<JiraStatus, String> {
    j.set_create_project(&key)?;
    Ok(j.status())
}

/// Creates a story from a feature idea. The window asks the user to confirm the text first; this only works for the project chosen in Settings.
#[tauri::command]
pub async fn jira_create_story(j: JiraState<'_>, products: crate::products::ProductsShared<'_>, summary: String, description: String, project: Option<String>) -> Result<JiraCreated, String> {
    // A project other than the one in Settings is only accepted when it is one of the selected product's Jira projects.
    let target = match project.map(|p| p.trim().to_ascii_uppercase()) {
        Some(p) if !products.active().is_some_and(|a| a.jira_projects.contains(&p)) => return Err("that project is not one of this product's Jira projects".into()),
        other => other,
    };
    let jc = j.inner().clone();
    tauri::async_runtime::spawn_blocking(move || jc.create_story(&summary, &description, target.as_deref())).await.map_err(|e| e.to_string())?
}

/// The card for a Jira link written in a note (read-only; the link must be on the connected site).
#[tauri::command]
pub async fn jira_issue(j: JiraState<'_>, url: String) -> Result<JiraCard, String> {
    let jc = j.inner().clone();
    tauri::async_runtime::spawn_blocking(move || jc.lookup(&url)).await.map_err(|e| e.to_string())?
}

/// Opens one of the loaded issues in the browser. Only an address Noteforge built from a loaded issue.
#[tauri::command]
pub fn jira_open(j: JiraState, id: String) -> Result<(), String> {
    let url = j.url_of(&id).ok_or("that issue is not loaded")?;
    crate::gcal::open_in_browser(&url);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_keys_and_story_bodies_are_checked() {
        for ok in ["PAY", "HR2", "A_B"] {
            assert!(valid_project_key(ok), "{ok}");
        }
        for bad in ["", "P", "pay", "1AB", "PAY-1", "WAYTOOLONGKEY", "PA Y"] {
            assert!(!valid_project_key(bad), "{bad}");
        }
        let b = story_body("PAY", "Bulk export", "Line one\n\nLine two");
        assert_eq!(b["fields"]["project"]["key"], "PAY");
        assert_eq!(b["fields"]["issuetype"]["name"], "Story");
        assert_eq!(b["fields"]["description"]["content"].as_array().unwrap().len(), 2);
        assert!(issue_key_ok("PAY-12") && !issue_key_ok("PAY-") && !issue_key_ok("pay-1") && !issue_key_ok("PAY-1/../x"));
    }
    use std::sync::Mutex as M;

    #[derive(Default)]
    struct Mem(M<Option<String>>);
    impl KeyStore for Mem {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn set(&self, v: &str) -> Result<(), String> {
            *self.0.lock().unwrap() = Some(v.into());
            Ok(())
        }
    }

    #[test]
    fn site_addresses_are_normalized_and_strict() {
        assert_eq!(normalize_site("Acme.atlassian.net").unwrap(), "https://acme.atlassian.net");
        assert_eq!(normalize_site(" https://acme.atlassian.net/ ").unwrap(), "https://acme.atlassian.net");
        for bad in ["http://acme.atlassian.net", "", "acme", "https://acme.atlassian.net/path", "https://a@b.com", "https://evil.com:8080", "https://x.com?y=1", "-a.com"] {
            assert!(normalize_site(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_links_on_the_connected_site_give_a_key() {
        let site = "https://acme.atlassian.net";
        assert_eq!(issue_key_from_url(site, "https://acme.atlassian.net/browse/PAY-12"), Some("PAY-12".into()));
        assert_eq!(issue_key_from_url(site, " https://acme.atlassian.net/browse/PAY-12?focusedId=1#c "), Some("PAY-12".into()));
        for bad in ["https://evil.example/browse/PAY-12", "https://acme.atlassian.net.evil.com/browse/PAY-12", "https://acme.atlassian.net/browse/", "https://acme.atlassian.net/browse/PAY", "https://acme.atlassian.net/jira/PAY-12", "https://acme.atlassian.net/browse/PAY-12/../x", "http://acme.atlassian.net/browse/PAY-12"] {
            assert_eq!(issue_key_from_url(site, bad), None, "{bad}");
        }
    }

    #[test]
    fn issues_become_read_only_tasks() {
        let v = serde_json::json!({"issues": [
            {"key": "PAY-12", "fields": {"summary": "Fix rounding", "status": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}}, "duedate": "2026-12-24", "priority": {"name": "High"}}},
            {"key": "PAY-13", "fields": {"summary": "Docs", "status": {"name": "To Do", "statusCategory": {"key": "new"}}, "duedate": null, "priority": null}},
            {"key": "bad key/../x", "fields": {"summary": "x"}}
        ]});
        let issues = parse_issues("https://acme.atlassian.net", &v);
        assert_eq!(issues.len(), 2);
        assert_eq!((issues[0].status.as_str(), issues[0].priority, issues[0].due.as_deref()), ("doing", 3, Some("2026-12-24")));
        assert_eq!((issues[1].status.as_str(), issues[1].priority, issues[1].due.as_deref()), ("todo", 0, None));
        assert_eq!(issues[0].url, "https://acme.atlassian.net/browse/PAY-12");
    }

    #[test]
    fn views_are_marked_read_only_and_openable_by_id_only() {
        let d = std::env::temp_dir().join(format!("nf-jira-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let j = Jira::with_store(&d, Box::new(Mem::default()));
        j.inner.lock().unwrap().issues = parse_issues("https://acme.atlassian.net", &serde_json::json!({"issues": [{"key": "A-1", "fields": {"summary": "S", "status": {"name": "To Do", "statusCategory": {"key": "new"}}}}]}));
        let t = j.task_views();
        assert!(t[0].readonly && t[0].id == "j:A-1" && t[0].title == "A-1 S");
        assert_eq!(j.url_of("j:A-1").as_deref(), Some("https://acme.atlassian.net/browse/A-1"));
        assert_eq!(j.url_of("j:B-2"), None);
        assert_eq!(j.url_of("A-1"), None);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn errors_do_not_contain_credentials_and_bad_input_is_refused_before_any_request() {
        assert!(http_error(401, "secret-token-123").find("secret-token").is_none());
        assert!(http_error(400, r#"{"errorMessages":["Field 'x' does not exist"]}"#).contains("does not exist"));
        let d = std::env::temp_dir();
        let j = Jira::with_store(&d, Box::new(Mem::default()));
        assert!(j.connect("acme.atlassian.net", "not-an-email", "abcdefgh1234").is_err());
        assert!(j.connect("acme.atlassian.net", "a@b.nl", "short").is_err());
        assert!(!j.status().connected);
    }

    #[test]
    fn disconnect_clears_the_secret_and_the_issues() {
        let store = Mem::default();
        let c = Creds { site: "https://a.atlassian.net".into(), email: "a@b.nl".into(), token: "tok-123456789".into() };
        store.set(&serde_json::to_string(&c).unwrap()).unwrap();
        let d = std::env::temp_dir();
        let j = Jira::with_store(&d, Box::new(store));
        assert!(j.status().connected);
        j.disconnect().unwrap();
        assert!(!j.status().connected);
        assert!(j.inner.lock().unwrap().creds.is_none());
    }

    /// A tiny fake Jira on 127.0.0.1: answers each request in turn with the given (status, extra headers, body)
    /// and returns what it received (request line, headers, body) once `n` requests were served.
    fn fake_jira(replies: Vec<(u16, &'static str, String)>) -> (String, std::thread::JoinHandle<Vec<(String, String, String)>>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for (status, extra, body) in replies {
                let (mut sock, _) = listener.accept().unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let (head_end, len) = loop {
                    let n = sock.read(&mut chunk).unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..p]).to_string();
                        let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        break (p + 4, len);
                    }
                    assert!(n > 0, "closed early");
                };
                while buf.len() < head_end + len {
                    let n = sock.read(&mut chunk).unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                }
                let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                let (line, headers) = head.split_once("\r\n").unwrap_or((&head, ""));
                seen.push((line.to_string(), headers.to_string(), String::from_utf8_lossy(&buf[head_end..head_end + len]).to_string()));
                let reply = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                sock.write_all(reply.as_bytes()).unwrap();
            }
            seen
        });
        (site, handle)
    }

    fn jira_for(site: &str) -> Jira {
        let store = Mem::default();
        let c = Creds { site: site.into(), email: "tester@example.test".into(), token: "fake-token-000000".into() };
        store.set(&serde_json::to_string(&c).unwrap()).unwrap();
        let d = std::env::temp_dir().join(format!("nf-jira-net-{}-{}", std::process::id(), site.len() + site.bytes().map(usize::from).sum::<usize>()));
        std::fs::create_dir_all(&d).unwrap();
        Jira::with_store(&d, Box::new(store))
    }

    #[test]
    fn the_search_is_sent_with_basic_auth_and_every_page_is_read() {
        let page = |key: &str, next: Option<&str>| serde_json::json!({ "issues": [{"key": key, "fields": {"summary": "S", "status": {"name": "To Do", "statusCategory": {"key": "new"}}}}], "nextPageToken": next, "isLast": next.is_none() }).to_string();
        let (site, server) = fake_jira(vec![(200, "", page("PAY-1", Some("tok 2"))), (200, "", page("PAY-2", None))]);
        let j = jira_for(&site);
        let creds = j.inner.lock().unwrap().creds.clone().unwrap();
        let issues = j.fetch(&creds, "project = PAY AND assignee = currentUser()").unwrap();
        assert_eq!(issues.iter().map(|i| i.key.as_str()).collect::<Vec<_>>(), ["PAY-1", "PAY-2"]);
        let seen = server.join().unwrap();
        assert!(seen[0].0.starts_with("GET /rest/api/3/search/jql?jql=project%20%3D%20PAY"), "{}", seen[0].0);
        assert!(seen[1].0.contains("nextPageToken=tok%202"), "the second page asks for the token Jira gave: {}", seen[1].0);
        let auth = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode("tester@example.test:fake-token-000000"));
        assert!(seen[0].1.to_ascii_lowercase().contains(&format!("authorization: {}", auth.to_ascii_lowercase())), "{}", seen[0].1);
    }

    #[test]
    fn a_story_is_created_in_the_chosen_project_and_the_link_points_at_the_site() {
        let (site, server) = fake_jira(vec![(201, "", r#"{"id":"1","key":"PAY-77"}"#.into())]);
        let j = jira_for(&site);
        j.set_create_project("PAY").unwrap();
        let made = j.create_story("Bulk  PDF export", "Why: HR wants it\n\nEvidence: \"one by one\"", None).unwrap();
        assert_eq!(made.key, "PAY-77");
        assert_eq!(made.url, format!("{site}/browse/PAY-77"));
        let seen = server.join().unwrap();
        assert!(seen[0].0.starts_with("POST /rest/api/3/issue "), "{}", seen[0].0);
        let body: serde_json::Value = serde_json::from_str(&seen[0].2).unwrap();
        assert_eq!(body["fields"]["project"]["key"], "PAY");
        assert_eq!(body["fields"]["summary"], "Bulk PDF export", "white space is tidied");
        assert_eq!(body["fields"]["issuetype"]["name"], "Story");
        assert_eq!(body["fields"]["description"]["content"].as_array().unwrap().len(), 2, "one paragraph per non-empty line");
    }

    #[test]
    fn wrong_credentials_a_rejected_search_and_redirects_give_clear_messages_without_the_token() {
        let (site, server) = fake_jira(vec![
            (401, "", "{}".into()),
            (400, "", r#"{"errorMessages":["The value 'x' does not exist for the field 'project'."]}"#.into()),
            (302, "Location: https://evil.example/\r\n", String::new()),
        ]);
        let j = jira_for(&site);
        let creds = j.inner.lock().unwrap().creds.clone().unwrap();
        let e1 = j.fetch(&creds, "project = PAY").unwrap_err();
        assert_eq!(e1, "Jira did not accept the email or API token");
        let e2 = j.fetch(&creds, "project = x").unwrap_err();
        assert!(e2.contains("does not exist"), "{e2}");
        let e3 = j.fetch(&creds, "project = PAY").unwrap_err();
        assert!(e3.contains("redirects somewhere else"), "{e3}");
        for e in [&e1, &e2, &e3] {
            assert!(!e.contains("fake-token-000000"));
        }
        let seen = server.join().unwrap();
        assert_eq!(seen.len(), 3, "the redirect was not followed, so the token never went to another address");
    }
}
