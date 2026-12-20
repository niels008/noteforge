//! The daily briefing: what still needs doing, gathered from every place Noteforge knows about (your own
//! tasks, Jira, today's calendar, and unchecked action items in recent meeting notes), plus an optional
//! daily reminder. Nothing here is sent anywhere: it reads what is already in memory or in your vault.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{Datelike, Local, NaiveDate, NaiveDateTime, NaiveTime, Weekday};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use ts_rs::TS;

use crate::ask::action_items;
use crate::service::{EventView, Notes, TaskView};

/// Meeting notes older than this are not scanned for loose action items.
const NOTE_DAYS: u64 = 14;
const MAX_ROWS: usize = 40;

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct BriefTask {
    pub id: String,
    pub title: String,
    pub due: Option<String>,
    /// "local" or "jira".
    pub source: String,
    pub priority: u8,
    pub status: String,
}

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct BriefEvent {
    pub id: String,
    pub title: String,
    pub start: Option<String>,
}

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct BriefNoteItem {
    pub note_id: String,
    pub note_title: String,
    pub text: String,
}

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct Brief {
    pub date: String,
    pub overdue: Vec<BriefTask>,
    pub today: Vec<BriefTask>,
    /// Due in the next 7 days.
    pub soon: Vec<BriefTask>,
    /// Open and without a date.
    pub undated: Vec<BriefTask>,
    pub events_today: Vec<BriefEvent>,
    /// To-dos written in recent meeting notes that are not tasks yet.
    pub from_notes: Vec<BriefNoteItem>,
    #[ts(type = "number")]
    pub open_local: usize,
    #[ts(type = "number")]
    pub open_jira: usize,
}

impl Brief {
    /// The reminder text: short, no task titles (they would show on a locked screen).
    pub fn reminder(&self) -> (String, String) {
        let mut parts = Vec::new();
        if !self.overdue.is_empty() { parts.push(format!("{} overdue", self.overdue.len())); }
        if !self.today.is_empty() { parts.push(format!("{} due today", self.today.len())); }
        if !self.events_today.is_empty() { parts.push(format!("{} event{}", self.events_today.len(), if self.events_today.len() == 1 { "" } else { "s" })); }
        if !self.from_notes.is_empty() { parts.push(format!("{} from meeting notes", self.from_notes.len())); }
        ("Your day in Noteforge".into(), if parts.is_empty() { "Nothing is due today.".into() } else { parts.join(" · ") })
    }
}

fn parse_day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

fn row(t: &TaskView) -> BriefTask {
    BriefTask {
        id: t.id.clone(),
        title: t.title.clone(),
        due: t.due.clone(),
        source: if t.readonly { "jira".into() } else { "local".into() },
        priority: t.priority,
        status: t.status.clone(),
    }
}

/// Highest priority first, then earliest date, then title: stable and easy to read.
fn order(v: &mut Vec<BriefTask>) {
    v.sort_by(|a, b| b.priority.cmp(&a.priority).then(a.due.cmp(&b.due)).then(a.title.cmp(&b.title)));
    v.truncate(MAX_ROWS);
}

/// Builds the briefing. `notes` is (id, title, body, modified in ms) of every live note.
pub fn build(today: NaiveDate, tasks: &[TaskView], events: &[EventView], notes: &[(String, String, String, u64)], now_ms: u64) -> Brief {
    let open: Vec<&TaskView> = tasks.iter().filter(|t| t.status != "done").collect();
    let (mut overdue, mut due_today, mut soon, mut undated) = (vec![], vec![], vec![], vec![]);
    for t in &open {
        match t.due.as_deref().and_then(parse_day) {
            Some(d) if d < today => overdue.push(row(t)),
            Some(d) if d == today => due_today.push(row(t)),
            Some(d) if (d - today).num_days() <= 7 => soon.push(row(t)),
            Some(_) => {}
            None => undated.push(row(t)),
        }
    }
    for v in [&mut overdue, &mut due_today, &mut soon, &mut undated] {
        order(v);
    }
    let day = today.format("%Y-%m-%d").to_string();
    let mut events_today: Vec<BriefEvent> = events
        .iter()
        .filter(|e| e.date == day)
        .map(|e| BriefEvent { id: e.id.clone(), title: e.title.clone(), start: e.start.clone() })
        .collect();
    events_today.sort_by(|a, b| a.start.as_deref().unwrap_or("99:99").cmp(b.start.as_deref().unwrap_or("99:99")));

    let known: Vec<String> = tasks.iter().map(|t| t.title.trim().to_lowercase()).collect();
    let cutoff = now_ms.saturating_sub(NOTE_DAYS * 86_400_000);
    let mut recent: Vec<&(String, String, String, u64)> = notes.iter().filter(|n| crate::products::in_meetings(&n.0) && n.3 >= cutoff).collect();
    recent.sort_by(|a, b| b.3.cmp(&a.3));
    let mut from_notes = Vec::new();
    'outer: for (id, title, body, _) in recent {
        // only the part before the transcript: the transcript holds talk, not to-dos
        let head = body.split("\n## Transcript").next().unwrap_or(body);
        for text in action_items(head) {
            let lower = text.to_lowercase();
            if known.iter().any(|k| !k.is_empty() && (lower.starts_with(k.as_str()) || k.starts_with(lower.as_str()))) {
                continue;
            }
            from_notes.push(BriefNoteItem { note_id: id.clone(), note_title: title.clone(), text });
            if from_notes.len() >= MAX_ROWS {
                break 'outer;
            }
        }
    }
    Brief {
        date: day,
        overdue,
        today: due_today,
        soon,
        undated,
        events_today,
        from_notes,
        open_local: open.iter().filter(|t| !t.readonly).count(),
        open_jira: open.iter().filter(|t| t.readonly).count(),
    }
}

// ---- the reminder --------------------------------------------------------------------------------------

#[derive(Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BriefSettings {
    pub enabled: bool,
    /// "HH:MM", this computer's time.
    pub time: String,
    pub weekdays_only: bool,
    /// The day (YYYY-MM-DD) the reminder was last shown, so it comes once a day.
    #[serde(default)]
    pub last_sent: Option<String>,
    /// Write a weekly recap of the meetings with the local model (off by default).
    #[serde(default)]
    pub recap_enabled: bool,
    /// "HH:MM" on Friday, this computer's time.
    #[serde(default = "default_recap_time")]
    pub recap_time: String,
    /// The week (for example 2026-W51) a recap was last written for.
    #[serde(default)]
    pub last_recap: Option<String>,
}

fn default_recap_time() -> String {
    "16:00".into()
}

impl Default for BriefSettings {
    fn default() -> Self {
        BriefSettings { enabled: false, time: "08:30".into(), weekdays_only: true, last_sent: None, recap_enabled: false, recap_time: default_recap_time(), last_recap: None }
    }
}

pub fn valid_time(t: &str) -> bool {
    t.len() == 5 && NaiveTime::parse_from_str(t, "%H:%M").is_ok()
}

/// Whether the reminder should be shown now: switched on, not yet shown today, the time has come.
/// If the computer was asleep at that time it comes when it wakes (still the same day).
pub fn due_now(s: &BriefSettings, now: NaiveDateTime) -> bool {
    if !s.enabled || !valid_time(&s.time) {
        return false;
    }
    if s.weekdays_only && matches!(now.weekday(), Weekday::Sat | Weekday::Sun) {
        return false;
    }
    if s.last_sent.as_deref() == Some(now.format("%Y-%m-%d").to_string().as_str()) {
        return false;
    }
    NaiveTime::parse_from_str(&s.time, "%H:%M").is_ok_and(|t| now.time() >= t)
}

pub struct BriefState {
    path: PathBuf,
    settings: Mutex<BriefSettings>,
}

impl BriefState {
    pub fn open(dir: &Path) -> BriefState {
        let path = dir.join("brief.json");
        let settings = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        BriefState { path, settings: Mutex::new(settings) }
    }

    fn save(&self, s: &BriefSettings) -> Result<(), String> {
        let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
        std::fs::write(&self.path, text).map_err(|e| format!("could not save the settings: {e}"))
    }
}

pub type BriefShared<'a> = State<'a, Arc<BriefState>>;

#[derive(Serialize, TS)]
#[ts(export)]
pub struct BriefStatus {
    pub settings: BriefSettings,
    pub brief: Brief,
    pub jira_connected: bool,
    pub calendar_connected: bool,
}

fn gather(app: &tauri::AppHandle) -> Result<Brief, String> {
    let notes = app.state::<Arc<Mutex<Notes>>>();
    let (mut tasks, mut events, docs) = {
        let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
        let scope = app.state::<Arc<crate::products::ProductsState>>().active_members(&g);
        let (mut tasks, events, mut docs) = (g.list_tasks(), g.list_events(), g.search_docs());
        // With a product selected, the briefing is about that product only (events are not tied to products).
        if let Some((n, t)) = scope {
            tasks.retain(|x| t.contains(&x.id));
            docs.retain(|d| n.contains(&d.0));
        }
        (tasks, events, docs)
    };
    {
        let mut jira = app.state::<Arc<crate::jira::Jira>>().task_views();
        if let Some(p) = app.state::<Arc<crate::products::ProductsState>>().active().filter(|p| !p.jira_projects.is_empty()) {
            jira.retain(|t| p.jira_projects.iter().any(|k| t.id.trim_start_matches("j:").starts_with(&format!("{k}-"))));
        }
        tasks.extend(jira);
    }
    events.extend(app.state::<Arc<crate::gcal::Gcal>>().event_views());
    let now = Local::now();
    Ok(build(now.date_naive(), &tasks, &events, &docs, now.timestamp_millis().max(0) as u64))
}

#[tauri::command]
pub fn brief_status(app: tauri::AppHandle, b: BriefShared, jira: crate::jira::JiraState, google: crate::gcal::GcalState) -> Result<BriefStatus, String> {
    Ok(BriefStatus {
        settings: b.settings.lock().unwrap().clone(),
        brief: gather(&app)?,
        jira_connected: jira.status().connected,
        calendar_connected: google.status().events > 0,
    })
}

#[tauri::command]
pub fn brief_set_settings(b: BriefShared, enabled: bool, time: String, weekdays_only: bool) -> Result<BriefSettings, String> {
    if !valid_time(&time) {
        return Err("enter the time as HH:MM, for example 08:30".into());
    }
    let mut g = b.settings.lock().unwrap();
    let was = (g.enabled, g.time.clone());
    g.enabled = enabled;
    g.time = time;
    g.weekdays_only = weekdays_only;
    if (g.enabled, g.time.clone()) != was {
        g.last_sent = None; // a new time or switching on: today's reminder may still come
    }
    b.save(&g)?;
    Ok(g.clone())
}

/// Switches the weekly recap on or off and sets its time (Friday).
#[tauri::command]
pub fn brief_set_recap(b: BriefShared, enabled: bool, time: String) -> Result<BriefSettings, String> {
    if !valid_time(&time) {
        return Err("enter the time as HH:MM, for example 16:00".into());
    }
    let mut g = b.settings.lock().unwrap();
    g.recap_enabled = enabled;
    g.recap_time = time;
    b.save(&g)?;
    Ok(g.clone())
}

/// Writes the recap of the last 7 days now (it also counts as this week's recap). Returns the id of the note.
#[tauri::command]
pub async fn recap_now(app: tauri::AppHandle, b: BriefShared<'_>) -> Result<String, String> {
    let (app2, b2) = (app.clone(), b.inner().clone());
    let id = tauri::async_runtime::spawn_blocking(move || {
        let now = Local::now().naive_local();
        let id = crate::recap::run_recap(&app2, now)?;
        let mut g = b2.settings.lock().unwrap();
        g.last_recap = Some(crate::recap::week_id(now));
        let _ = b2.save(&g);
        Ok::<String, String>(id)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("data-changed", ());
    Ok(id)
}

fn notify(app: &tauri::AppHandle, brief: &Brief) {
    use tauri_plugin_notification::NotificationExt;
    let (title, body) = brief.reminder();
    let _ = app.notification().builder().title(title).body(body).show();
}

/// Shows the reminder right now, so you can see what it looks like.
#[tauri::command]
pub fn brief_test(app: tauri::AppHandle) -> Result<(), String> {
    notify(&app, &gather(&app)?);
    Ok(())
}

/// Checks every minute whether the daily reminder is due. Jira is refreshed first so it is up to date.
pub fn spawn_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || {
    let mut last_try: Option<std::time::Instant> = None;
    loop {
        std::thread::sleep(Duration::from_secs(60));
        let Some(b) = app.try_state::<Arc<BriefState>>() else { continue };
        let now = Local::now().naive_local();
        // The weekly recap (only when switched on). A failure (no model, a meeting is being recorded) is retried after 15 minutes.
        let recap_wanted = crate::recap::recap_due(&b.settings.lock().unwrap(), now);
        if recap_wanted && last_try.map_or(true, |t: std::time::Instant| t.elapsed() > Duration::from_secs(900)) {
            last_try = Some(std::time::Instant::now());
            if crate::recap::run_recap(&app, now).is_ok() {
                {
                    let mut g = b.settings.lock().unwrap();
                    g.last_recap = Some(crate::recap::week_id(now));
                    let _ = b.save(&g);
                }
                use tauri_plugin_notification::NotificationExt;
                let _ = app.notification().builder().title("Your weekly recap is ready").body("Open the Recaps folder in Noteforge.").show();
                let _ = app.emit("data-changed", ());
            }
        }
        if !due_now(&b.settings.lock().unwrap(), now) {
            continue;
        }
        if let Some(j) = app.try_state::<Arc<crate::jira::Jira>>() {
            j.refresh();
        }
        let Ok(brief) = gather(&app) else { continue };
        {
            let mut g = b.settings.lock().unwrap();
            g.last_sent = Some(now.format("%Y-%m-%d").to_string());
            let _ = b.save(&g);
        }
        let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
        if !focused {
            notify(&app, &brief);
        }
        let _ = app.emit("data-changed", ());
    }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: &str, title: &str, due: Option<&str>, status: &str, ro: bool, prio: u8) -> TaskView {
        TaskView { id: id.into(), title: title.into(), notes: String::new(), status: status.into(), priority: prio, due: due.map(Into::into), time: None, parent: None, book: None, tags: vec![], readonly: ro }
    }
    fn day(s: &str) -> NaiveDate { parse_day(s).unwrap() }
    const NOW: u64 = 1_800_000_000_000;

    #[test]
    fn tasks_are_grouped_by_due_date_and_done_ones_are_left_out() {
        let tasks = vec![
            task("1", "Late", Some("2026-10-01"), "todo", false, 0),
            task("2", "Now", Some("2026-10-05"), "doing", false, 2),
            task("3", "Jira thing", Some("2026-10-07"), "todo", true, 1),
            task("4", "Far", Some("2026-12-01"), "todo", false, 0),
            task("5", "Whenever", None, "waiting", false, 0),
            task("6", "Finished", Some("2026-10-01"), "done", false, 0),
        ];
        let b = build(day("2026-10-05"), &tasks, &[], &[], NOW);
        assert_eq!(b.overdue.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["1"]);
        assert_eq!(b.today[0].id, "2");
        assert_eq!(b.soon[0].source, "jira");
        assert_eq!(b.undated[0].id, "5");
        assert_eq!((b.open_local, b.open_jira), (4, 1));
    }

    #[test]
    fn todos_in_recent_meeting_notes_appear_unless_they_are_tasks_already() {
        let body = "> x\n\n## Action items\n- [ ] Send the offer (Anna)\n- [ ] Book a room\n\n## Transcript\n\n- [ ] not a task, talk\n";
        let notes = vec![
            ("Meetings/Kickoff.md".to_string(), "Kickoff".to_string(), body.to_string(), NOW - 86_400_000),
            ("Meetings/Old.md".to_string(), "Old".to_string(), "- [ ] Ancient".to_string(), NOW - 40 * 86_400_000),
            ("Other/Note.md".to_string(), "Other".to_string(), "- [ ] Elsewhere".to_string(), NOW),
        ];
        let tasks = vec![task("1", "book a room", None, "todo", false, 0)];
        let b = build(day("2026-10-05"), &tasks, &[], &notes, NOW);
        let texts: Vec<&str> = b.from_notes.iter().map(|n| n.text.as_str()).collect();
        assert_eq!(texts, ["Send the offer (Anna)"]);
        assert_eq!(b.from_notes[0].note_id, "Meetings/Kickoff.md");
    }

    #[test]
    fn the_reminder_text_has_counts_and_no_task_titles() {
        let tasks = vec![task("1", "Secret salary talk", Some("2026-10-01"), "todo", false, 0)];
        let b = build(day("2026-10-05"), &tasks, &[], &[], NOW);
        let (_, body) = b.reminder();
        assert_eq!(body, "1 overdue");
        assert!(!body.contains("salary"));
        assert_eq!(build(day("2026-10-05"), &[], &[], &[], NOW).reminder().1, "Nothing is due today.");
    }

    #[test]
    fn the_reminder_comes_once_a_day_after_the_set_time_and_not_at_weekends() {
        let at = |s: &str| NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap();
        let mut s = BriefSettings { enabled: true, time: "08:30".into(), weekdays_only: true, last_sent: None, ..BriefSettings::default() };
        assert!(!due_now(&s, at("2026-10-05 08:29"))); // Monday, too early
        assert!(due_now(&s, at("2026-10-05 08:30")));
        assert!(due_now(&s, at("2026-10-05 13:00"))); // woke up later the same day
        assert!(!due_now(&s, at("2026-10-03 09:00"))); // Saturday
        s.weekdays_only = false;
        assert!(due_now(&s, at("2026-10-03 09:00")));
        s.last_sent = Some("2026-10-05".into());
        assert!(!due_now(&s, at("2026-10-05 09:00")));
        assert!(due_now(&s, at("2026-10-06 09:00")));
        s.enabled = false;
        assert!(!due_now(&s, at("2026-10-06 09:00")));
        assert!(valid_time("08:30") && !valid_time("8:30") && !valid_time("25:00") && !valid_time("x"));
    }
}
