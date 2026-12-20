//! Google Calendar, read-only, straight from this computer to Google (no Noteforge server in between).
//!
//! - Sign-in is the OAuth "installed app" flow with PKCE: your browser opens Google's own page, Google
//!   redirects to a one-shot listener on 127.0.0.1, and Noteforge exchanges the code for tokens. The only scope
//!   is `calendar.events.readonly`. Noteforge never sees your Google password.
//! - The OAuth client (id and secret that YOU create in your own Google Cloud project) and the refresh token
//!   are stored only in the system's secure store (Keychain, Credential Manager, Secret Service), never in a
//!   file. Neither is ever sent to the window.
//! - Events are kept in memory only, with the minimum needed: title, time, Meet link, attendees' names (spelling hints) and company domains (to recognise the customer; never addresses). No
//!   descriptions. They are shown read-only next to your own events.
//! - It also decides when to offer to record: when an event with a Meet link starts, and when another app
//!   starts using the microphone (a call began).

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use chrono::{DateTime, Local, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};
use ts_rs::TS;

use crate::secrets::{KeyStore, OsKeyStore};
use crate::service::EventView;

const SCOPE: &str = "https://www.googleapis.com/auth/calendar.events.readonly";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const EVENTS_URL: &str = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const REFRESH_EVERY: Duration = Duration::from_secs(300);
const PROMPT_LIFETIME: Duration = Duration::from_secs(15 * 60);
const MAX_DAYS_SPAN: i64 = 14;

#[derive(Serialize, Deserialize, Default, Clone)]
struct Creds {
    client_id: String,
    client_secret: String,
    refresh_token: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct Prefs {
    #[serde(default = "yes")]
    prompt_event: bool,
    #[serde(default = "yes")]
    prompt_mic: bool,
    /// Calendar event ids that already produced a prompt (so a restart does not ask twice).
    #[serde(default)]
    prompted: Vec<String>,
    /// Read the calendars on this Mac (macOS), and which ones (identifiers, not secrets).
    #[serde(default)]
    mac_on: bool,
    #[serde(default)]
    mac_calendars: Vec<String>,
}
fn yes() -> bool {
    true
}
impl Default for Prefs {
    fn default() -> Self {
        Prefs { prompt_event: true, prompt_mic: true, prompted: Vec::new(), mac_on: false, mac_calendars: Vec::new() }
    }
}

/// One calendar event, reduced to what the app needs.
#[derive(Clone, Debug)]
pub struct GEvent {
    pub id: String,
    pub title: String,
    pub date: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub meet: Option<String>,
    pub start_ms: i64,
    pub end_ms: i64,
    /// Names of the people on the invitation. Used only as spelling hints for a recording of this meeting.
    pub people: Vec<String>,
    /// Company email domains of the invitation (never the addresses). Used only to recognise the customer of a recording.
    pub domains: Vec<String>,
    /// Attendee addresses, kept in memory only (like the rest of the event) to recognise an individual customer; never saved, shown or sent.
    pub emails: Vec<String>,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MeetPrompt {
    /// "event" (a calendar event with a Meet link started) or "call" (another app began using the microphone).
    pub kind: String,
    pub title: String,
    pub event_id: Option<String>,
    pub meet_url: Option<String>,
    /// The customer from your list this looks like (from the title and the attendees' company domains), if any.
    pub customer: Option<String>,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct GcalStatus {
    /// The OAuth client id and secret are saved.
    pub configured: bool,
    pub connected: bool,
    pub connecting: bool,
    #[ts(type = "number")]
    pub synced_ms: u64,
    pub events: u32,
    pub error: Option<String>,
    pub prompt_event: bool,
    pub prompt_mic: bool,
    /// Detecting another app using the microphone works on this system.
    pub mic_supported: bool,
    /// Connected with the secret iCal address (no Google sign-in).
    pub ical: bool,
    /// This Mac's own calendars can be read (macOS 14 or later).
    pub mac_supported: bool,
    pub mac_on: bool,
    /// "granted", "denied", "restricted", "undetermined" or "unknown".
    pub mac_access: String,
    pub mac_calendars: Vec<MacCalView>,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MacCalView {
    pub id: String,
    pub title: String,
    pub account: String,
    pub selected: bool,
}

#[derive(Default)]
struct Inner {
    creds: Option<Creds>,
    ical: Option<String>,
    mac_cals: Vec<crate::maccal::MacCal>,
    access: Option<(String, Instant)>,
    events: Vec<GEvent>,
    synced: Option<Instant>,
    synced_ms: u64,
    error: Option<String>,
    prefs: Prefs,
    prompt: Option<(MeetPrompt, Instant)>,
    connecting: bool,
    refresh_now: bool,
    mic_since: Option<Instant>,
    mic_quiet_since: Option<Instant>,
    mic_prompted: bool,
    snoozed_until: Option<Instant>,
}

/// A store that keeps nothing (tests that need no secret address).
#[cfg(test)]
struct NoStore;
#[cfg(test)]
impl KeyStore for NoStore {
    fn get(&self) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn set(&self, _: &str) -> Result<(), String> {
        Ok(())
    }
}

pub struct Gcal {
    dir: PathBuf,
    store: Box<dyn KeyStore>,
    /// The secret iCal address (it works like a password, so it lives in the keychain like the OAuth values).
    ical_store: Box<dyn KeyStore>,
    inner: Mutex<Inner>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ---- small helpers -------------------------------------------------------------------------------------

pub(crate) fn pct(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}

fn unpct(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn random_b64(n: usize) -> Result<String, String> {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).map_err(|e| format!("no secure random numbers: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().https_only(true).http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into()
}

/// The query string of the first line of an HTTP request (`GET /?a=b HTTP/1.1`), as pairs.
fn query_of(request_line: &str) -> Vec<(String, String)> {
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let q = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    q.split('&').filter(|p| !p.is_empty()).map(|p| p.split_once('=').map(|(k, v)| (unpct(k), unpct(v))).unwrap_or((unpct(p), String::new()))).collect()
}

/// Only these hosts may be opened from the window.
pub fn allowed_external(url: &str) -> bool {
    url.strip_prefix("https://").and_then(|r| r.split(['/', '?', '#']).next()).is_some_and(|host| ["meet.google.com", "calendar.google.com", "console.cloud.google.com", "zoom.us", "teams.microsoft.com", "teams.live.com"].contains(&host) || host.ends_with(".zoom.us"))
}

pub fn open_in_browser(url: &str) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
}

/// The address of an online meeting in some text: Google Meet, Zoom or Microsoft Teams. Nothing else is taken
/// (so a random link in an event description is never shown as a "Join" button).
pub fn meet_link(text: &str) -> Option<String> {
    let mut from = 0;
    while let Some(i) = text[from..].find("https://") {
        let start = from + i;
        let rest = &text[start..];
        let end = rest.find(|c: char| c.is_whitespace() || matches!(c, '"' | '<' | '>' | ')' | '\\' | '\'' | ',')).unwrap_or(rest.len());
        if let Some(url) = call_url(&rest[..end]) {
            return Some(url);
        }
        from = start + "https://".len();
    }
    None
}

fn call_url(url: &str) -> Option<String> {
    let after = url.strip_prefix("https://")?;
    let (host, path) = after.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((after, String::new()));
    let host = host.to_ascii_lowercase();
    let no_frag = path.split('#').next().unwrap_or("");
    let route = no_frag.split('?').next().unwrap_or("");
    let plain = |s: &str| s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if host == "meet.google.com" {
        let code = route.trim_start_matches('/');
        return (!code.is_empty() && code.len() <= 40 && plain(code)).then(|| format!("https://meet.google.com/{code}"));
    }
    let zoom = host == "zoom.us" || host.ends_with(".zoom.us");
    let teams = host == "teams.microsoft.com" && (route.starts_with("/l/meetup-join/") || route.starts_with("/meet/"));
    let teams_live = host == "teams.live.com" && route.starts_with("/meet/");
    let zoom_ok = zoom && (route.starts_with("/j/") || route.starts_with("/my/") || route.starts_with("/wc/join/"));
    if (zoom_ok || teams || teams_live) && url.len() <= 400 && !host.contains(['@', ':']) {
        return Some(format!("https://{host}{no_frag}"));
    }
    None
}

/// Downloads the secret iCal address and reads the events from two weeks ago to three months ahead.
fn fetch_ical(url: &str) -> Result<Vec<GEvent>, String> {
    // No redirects: the address is a secret and must only go to Google.
    let a: ureq::Agent = ureq::Agent::config_builder().https_only(true).max_redirects(0).http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
    let mut r = a.get(url).call().map_err(|_| "cannot reach Google".to_string())?;
    let status = r.status().as_u16();
    if status != 200 {
        return Err(if status == 404 || status == 403 || (300..400).contains(&status) { "Google did not accept that address. Copy the secret address again (it may have been reset)".into() } else { format!("Google answered with HTTP {status}") });
    }
    let body = r.body_mut().with_config().limit(20 * 1024 * 1024).read_to_string().map_err(|_| "the calendar file is too large or unreadable".to_string())?;
    let now = chrono::Utc::now();
    crate::ical::parse_ics(&body, now - chrono::Duration::days(14), now + chrono::Duration::days(90))
}

// ---- Google's API --------------------------------------------------------------------------------------

#[derive(Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

fn token_request(form: &[(&str, &str)]) -> Result<TokenReply, String> {
    let mut resp = agent().post(TOKEN_URL).send_form(form.iter().map(|(k, v)| (*k, *v))).map_err(|e| format!("cannot reach Google: {e}"))?;
    let body = resp.body_mut().read_to_string().map_err(|e| e.to_string())?;
    let r: TokenReply = serde_json::from_str(&body).map_err(|_| "Google sent an unexpected reply".to_string())?;
    if let Some(e) = &r.error {
        return Err(match e.as_str() {
            "invalid_grant" => "Google access was ended or expired. Connect again.".into(),
            "invalid_client" | "unauthorized_client" => "Google does not accept this client id or secret. Check them in Google Cloud Console.".into(),
            other => format!("Google refused: {other} {}", r.error_description.clone().unwrap_or_default()),
        });
    }
    Ok(r)
}

/// Names for spelling hints: real-looking names only (no addresses), at most 30, each short.
pub(crate) fn people_of<'a>(names: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names {
        let n: String = n.trim().chars().take(60).collect();
        if !n.is_empty() && !n.contains('@') && !out.contains(&n) && out.len() < 30 {
            out.push(n);
        }
    }
    out
}

/// The company email domains of the attendees (at most 30, no repeats, no mail providers). The addresses themselves are not kept.
pub(crate) fn domains_of<'a>(addresses: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for a in addresses {
        if let Some(d) = crate::customers::company_domain(a) {
            if !out.contains(&d) && out.len() < 30 {
                out.push(d);
            }
        }
    }
    out
}

/// The attendees' email addresses (at most 30, no repeats), for matching individual customers on this computer only.
pub(crate) fn emails_of<'a>(addresses: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for a in addresses {
        if let Some(e) = crate::customers::address(a) {
            if !out.contains(&e) && out.len() < 30 {
                out.push(e);
            }
        }
    }
    out
}

/// What Google's sign-in error codes mean, in plain words (work accounts hit these most).
fn sign_in_error(code: &str) -> String {
    match code {
        "access_denied" => "access was not allowed. With a work account, your Google Workspace administrator may have to approve this app (or you must be a test user of it)".into(),
        "admin_policy_enforced" | "org_internal" => "your Google Workspace administrator does not allow this app. Ask them to allow your OAuth client, or create it inside your company's Google Cloud project".into(),
        other => format!("Google returned: {}", other.chars().take(60).collect::<String>()),
    }
}

fn parse_events(json: &str) -> Result<(Vec<GEvent>, Option<String>, Option<String>), String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| "Google sent an unexpected reply".to_string())?;
    if let Some(e) = v.get("error") {
        let msg = e.get("message").and_then(|m| m.as_str()).unwrap_or("the Calendar API refused");
        return Err(format!("Google Calendar: {msg}"));
    }
    let mut out = Vec::new();
    for it in v.get("items").and_then(|i| i.as_array()).into_iter().flatten() {
        if it.get("status").and_then(|s| s.as_str()) == Some("cancelled") {
            continue;
        }
        // Workspace "working location" entries (Home, Office) are not meetings
        if it.get("eventType").and_then(|s| s.as_str()) == Some("workingLocation") {
            continue;
        }
        // an event you declined is not on your calendar
        if it.get("attendees").and_then(|a| a.as_array()).is_some_and(|a| a.iter().any(|x| x.get("self").and_then(|s| s.as_bool()) == Some(true) && x.get("responseStatus").and_then(|s| s.as_str()) == Some("declined"))) {
            continue;
        }
        let id = it.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let title = it.get("summary").and_then(|s| s.as_str()).unwrap_or("(no title)").chars().take(200).collect::<String>();
        let meet = it
            .get("hangoutLink")
            .and_then(|s| s.as_str())
            .and_then(meet_link)
            .or_else(|| it.pointer("/conferenceData/entryPoints").and_then(|e| e.as_array()).and_then(|a| a.iter().filter_map(|p| p.get("uri").and_then(|u| u.as_str())).find_map(meet_link)))
            .or_else(|| it.get("location").and_then(|s| s.as_str()).and_then(meet_link));
        let people = people_of(it.get("attendees").and_then(|a| a.as_array()).into_iter().flatten().filter_map(|a| a.get("displayName").and_then(|n| n.as_str())));
        let domains = domains_of(it.get("attendees").and_then(|a| a.as_array()).into_iter().flatten().filter(|a| a.get("self").and_then(|s| s.as_bool()) != Some(true) && a.get("resource").and_then(|s| s.as_bool()) != Some(true)).filter_map(|a| a.get("email").and_then(|n| n.as_str())));
        let emails = emails_of(it.get("attendees").and_then(|a| a.as_array()).into_iter().flatten().filter(|a| a.get("self").and_then(|s| s.as_bool()) != Some(true) && a.get("resource").and_then(|s| s.as_bool()) != Some(true)).filter_map(|a| a.get("email").and_then(|n| n.as_str())));
        out.extend(expand(&id, &title, meet.as_deref(), it.get("start"), it.get("end")).into_iter().map(|e| GEvent { people: people.clone(), domains: domains.clone(), emails: emails.clone(), ..e }));
    }
    let next = v.get("nextPageToken").and_then(|s| s.as_str()).map(String::from);
    let cal = v.get("summary").and_then(|s| s.as_str()).map(String::from);
    Ok((out, next, cal))
}

/// One Google event becomes one entry per day it covers (the app's events are single-day).
pub(crate) fn expand(id: &str, title: &str, meet: Option<&str>, start: Option<&serde_json::Value>, end: Option<&serde_json::Value>) -> Vec<GEvent> {
    let (Some(start), Some(end)) = (start, end) else { return vec![] };
    if let (Some(s), Some(e)) = (start.get("dateTime").and_then(|v| v.as_str()), end.get("dateTime").and_then(|v| v.as_str())) {
        let (Ok(s), Ok(e)) = (DateTime::parse_from_rfc3339(s), DateTime::parse_from_rfc3339(e)) else { return vec![] };
        let (sl, el) = (s.with_timezone(&Local), e.with_timezone(&Local));
        let end_label = if el.date_naive() == sl.date_naive() { el.format("%H:%M").to_string() } else { "23:59".into() };
        return vec![GEvent { id: id.into(), title: title.into(), date: sl.format("%Y-%m-%d").to_string(), start: Some(sl.format("%H:%M").to_string()), end: Some(end_label), meet: meet.map(String::from), start_ms: s.timestamp_millis(), end_ms: e.timestamp_millis(), people: vec![], domains: vec![], emails: vec![] }];
    }
    let (Some(s), Some(e)) = (start.get("date").and_then(|v| v.as_str()), end.get("date").and_then(|v| v.as_str())) else { return vec![] };
    let (Ok(s), Ok(e)) = (NaiveDate::parse_from_str(s, "%Y-%m-%d"), NaiveDate::parse_from_str(e, "%Y-%m-%d")) else { return vec![] };
    let mut out = Vec::new();
    let mut d = s;
    while d < e && (d - s).num_days() < MAX_DAYS_SPAN {
        let ms = Local.from_local_datetime(&d.and_hms_opt(0, 0, 0).unwrap()).earliest().map(|t| t.timestamp_millis()).unwrap_or(0);
        out.push(GEvent { id: if d == s { id.into() } else { format!("{id}:{d}") }, title: title.into(), date: d.format("%Y-%m-%d").to_string(), start: None, end: None, meet: meet.map(String::from), start_ms: ms, end_ms: ms + 86_400_000, people: vec![], domains: vec![], emails: vec![] });
        d = d.succ_opt().unwrap();
    }
    out
}

// ---- the state -----------------------------------------------------------------------------------------

impl Gcal {
    pub fn open(dir: &Path) -> Gcal {
        Gcal::with_stores(dir, Box::new(OsKeyStore::with_account("google-oauth")), Box::new(OsKeyStore::with_account("google-ical")))
    }

    #[cfg(test)]
    pub fn with_store(dir: &Path, store: Box<dyn KeyStore>) -> Gcal {
        Gcal::with_stores(dir, store, Box::new(NoStore))
    }

    pub fn with_stores(dir: &Path, store: Box<dyn KeyStore>, ical_store: Box<dyn KeyStore>) -> Gcal {
        let mut inner = Inner::default();
        inner.prefs = std::fs::read(dir.join("gcal.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        inner.creds = store.get().ok().flatten().and_then(|s| serde_json::from_str::<Creds>(&s).ok()).filter(|c| !c.client_id.is_empty());
        inner.ical = ical_store.get().ok().flatten().filter(|u| crate::ical::valid_address(u).is_ok());
        Gcal { dir: dir.to_path_buf(), store, ical_store, inner: Mutex::new(inner) }
    }

    fn save_prefs(&self, i: &Inner) {
        if let Ok(b) = serde_json::to_vec_pretty(&i.prefs) {
            let tmp = self.dir.join("gcal.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("gcal.json"));
            }
        }
    }

    fn save_creds(&self, c: &Creds) -> Result<(), String> {
        self.store.set(&serde_json::to_string(c).map_err(|e| e.to_string())?)
    }

    pub fn status(&self) -> GcalStatus {
        let i = self.inner.lock().unwrap();
        GcalStatus {
            configured: i.creds.as_ref().is_some_and(|c| !c.client_secret.is_empty()),
            connected: i.ical.is_some() || i.creds.as_ref().is_some_and(|c| !c.refresh_token.is_empty()),
            ical: i.ical.is_some(),
            mac_supported: crate::maccal::supported(),
            mac_on: i.prefs.mac_on,
            mac_access: crate::maccal::access().to_string(),
            mac_calendars: i.mac_cals.iter().map(|c| MacCalView { id: c.id.clone(), title: c.title.clone(), account: c.account.clone(), selected: i.prefs.mac_calendars.contains(&c.id) }).collect(),
            connecting: i.connecting,
            synced_ms: i.synced_ms,
            events: i.events.len() as u32,
            error: i.error.clone(),
            prompt_event: i.prefs.prompt_event,
            prompt_mic: i.prefs.prompt_mic,
            mic_supported: crate::callwatch::supported(),
        }
    }

    pub fn save_client(&self, client_id: &str, client_secret: &str) -> Result<(), String> {
        let (id, secret) = (client_id.trim(), client_secret.trim());
        if !id.ends_with(".apps.googleusercontent.com") || id.len() > 200 || id.contains(char::is_whitespace) {
            return Err("the client id looks like 1234567890-abc….apps.googleusercontent.com".into());
        }
        if secret.len() < 8 || secret.len() > 200 || secret.contains(char::is_whitespace) {
            return Err("that client secret does not look right".into());
        }
        let c = Creds { client_id: id.into(), client_secret: secret.into(), refresh_token: String::new() };
        self.save_creds(&c)?;
        let mut i = self.inner.lock().unwrap();
        i.creds = Some(c);
        i.access = None;
        i.events.clear();
        i.error = None;
        Ok(())
    }

    pub fn set_prompts(&self, on_event: bool, on_mic: bool) {
        let mut i = self.inner.lock().unwrap();
        i.prefs.prompt_event = on_event;
        i.prefs.prompt_mic = on_mic;
        self.save_prefs(&i);
    }

    /// Signs in through the browser. Blocks until the person finishes (or three minutes pass).
    pub fn connect(&self) -> Result<(), String> {
        let creds = {
            let mut i = self.inner.lock().unwrap();
            if i.connecting {
                return Err("sign-in is already in progress".into());
            }
            let c = i.creds.clone().filter(|c| !c.client_secret.is_empty()).ok_or("save the client id and secret first")?;
            i.connecting = true;
            i.error = None;
            c
        };
        let result = self.run_sign_in(&creds);
        let mut i = self.inner.lock().unwrap();
        i.connecting = false;
        match result {
            Ok(refresh) => {
                let c = Creds { refresh_token: refresh, ..creds };
                self.save_creds(&c)?;
                i.creds = Some(c);
                i.refresh_now = true;
                Ok(())
            }
            Err(e) => {
                i.error = Some(e.clone());
                Err(e)
            }
        }
    }

    fn run_sign_in(&self, c: &Creds) -> Result<String, String> {
        let verifier = random_b64(48)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let state = random_b64(24)?;
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("cannot listen for Google's answer: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect = format!("http://127.0.0.1:{port}");
        let url = format!(
            "{AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={challenge}&code_challenge_method=S256&state={state}&access_type=offline&prompt=consent",
            pct(&c.client_id),
            pct(&redirect),
            pct(SCOPE)
        );
        open_in_browser(&url);
        let code = wait_for_code(&listener, &state)?;
        let r = token_request(&[("client_id", &c.client_id), ("client_secret", &c.client_secret), ("code", &code), ("code_verifier", &verifier), ("grant_type", "authorization_code"), ("redirect_uri", &redirect)])?;
        let mut i = self.inner.lock().unwrap();
        if let Some(a) = r.access_token {
            i.access = Some((a, Instant::now() + Duration::from_secs(r.expires_in.unwrap_or(3000).saturating_sub(60))));
        }
        r.refresh_token.ok_or_else(|| "Google did not return a refresh token. Remove Noteforge's access at myaccount.google.com/permissions and connect again.".to_string())
    }

    /// Signs out: asks Google to revoke the token, and forgets the token (the client id and secret stay saved).
    /// Checks the secret address by reading it, then keeps it in the keychain.
    pub fn save_ical(&self, url: &str) -> Result<(), String> {
        let url = crate::ical::valid_address(url)?;
        fetch_ical(&url)?;
        self.ical_store.set(&url)?;
        let mut i = self.inner.lock().unwrap();
        i.ical = Some(url);
        i.error = None;
        i.refresh_now = true;
        Ok(())
    }

    pub fn disconnect(&self) -> Result<(), String> {
        if self.inner.lock().unwrap().ical.is_some() {
            self.ical_store.set("")?;
            self.inner.lock().unwrap().ical = None;
        }
        let creds = self.inner.lock().unwrap().creds.clone();
        if let Some(c) = creds.filter(|c| !c.refresh_token.is_empty()) {
            let _ = agent().post(REVOKE_URL).send_form([("token", c.refresh_token.as_str())]); // best effort
            self.save_creds(&Creds { refresh_token: String::new(), ..c.clone() })?;
            let mut i = self.inner.lock().unwrap();
            i.creds = Some(Creds { refresh_token: String::new(), ..c });
        }
        let mut i = self.inner.lock().unwrap();
        i.access = None;
        i.events.clear();
        i.synced = None;
        i.prompt = None;
        Ok(())
    }

    fn access_token(&self) -> Result<String, String> {
        let creds = {
            let i = self.inner.lock().unwrap();
            if let Some((t, until)) = &i.access {
                if Instant::now() < *until {
                    return Ok(t.clone());
                }
            }
            i.creds.clone().filter(|c| !c.refresh_token.is_empty()).ok_or("not connected to Google")?
        };
        let r = token_request(&[("client_id", &creds.client_id), ("client_secret", &creds.client_secret), ("refresh_token", &creds.refresh_token), ("grant_type", "refresh_token")]).inspect_err(|e| {
            if e.contains("Connect again") {
                let _ = self.save_creds(&Creds { refresh_token: String::new(), ..creds.clone() });
                let mut i = self.inner.lock().unwrap();
                i.creds = Some(Creds { refresh_token: String::new(), ..creds.clone() });
            }
        })?;
        let t = r.access_token.ok_or("Google did not return an access token")?;
        self.inner.lock().unwrap().access = Some((t.clone(), Instant::now() + Duration::from_secs(r.expires_in.unwrap_or(3000).saturating_sub(60))));
        Ok(t)
    }

    /// Loads the events from two weeks ago to three months ahead.
    pub fn refresh(&self) -> Result<usize, String> {
        let (remote, mac_on, mac_ids) = {
            let i = self.inner.lock().unwrap();
            (i.ical.is_some() || i.creds.as_ref().is_some_and(|c| !c.refresh_token.is_empty()), i.prefs.mac_on, i.prefs.mac_calendars.clone())
        };
        let mut all = if remote { self.fetch_remote()? } else { Vec::new() };
        if mac_on {
            let now = chrono::Utc::now().timestamp_millis();
            let mine = crate::maccal::events(&mac_ids, now - 14 * 86_400_000, now + 90 * 86_400_000);
            // the same meeting from Google and from this Mac's calendar is shown once
            let seen: std::collections::HashSet<(String, i64)> = all.iter().map(|e| (e.title.clone(), e.start_ms)).collect();
            all.extend(mine.into_iter().filter(|e| !seen.contains(&(e.title.clone(), e.start_ms))));
            all.sort_by_key(|e| e.start_ms);
        }
        let n = all.len();
        let mut i = self.inner.lock().unwrap();
        i.events = all;
        i.synced = Some(Instant::now());
        i.synced_ms = now_ms();
        i.error = None;
        Ok(n)
    }

    /// Turns reading this Mac's calendars on or off. Turning on asks the system for permission (this blocks
    /// while the prompt is open); the first time, every calendar is selected.
    pub fn mac_enable(&self, on: bool) -> Result<(), String> {
        if on {
            if !crate::maccal::supported() {
                return Err("reading this Mac's calendars needs macOS 14 or later".into());
            }
            match crate::maccal::request_access() {
                "granted" => {}
                "restricted" => return Err("calendar access is blocked on this Mac by a policy".into()),
                _ => return Err("Noteforge is not allowed to read your calendars. Allow it in System Settings > Privacy & Security > Calendars".into()),
            }
        }
        let cals = if on { crate::maccal::calendars() } else { Vec::new() };
        let mut i = self.inner.lock().unwrap();
        i.prefs.mac_on = on;
        if on && i.prefs.mac_calendars.is_empty() {
            i.prefs.mac_calendars = cals.iter().map(|c| c.id.clone()).collect();
        }
        i.mac_cals = cals;
        if !on {
            i.events.clear();
            i.synced = None;
        }
        i.refresh_now = true;
        self.save_prefs(&i);
        Ok(())
    }

    /// Chooses which of this Mac's calendars are shown.
    pub fn mac_select(&self, ids: Vec<String>) {
        let known: Vec<String> = crate::maccal::calendars().into_iter().map(|c| c.id).collect();
        let mut i = self.inner.lock().unwrap();
        i.prefs.mac_calendars = ids.into_iter().filter(|x| known.contains(x)).collect();
        i.refresh_now = true;
        self.save_prefs(&i);
    }

    /// Reloads the list of this Mac's calendars (shown when Settings opens).
    pub fn mac_reload(&self) {
        let cals = if self.inner.lock().unwrap().prefs.mac_on { crate::maccal::calendars() } else { Vec::new() };
        self.inner.lock().unwrap().mac_cals = cals;
    }

    fn fetch_remote(&self) -> Result<Vec<GEvent>, String> {
        let ical = self.inner.lock().unwrap().ical.clone();
        if let Some(url) = ical {
            return fetch_ical(&url);
        }
        let token = self.access_token()?;
        let now = chrono::Utc::now();
        let min = (now - chrono::Duration::days(14)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let max = (now + chrono::Duration::days(90)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let mut all = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..6 {
            // `fields` keeps the answer to what the app uses: no attendees' addresses, no descriptions
            let mut url = format!(
                "{EVENTS_URL}?singleEvents=true&orderBy=startTime&maxResults=500&timeMin={}&timeMax={}&fields={}",
                pct(&min),
                pct(&max),
                pct("summary,nextPageToken,items(id,summary,status,eventType,start,end,hangoutLink,location,conferenceData/entryPoints(uri),attendees(self,resource,responseStatus,displayName,email))")
            );
            if let Some(p) = &page {
                url.push_str(&format!("&pageToken={}", pct(p)));
            }
            let mut resp = agent().get(&url).header("Authorization", &format!("Bearer {token}")).call().map_err(|e| format!("cannot reach Google: {e}"))?;
            let status = resp.status().as_u16();
            let body = resp.body_mut().read_to_string().map_err(|e| e.to_string())?;
            if status == 401 {
                self.inner.lock().unwrap().access = None;
                return Err("Google rejected the access; it will retry".into());
            }
            let (events, next, _cal) = parse_events(&body)?;
            all.extend(events);
            page = next;
            if page.is_none() {
                break;
            }
        }
        Ok(all)
    }

    /// A number that changes when the list of events changes (so the window knows to reload).
    pub fn fingerprint(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        for e in &self.inner.lock().unwrap().events {
            (&e.id, &e.title, e.start_ms, e.end_ms).hash(&mut h);
        }
        h.finish()
    }

    /// The Google events as read-only calendar entries (ids start with `g:`).
    pub fn event_views(&self) -> Vec<EventView> {
        self.inner.lock().unwrap().events.iter().map(|e| EventView {
            id: format!("g:{}", e.id),
            title: e.title.clone(),
            notes: e.meet.as_ref().map(|m| format!("Meeting link: {m}")).unwrap_or_default(),
            date: e.date.clone(),
            start: e.start.clone(),
            end: e.end.clone(),
            book: None,
            tags: vec![],
            done: false,
            readonly: true,
            link: e.meet.clone(),
        }).collect()
    }

    pub fn event(&self, view_id: &str) -> Option<GEvent> {
        let id = view_id.strip_prefix("g:")?;
        self.inner.lock().unwrap().events.iter().find(|e| e.id == id).cloned()
    }

    pub fn prompt(&self) -> Option<MeetPrompt> {
        let mut i = self.inner.lock().unwrap();
        if i.prompt.as_ref().is_some_and(|(_, at)| at.elapsed() > PROMPT_LIFETIME) {
            i.prompt = None;
        }
        i.prompt.as_ref().map(|(p, _)| p.clone())
    }

    /// "Not now": the prompt goes away and the same trigger stays quiet for a while.
    pub fn dismiss_prompt(&self) {
        let mut i = self.inner.lock().unwrap();
        i.prompt = None;
        i.snoozed_until = Some(Instant::now() + Duration::from_secs(600));
    }

    /// Names a call that has no calendar event after the meeting app that is running ("Zoom call").
    pub fn name_prompt(&self, name: &str) {
        if let Some((p, _)) = self.inner.lock().unwrap().prompt.as_mut() {
            if p.title.is_empty() {
                p.title = format!("{name} call");
            }
        }
    }

    pub fn clear_prompt(&self) {
        self.inner.lock().unwrap().prompt = None;
    }

    pub fn force_refresh(&self) {
        self.inner.lock().unwrap().refresh_now = true;
    }

    /// What is on right now: an event whose time contains `now`, preferring one with a Meet link.
    fn current_event(events: &[GEvent], now: i64) -> Option<&GEvent> {
        let on: Vec<&GEvent> = events.iter().filter(|e| e.start.is_some() && e.start_ms - 5 * 60_000 <= now && now <= e.end_ms).collect();
        on.iter().find(|e| e.meet.is_some()).or(on.first()).copied()
    }

    /// One step of the watcher: refresh when due, and decide whether to offer to record. Returns a new prompt.
    pub fn tick(&self, recording: bool, mic_in_use: Option<bool>) -> Option<MeetPrompt> {
        let due = {
            let i = self.inner.lock().unwrap();
            (i.prefs.mac_on || i.ical.is_some() || i.creds.as_ref().is_some_and(|c| !c.refresh_token.is_empty())) && (i.refresh_now || i.synced.is_none_or(|t| t.elapsed() > if i.prefs.mac_on { Duration::from_secs(60) } else { REFRESH_EVERY }))
        };
        if due {
            self.inner.lock().unwrap().refresh_now = false;
            if let Err(e) = self.refresh() {
                let mut i = self.inner.lock().unwrap();
                i.synced = Some(Instant::now()); // do not hammer Google while it is failing
                i.error = Some(e);
            }
        }
        let mut i = self.inner.lock().unwrap();
        if recording {
            i.prompt = None;
            i.mic_since = None;
            return None;
        }
        let now = chrono::Utc::now().timestamp_millis();
        if i.snoozed_until.is_some_and(|t| Instant::now() < t) {
            return None;
        }
        // 1. an event with a Meet link just started
        if i.prefs.prompt_event && i.prompt.is_none() {
            let hit = i.events.iter().find(|e| e.meet.is_some() && e.start.is_some() && now >= e.start_ms && now <= e.start_ms + 10 * 60_000 && now <= e.end_ms && !i.prefs.prompted.contains(&e.id)).cloned();
            if let Some(e) = hit {
                i.prefs.prompted.push(e.id.clone());
                let keep = i.prefs.prompted.len().saturating_sub(200);
                i.prefs.prompted.drain(..keep);
                self.save_prefs(&i);
                let p = MeetPrompt { kind: "event".into(), title: e.title.clone(), event_id: Some(format!("g:{}", e.id)), meet_url: e.meet.clone(), customer: None };
                i.prompt = Some((p.clone(), Instant::now()));
                return Some(p);
            }
        }
        // 2. another app started using the microphone (a call began)
        if let Some(active) = mic_in_use {
            if active {
                i.mic_quiet_since = None;
                let since = *i.mic_since.get_or_insert_with(Instant::now);
                if i.prefs.prompt_mic && !i.mic_prompted && i.prompt.is_none() && since.elapsed() >= Duration::from_secs(5) {
                    i.mic_prompted = true;
                    let cur = Self::current_event(&i.events, now).cloned();
                    let p = MeetPrompt { kind: "call".into(), title: cur.as_ref().map(|e| e.title.clone()).unwrap_or_default(), event_id: cur.as_ref().map(|e| format!("g:{}", e.id)), meet_url: cur.and_then(|e| e.meet), customer: None };
                    i.prompt = Some((p.clone(), Instant::now()));
                    return Some(p);
                }
            } else {
                i.mic_since = None;
                let q = *i.mic_quiet_since.get_or_insert_with(Instant::now);
                if q.elapsed() >= Duration::from_secs(30) {
                    i.mic_prompted = false; // the call is over; the next one may ask again
                }
            }
        }
        None
    }
}

/// Waits for Google's redirect on the loopback listener and returns the authorization code.
fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let end = Instant::now() + Duration::from_secs(180);
    while Instant::now() < end {
        let (mut s, _) = match listener.accept() {
            Ok(x) => x,
            Err(_) => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
        let line = read_request_line(&mut s);
        let q = query_of(&line);
        let get = |k: &str| q.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
        let reply = |s: &mut TcpStream, ok: bool| {
            let msg = if ok { "Noteforge is connected to Google Calendar. You can close this tab." } else { "Nothing was connected. You can close this tab and try again in Noteforge." };
            let body = format!("<!doctype html><meta charset=utf-8><title>Noteforge</title><body style=\"font-family:system-ui;margin:3rem\"><h2>Noteforge</h2><p>{msg}</p>");
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n{body}", body.len());
        };
        if get("state").is_none() && get("error").is_none() {
            reply(&mut s, false); // a stray request (favicon, a scanner): keep waiting
            continue;
        }
        if get("state").as_deref() != Some(state) {
            reply(&mut s, false);
            return Err("the answer did not match this sign-in; nothing was connected".into());
        }
        if let Some(e) = get("error") {
            reply(&mut s, false);
            return Err(sign_in_error(&e));
        }
        return match get("code") {
            Some(c) if !c.is_empty() => {
                reply(&mut s, true);
                Ok(c)
            }
            _ => {
                reply(&mut s, false);
                Err("Google did not return a code".into())
            }
        };
    }
    Err("sign-in timed out".into())
}

fn read_request_line(s: &mut TcpStream) -> String {
    let mut buf = [0u8; 4096];
    let n = s.read(&mut buf).unwrap_or(0);
    String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string()
}

/// The watcher: every few seconds, refresh the calendar when due and offer to record when a call starts.
pub fn spawn_watcher(app: tauri::AppHandle) {
    let mut loaded = false;
    let mut was_wanted = false;
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(3));
        let Some(g) = app.try_state::<Arc<Gcal>>() else { continue };
        if !loaded {
            loaded = true;
            g.mac_reload(); // the list of this Mac's calendars, once at start
        }
        let recording = app.try_state::<crate::meetapp::MeetState>().is_none_or(|m| m.is_busy());
        let before = g.fingerprint();
        let prompt = g.tick(recording, crate::callwatch::input_in_use());
        if g.fingerprint() != before {
            let _ = app.emit("data-changed", ()); // the events changed: the window reloads its lists
        }
        let prompt = prompt.map(|mut p| {
            if p.kind == "call" && p.title.is_empty() {
                if let Some(name) = crate::callwatch::meeting_app() {
                    g.name_prompt(name);
                    p.title = format!("{name} call");
                }
            }
            p
        });
        if let Some(p) = prompt {
            notify(&app, &p);
            let _ = app.emit("meet-prompt", ());
        }
        // The floating widget: shown when a question is waiting or a meeting is going on.
        let wanted = g.prompt().is_some() || app.try_state::<crate::meetapp::MeetState>().is_some_and(|m| m.is_busy());
        crate::widget::sync(&app, wanted, was_wanted);
        was_wanted = wanted;
    });
}

fn notify(app: &tauri::AppHandle, p: &MeetPrompt) {
    use tauri_plugin_notification::NotificationExt;
    let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if focused {
        return; // the window shows the question itself
    }
    let (title, body) = match p.kind.as_str() {
        "event" => (format!("{} is starting", p.title), "Open Noteforge to record this meeting.".to_string()),
        _ if p.title.is_empty() => ("A call started".to_string(), "Open Noteforge to record it.".to_string()),
        _ => (format!("A call started: {}", p.title), "Open Noteforge to record it.".to_string()),
    };
    let _ = app.notification().builder().title(title).body(body).show();
}

// ---- commands ------------------------------------------------------------------------------------------

pub type GcalState<'a> = tauri::State<'a, Arc<Gcal>>;

#[tauri::command]
pub fn gcal_status(g: GcalState) -> GcalStatus {
    g.status()
}

/// Saves the OAuth client you created in Google Cloud Console. Both values go to the system's secure store.
#[tauri::command]
pub fn gcal_save_client(g: GcalState, client_id: String, client_secret: String) -> Result<GcalStatus, String> {
    g.save_client(&client_id, &client_secret)?;
    Ok(g.status())
}

/// Opens Google's sign-in in the browser and waits for the answer.
#[tauri::command]
pub async fn gcal_connect(app: tauri::AppHandle, g: GcalState<'_>) -> Result<GcalStatus, String> {
    let gc = g.inner().clone();
    let gc2 = gc.clone();
    tauri::async_runtime::spawn_blocking(move || gc2.connect()).await.map_err(|e| e.to_string())??;
    let _ = gc.refresh();
    let _ = app.emit("data-changed", ());
    Ok(gc.status())
}

/// Connects with the secret iCal address instead of a Google sign-in.
#[tauri::command]
pub async fn gcal_save_ical(app: tauri::AppHandle, g: GcalState<'_>, url: String) -> Result<GcalStatus, String> {
    let gc = g.inner().clone();
    let gc2 = gc.clone();
    tauri::async_runtime::spawn_blocking(move || gc2.save_ical(&url)).await.map_err(|e| e.to_string())??;
    let _ = app.emit("data-changed", ());
    Ok(gc.status())
}

/// Turns reading this Mac's own calendars on or off (macOS asks for permission the first time).
#[tauri::command]
pub async fn gcal_mac_enable(app: tauri::AppHandle, g: GcalState<'_>, on: bool) -> Result<GcalStatus, String> {
    let gc = g.inner().clone();
    let gc2 = gc.clone();
    tauri::async_runtime::spawn_blocking(move || gc2.mac_enable(on)).await.map_err(|e| e.to_string())??;
    let _ = app.emit("data-changed", ());
    Ok(gc.status())
}

#[tauri::command]
pub fn gcal_mac_select(app: tauri::AppHandle, g: GcalState, ids: Vec<String>) -> GcalStatus {
    g.mac_select(ids);
    let _ = app.emit("data-changed", ());
    g.status()
}

#[tauri::command]
pub fn gcal_mac_open_settings() {
    let _ = std::process::Command::new("open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars").spawn();
}

#[tauri::command]
pub fn gcal_disconnect(app: tauri::AppHandle, g: GcalState) -> Result<GcalStatus, String> {
    g.disconnect()?;
    let _ = app.emit("data-changed", ());
    Ok(g.status())
}

#[tauri::command]
pub fn gcal_refresh(g: GcalState) {
    g.mac_reload();
    g.force_refresh();
}

#[tauri::command]
pub fn gcal_set_prompts(g: GcalState, on_event: bool, on_mic: bool) -> GcalStatus {
    g.set_prompts(on_event, on_mic);
    g.status()
}

/// The question "Record this meeting?" if one is waiting.
#[tauri::command]
pub fn meet_prompt(g: GcalState, c: crate::customers::CustomersShared) -> Option<MeetPrompt> {
    let mut p = g.prompt()?;
    // Who is this call probably with? The same matching as after the recording, so the person sees it before they press Record.
    if let Some(e) = p.event_id.as_deref().and_then(|id| g.event(id)) {
        let list = c.list();
        p.customer = crate::customers::match_event(&list, &e.title, &e.domains, &e.emails).map(|x| x.name.clone());
    }
    Some(p)
}

#[tauri::command]
pub fn meet_prompt_dismiss(g: GcalState) {
    g.dismiss_prompt();
}

/// Opens a Google page (a Meet, the calendar, the Cloud console) in the browser. Nothing else is allowed.
#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    if !allowed_external(&url) {
        return Err("that address cannot be opened from here".into());
    }
    open_in_browser(&url);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Mem(Mutex<Option<String>>);
    impl KeyStore for Mem {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn set(&self, v: &str) -> Result<(), String> {
            *self.0.lock().unwrap() = Some(v.into());
            Ok(())
        }
    }
    fn gcal() -> (Gcal, PathBuf) {
        let dir = std::env::temp_dir().join(format!("nf-gcal-{}-{}", std::process::id(), random_b64(6).unwrap()));
        std::fs::create_dir_all(&dir).unwrap();
        (Gcal::with_store(&dir, Box::new(Mem(Mutex::new(None)))), dir)
    }
    fn ev(id: &str, meet: bool, start_in_min: i64, len_min: i64) -> GEvent {
        let now = chrono::Utc::now().timestamp_millis();
        GEvent { id: id.into(), title: format!("Event {id}"), date: "2026-12-18".into(), start: Some("10:00".into()), end: Some("11:00".into()), meet: meet.then(|| "https://meet.google.com/abc-defg-hij".into()), start_ms: now + start_in_min * 60_000, end_ms: now + (start_in_min + len_min) * 60_000, people: vec![], domains: vec![], emails: vec![] }
    }

    #[test]
    fn percent_encoding_round_trips() {
        let s = "http://127.0.0.1:8080/a b&c=d?é";
        assert_eq!(unpct(&pct(s)), s);
        assert_eq!(pct("a b"), "a%20b");
        assert_eq!(unpct("a+b%20c%2"), "a b c%2");
    }

    #[test]
    fn the_redirect_is_parsed_and_checked() {
        let q = query_of("GET /?code=4%2Fabc&state=xyz&scope=s HTTP/1.1");
        assert_eq!(q.iter().find(|(k, _)| k == "code").unwrap().1, "4/abc");
        assert_eq!(q.iter().find(|(k, _)| k == "state").unwrap().1, "xyz");
        assert!(query_of("GET /favicon.ico HTTP/1.1").is_empty());
    }

    #[test]
    fn only_meet_and_calendar_pages_may_be_opened() {
        assert!(allowed_external("https://meet.google.com/abc-defg-hij"));
        assert!(allowed_external("https://console.cloud.google.com/apis"));
        assert!(!allowed_external("http://meet.google.com/x"));
        assert!(!allowed_external("https://meet.google.com.evil.example/x"));
        assert!(!allowed_external("https://evil.example/https://meet.google.com/"));
        assert!(!allowed_external("file:///etc/passwd"));
    }

    #[test]
    fn meet_links_are_found_and_nothing_else() {
        assert_eq!(meet_link("join https://meet.google.com/abc-defg-hij?authuser=0 now").as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert_eq!(meet_link("https://meet.google.com/lookup/abc").as_deref(), None);
        assert_eq!(meet_link("https://zoom.us/j/123?pwd=abc").as_deref(), Some("https://zoom.us/j/123?pwd=abc"));
        assert_eq!(meet_link("see https://acme.zoom.us/j/99, then").as_deref(), Some("https://acme.zoom.us/j/99"));
        assert_eq!(meet_link("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=1").as_deref(), Some("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=1"));
        assert_eq!(meet_link("https://zoom.us.evil.example/j/1"), None, "the host must be Zoom itself");
        assert_eq!(meet_link("https://example.com/j/123"), None);
        assert_eq!(meet_link("https://teams.microsoft.com/l/channel/x"), None, "only meeting links");
        assert_eq!(meet_link("docs https://example.com/a then https://meet.google.com/abc-defg-hij").as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert_eq!(meet_link("https://meet.google.com/"), None);
    }

    #[test]
    fn timed_and_all_day_events_become_single_day_entries() {
        let (g, _d) = gcal();
        let json = r#"{"summary":"me@example.com","items":[
          {"id":"a","summary":"Standup","start":{"dateTime":"2026-12-18T09:00:00+01:00"},"end":{"dateTime":"2026-12-18T09:30:00+01:00"},"hangoutLink":"https://meet.google.com/abc-defg-hij"},
          {"id":"b","summary":"Offsite","start":{"date":"2026-12-21"},"end":{"date":"2026-12-24"}},
          {"id":"c","summary":"Cancelled","status":"cancelled","start":{"date":"2026-12-21"},"end":{"date":"2026-12-22"}},
          {"id":"d","summary":"Declined","start":{"date":"2026-12-21"},"end":{"date":"2026-12-22"},"attendees":[{"self":true,"responseStatus":"declined"}]},
          {"id":"e","start":{"date":"2026-12-25"},"end":{"date":"2026-12-26"}}]}"#;
        let (events, next, cal) = parse_events(json).unwrap();
        assert_eq!(next, None);
        assert_eq!(cal.as_deref(), Some("me@example.com"));
        assert_eq!(events.len(), 1 + 3 + 1);
        assert_eq!(events[0].meet.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert!(events[0].start.is_some() && events[0].end.is_some());
        let offsite: Vec<_> = events.iter().filter(|e| e.title == "Offsite").collect();
        assert_eq!(offsite.iter().map(|e| e.date.as_str()).collect::<Vec<_>>(), vec!["2026-12-21", "2026-12-22", "2026-12-23"]);
        assert!(offsite.iter().all(|e| e.start.is_none()));
        assert!(events.iter().any(|e| e.title == "(no title)"));
        g.inner.lock().unwrap().events = events;
        let views = g.event_views();
        assert!(views.iter().all(|v| v.readonly && v.id.starts_with("g:")));
        assert!(views[0].notes.contains("meet.google.com"));
    }

    #[test]
    fn api_errors_are_reported_not_parsed_as_events() {
        assert!(sign_in_error("admin_policy_enforced").contains("administrator"));
        assert!(!sign_in_error("weird code").contains("administrator"));
        let wl = r#"{"items":[{"id":"w","summary":"Home","eventType":"workingLocation","start":{"date":"2026-12-21"},"end":{"date":"2026-12-22"}},{"id":"m","summary":"Standup","start":{"date":"2026-12-21"},"end":{"date":"2026-12-22"}}]}"#;
        assert_eq!(parse_events(wl).unwrap().0.len(), 1);
        assert!(parse_events(r#"{"error":{"message":"Calendar API has not been used in project 1"}}"#).unwrap_err().contains("Calendar API has not been used"));
        assert!(parse_events("not json").is_err());
    }

    #[test]
    fn a_client_must_look_like_a_google_client() {
        let (g, d) = gcal();
        assert!(g.save_client("nope", "secretsecret").is_err());
        assert!(g.save_client("123-abc.apps.googleusercontent.com", "x").is_err());
        g.save_client("123-abc.apps.googleusercontent.com", "GOCSPX-secretvalue").unwrap();
        let st = g.status();
        assert!(st.configured && !st.connected);
        // the secret is in the secure store, never in a file in the app folder
        let files: String = std::fs::read_dir(&d).unwrap().filter_map(|f| std::fs::read_to_string(f.unwrap().path()).ok()).collect();
        assert!(!files.contains("GOCSPX-secretvalue"));
    }

    fn connected(g: &Gcal, events: Vec<GEvent>) {
        let mut i = g.inner.lock().unwrap();
        i.creds = Some(Creds { client_id: "x".into(), client_secret: "y".into(), refresh_token: "z".into() });
        i.events = events;
        i.synced = Some(Instant::now()); // not due: no network in tests
    }

    #[test]
    fn a_meet_event_that_just_started_prompts_once() {
        let (g, _d) = gcal();
        connected(&g, vec![ev("a", true, -1, 30), ev("b", false, -1, 30), ev("c", true, 20, 30)]);
        let p = g.tick(false, None).expect("prompt for the started Meet event");
        assert_eq!((p.kind.as_str(), p.event_id.as_deref()), ("event", Some("g:a")));
        assert!(g.prompt().is_some());
        g.clear_prompt();
        assert!(g.tick(false, None).is_none(), "the same event never asks twice");
    }

    #[test]
    fn nothing_prompts_while_recording_or_when_switched_off() {
        let (g, _d) = gcal();
        connected(&g, vec![ev("a", true, -1, 30)]);
        assert!(g.tick(true, None).is_none());
        g.set_prompts(false, false);
        assert!(g.tick(false, None).is_none());
    }

    #[test]
    fn a_call_starting_prompts_with_the_current_event_after_a_few_seconds() {
        let (g, _d) = gcal();
        g.set_prompts(false, true);
        connected(&g, vec![ev("a", true, -2, 30)]);
        assert!(g.tick(false, Some(true)).is_none(), "not yet: the microphone must stay in use for a few seconds");
        g.inner.lock().unwrap().mic_since = Some(Instant::now() - Duration::from_secs(6));
        let p = g.tick(false, Some(true)).expect("prompt");
        assert_eq!((p.kind.as_str(), p.title.as_str(), p.event_id.as_deref()), ("call", "Event a", Some("g:a")));
        g.clear_prompt();
        assert!(g.tick(false, Some(true)).is_none(), "one prompt per call");
        // the call ends and stays quiet long enough: the next call may ask again
        g.inner.lock().unwrap().mic_quiet_since = Some(Instant::now() - Duration::from_secs(31));
        assert!(g.tick(false, Some(false)).is_none());
        g.inner.lock().unwrap().mic_since = Some(Instant::now() - Duration::from_secs(6));
        assert!(g.tick(false, Some(true)).is_some());
    }

    #[test]
    fn not_now_keeps_quiet_for_a_while() {
        let (g, _d) = gcal();
        connected(&g, vec![ev("a", true, -1, 30)]);
        g.dismiss_prompt();
        assert!(g.tick(false, None).is_none());
    }
}
