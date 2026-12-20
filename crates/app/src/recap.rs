//! The weekly recap: once a week (Friday afternoon by default, if switched on) the local language model reads the
//! meeting notes of the last 7 days and writes a recap as a normal note in the `Recaps` folder. Everything stays on this
//! computer; the model is only started if no meeting is being recorded or summarised.

use std::sync::{Arc, Mutex};

use chrono::{Datelike, NaiveDateTime, NaiveTime, Weekday};
use noteforge_meet::summary;
use tauri::Manager;

use crate::ask::{meet_is_qwen, AskState};
use crate::brief::{valid_time, BriefSettings};
use crate::meetapp::MeetState;
use crate::service::Notes;

const MAX_NOTES: usize = 8;
const DAY_MS: u64 = 86_400_000;

const SYSTEM: &str = "You write a weekly recap for a product owner from the notes of this week's meetings. Use only the text you are given. Write short Markdown with these sections, leaving out a section that has nothing: ## Highlights, ## Decisions, ## What customers asked for, ## Open questions, ## Action items (with the owner when known). Write in the language of the notes. Do not invent anything.";

/// "2026-W51": the week a recap belongs to (ISO week), so there is one recap per week.
pub fn week_id(now: NaiveDateTime) -> String {
    let w = now.iso_week();
    format!("{}-W{:02}", w.year(), w.week())
}

/// Whether the recap should be written now: switched on, Friday or later in the week, the time has come, none yet this week.
/// A computer that was asleep on Friday catches up on Saturday or Sunday (still the same ISO week).
pub fn recap_due(s: &BriefSettings, now: NaiveDateTime) -> bool {
    if !s.recap_enabled || !valid_time(&s.recap_time) {
        return false;
    }
    if s.last_recap.as_deref() == Some(week_id(now).as_str()) {
        return false;
    }
    match now.weekday() {
        Weekday::Fri => NaiveTime::parse_from_str(&s.recap_time, "%H:%M").is_ok_and(|t| now.time() >= t),
        Weekday::Sat | Weekday::Sun => true,
        _ => false,
    }
}

/// The text the model reads: each meeting with its title, cut so that all together fit in `budget` characters.
pub fn build_prompt(notes: &[(String, String)], budget: usize) -> String {
    let each = (budget / notes.len().max(1)).max(500);
    let mut out = String::new();
    for (title, body) in notes {
        out.push_str(&format!("### {title}\n{}\n\n", body.chars().take(each).collect::<String>()));
    }
    out.push_str("Write the weekly recap.");
    out
}

/// Writes this week's recap and returns the id of the new note.
pub fn run_recap(app: &tauri::AppHandle, now: NaiveDateTime) -> Result<String, String> {
    let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let cutoff = now_ms.saturating_sub(7 * DAY_MS);
    let mut meetings: Vec<(String, String)> = {
        let notes = app.state::<Arc<Mutex<Notes>>>();
        let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
        // With a product selected the recap is about that product's meetings only.
        let scope = app.state::<Arc<crate::products::ProductsState>>().active_members(&g);
        let mut docs: Vec<_> = g.search_docs().into_iter().filter(|d| crate::products::in_meetings(&d.0) && d.3 >= cutoff).collect();
        if let Some((n, _)) = scope {
            docs.retain(|d| n.contains(&d.0));
        }
        docs.sort_by(|a, b| b.3.cmp(&a.3));
        docs.truncate(MAX_NOTES);
        docs.into_iter().map(|d| (d.1, d.2)).collect()
    };
    if meetings.is_empty() {
        return Err("there are no meeting notes from the last 7 days".into());
    }
    meetings.reverse(); // oldest first reads better
    let meet = app.state::<MeetState>();
    let ask = app.state::<Arc<AskState>>();
    let no_think = if meet_is_qwen(app) { "\n/no_think" } else { "" };
    let answer = ask.with_llm(&meet, |llm| {
        let budget = ((llm.n_ctx as usize).saturating_sub(3000).max(2000) * 3).min(48_000);
        let raw = llm.complete(SYSTEM, &format!("{}{no_think}", build_prompt(&meetings, budget)), 1200, &mut |_| {})?;
        Ok(summary::strip_think(&raw))
    })?;
    let answer = answer.trim();
    if answer.is_empty() {
        return Err("the model wrote nothing; try again".into());
    }
    let week = week_id(now);
    let sources: String = meetings.iter().map(|(t, _)| format!("- {t}\n")).collect();
    let body = format!("> Weekly recap {week}, written on this computer from {} meeting note{}\n\n{answer}\n\n## Based on\n{sources}", meetings.len(), if meetings.len() == 1 { "" } else { "s" });
    let product = app.state::<Arc<crate::products::ProductsState>>().active();
    let mut tags = vec!["recap".to_string()];
    let mut title = format!("Weekly recap {week}");
    if let Some(p) = &product {
        title = format!("Weekly recap {week} ({})", p.name);
        tags.push(crate::products::tag_name(&p.name)); // a tag given by name (the product's own tag)
    }
    let notes = app.state::<Arc<Mutex<Notes>>>();
    let mut g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
    let folder = app.state::<Arc<crate::products::ProductsState>>().folder_for(&g, "Recaps");
    Ok(g.create_note_in(&folder, &title, &body, &tags)?.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn at(d: &str, t: &str) -> NaiveDateTime {
        NaiveDate::parse_from_str(d, "%Y-%m-%d").unwrap().and_time(NaiveTime::parse_from_str(t, "%H:%M").unwrap())
    }
    fn on() -> BriefSettings {
        BriefSettings { recap_enabled: true, ..BriefSettings::default() }
    }

    #[test]
    fn the_recap_comes_once_a_week_from_friday_afternoon() {
        // 2026-12-18 is a Friday.
        assert!(!recap_due(&BriefSettings::default(), at("2026-12-18", "17:00")), "off by default");
        assert!(!recap_due(&on(), at("2026-12-17", "17:00")), "not on Thursday");
        assert!(!recap_due(&on(), at("2026-12-18", "15:59")), "not before the time");
        assert!(recap_due(&on(), at("2026-12-18", "16:00")));
        assert!(recap_due(&on(), at("2026-12-20", "09:00")), "a computer asleep on Friday catches up on Sunday");
        assert!(!recap_due(&on(), at("2026-12-21", "17:00")), "Monday starts a new week and waits for Friday");
        let done = BriefSettings { last_recap: Some(week_id(at("2026-12-18", "16:00"))), ..on() };
        assert!(!recap_due(&done, at("2026-12-19", "10:00")), "already written this week");
        assert!(recap_due(&done, at("2026-12-25", "16:30")), "next week's Friday");
    }

    #[test]
    fn the_prompt_holds_every_meeting_within_the_budget() {
        let notes = vec![("A".to_string(), "x".repeat(5000)), ("B".to_string(), "short".to_string())];
        let p = build_prompt(&notes, 2000);
        assert!(p.contains("### A") && p.contains("### B") && p.contains("short") && p.ends_with("Write the weekly recap."));
        assert!(p.len() < 2000 + 200);
    }
}
