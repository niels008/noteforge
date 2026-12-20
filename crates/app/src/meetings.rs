//! The overview of all meeting notes: when each was recorded, how long it was, and whether it has a summary and a transcript.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use crate::service::{Filter, Notes};

/// What a meeting note says about itself (see `summary::note_markdown`).
#[derive(Debug, PartialEq, Default)]
pub struct Facts {
    pub recorded: Option<String>,
    pub minutes: Option<u32>,
    pub has_summary: bool,
    pub transcript_lines: u32,
    pub calendar_event: Option<String>,
}

pub fn facts(body: &str) -> Facts {
    let mut f = Facts::default();
    let first = body.lines().next().unwrap_or("");
    if let Some(rest) = first.strip_prefix("> Recorded ") {
        let mut parts = rest.split(" · ");
        f.recorded = parts.next().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        f.minutes = parts.next().and_then(|m| m.trim().strip_suffix(" min")).and_then(|m| m.trim().parse().ok());
    }
    f.calendar_event = body.lines().take(6).find_map(|l| l.strip_prefix("> Calendar event: ")).map(|s| s.trim().to_string());
    let (head, transcript) = match body.split_once("\n## Transcript") {
        Some((h, t)) => (h, Some(t)),
        None => (body, None),
    };
    f.has_summary = head.contains("\n## ") && !head.contains("_No summary yet._");
    f.transcript_lines = transcript.map(|t| t.lines().filter(|l| l.starts_with("**")).count() as u32).unwrap_or(0);
    f
}

#[derive(Serialize, TS)]
#[ts(export)]
pub struct MeetingRow {
    pub id: String,
    pub title: String,
    #[ts(type = "number")]
    pub updated_ms: u64,
    pub tags: Vec<String>,
    pub book: Option<String>,
    /// When it was recorded, as written in the note ("2026-12-20 09:30"); empty for a note you wrote yourself.
    pub recorded: String,
    pub minutes: Option<u32>,
    pub has_summary: bool,
    pub transcript_lines: u32,
    pub calendar_event: Option<String>,
}

type Shared<'a> = State<'a, Arc<Mutex<Notes>>>;

/// Every note in a `Meetings` folder, newest first.
#[tauri::command]
pub fn meetings_overview(state: Shared<'_>) -> Result<Vec<MeetingRow>, String> {
    let notes = state.lock().map_err(|_| "internal state is unavailable".to_string())?;
    let mut rows = Vec::new();
    for n in notes.list(&Filter { kind: "all".into(), id: None }, None).into_iter().filter(|n| crate::products::in_meetings(&n.id)) {
        let body = notes.get(&n.id).map(|v| v.body).unwrap_or_default();
        let f = facts(&body);
        rows.push(MeetingRow { id: n.id, title: n.title, updated_ms: n.updated_ms, tags: n.tags, book: n.book, recorded: f.recorded.unwrap_or_default(), minutes: f.minutes, has_summary: f.has_summary, transcript_lines: f.transcript_lines, calendar_event: f.calendar_event });
    }
    rows.sort_by(|a, b| (b.recorded.as_str(), b.updated_ms).cmp(&(a.recorded.as_str(), a.updated_ms)));
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use noteforge_meet::session::{Line, Transcript};

    #[test]
    fn a_recorded_note_is_read_back() {
        let t = Transcript { lines: vec![Line { start_ms: 1000, text: "Hello".into(), speaker: "Me".into() }, Line { start_ms: 5000, text: "Hi".into(), speaker: "Them".into() }], language: String::new(), duration_ms: 125_000 };
        let body = noteforge_meet::summary::note_markdown("2026-12-20 09:30", &t, Some("## Summary\n\nWe talked."), "", None, Some("Sprint planning"));
        let f = facts(&body);
        assert_eq!((f.recorded.as_deref(), f.minutes, f.has_summary, f.transcript_lines), (Some("2026-12-20 09:30"), Some(2), true, 2));
        assert_eq!(f.calendar_event.as_deref(), Some("Sprint planning"));
    }

    #[test]
    fn a_note_without_summary_or_transcript_says_so() {
        let t = Transcript { lines: vec![], language: String::new(), duration_ms: 1000 };
        let f = facts(&noteforge_meet::summary::note_markdown("x", &t, None, "", None, None));
        assert_eq!((f.has_summary, f.transcript_lines), (false, 0));
        assert_eq!(facts("My own meeting notes\n\n- point"), Facts::default());
    }
}
