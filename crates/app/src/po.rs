//! Product ideas for a product owner: the local language model reads your recent meeting notes and
//! transcripts and lists feature ideas that people asked for or complained about. Ideas that are already on
//! your Jira list (the issues loaded in Settings > Jira) are marked, so you do not add them twice.
//! The text goes to the model on this computer and nowhere else; results stay in memory.
//! Jira is only read: turning an idea into a story is done by copying it or making a task.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use noteforge_meet::summary;
use serde::Serialize;
use tauri::{Manager, State};
use ts_rs::TS;

use crate::ask::{meet_is_qwen, AskShared};
use crate::meetapp::MeetState;
use crate::service::Notes;

const MAX_NOTES: usize = 8;
const MAX_CHUNKS_PER_NOTE: usize = 3;
const MAX_CHUNK_CHARS: usize = 24_000;
const MAX_IDEAS_PER_CHUNK: usize = 8;

const SYSTEM: &str = "You help a product owner. From a meeting transcript or notes, find product feature ideas: things users, customers or colleagues ask for, complain about, or wish they could do, and problems that a new capability would solve. Output ONLY lines in this exact format, one per idea:\nIDEA: <short feature name> | <who needs it and why, in one sentence> | <a short exact quote from the text>\nDo not list tasks for people, bugs that are already being fixed, or topics that were only discussed. Write in the language of the text, but copy the quote exactly as written. If there are no ideas, output nothing.";

#[derive(Clone, Serialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoSource {
    pub id: String,
    pub title: String,
}

#[derive(Clone, Serialize, Debug, TS)]
#[ts(export)]
pub struct PoIdea {
    pub title: String,
    pub why: String,
    pub quote: String,
    /// The quote really occurs in the note (so it was not made up by the model).
    pub quote_found: bool,
    /// The meetings where it came up.
    pub sources: Vec<PoSource>,
    /// A Jira issue on your list that looks like the same thing.
    pub similar_key: Option<String>,
    pub similar_title: Option<String>,
}

// ---- reading what the model wrote ----------------------------------------------------------------------

#[derive(Clone)]
struct Raw {
    title: String,
    why: String,
    quote: String,
    quote_found: bool,
}

fn plain(s: &str) -> String {
    s.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clean(s: &str, max: usize) -> String {
    s.trim().trim_matches(|c| c == '"' || c == '“' || c == '”' || c == '*' || c == '`').trim().chars().take(max).collect()
}

/// The `IDEA: title | why | quote` lines of the model's answer. `text` is what the model read, used to
/// check that each quote is really in it.
fn parse_ideas(answer: &str, text: &str) -> Vec<Raw> {
    let haystack = plain(text);
    let mut out: Vec<Raw> = Vec::new();
    for line in answer.lines() {
        let l = line.trim().trim_start_matches(['-', '*', '•']).trim();
        let Some(rest) = l.get(..5).filter(|p| p.eq_ignore_ascii_case("idea:")).map(|_| &l[5..]) else { continue };
        let mut parts = rest.split('|');
        let title = clean(parts.next().unwrap_or(""), 120);
        if title.chars().count() < 4 {
            continue;
        }
        let why = clean(parts.next().unwrap_or(""), 300);
        let quote = clean(parts.next().unwrap_or(""), 300);
        let q = plain(&quote);
        let quote_found = q.len() >= 8 && haystack.contains(&q);
        if out.iter().any(|o| plain(&o.title) == plain(&title)) {
            continue;
        }
        out.push(Raw { title, why, quote, quote_found });
        if out.len() >= MAX_IDEAS_PER_CHUNK {
            break;
        }
    }
    out
}

// ---- comparing ideas -----------------------------------------------------------------------------------

const STOP: &[&str] = &[
    "the", "and", "for", "with", "that", "this", "from", "into", "have", "has", "can", "able", "want", "need", "needs", "would", "should",
    "users", "user", "feature", "add", "make", "support", "een", "het", "van", "voor", "met", "die", "dat", "kunnen", "moeten", "willen", "ook",
    "niet", "naar", "bij", "als", "maar", "wordt", "zijn", "functie", "mogelijkheid",
];

fn tokens(s: &str) -> HashSet<String> {
    plain(s)
        .split(' ')
        .filter(|w| w.chars().count() >= 3 && !STOP.contains(w))
        .map(|w| if w.chars().count() > 4 { w.trim_end_matches('s').to_string() } else { w.to_string() })
        .collect()
}

/// (shared words, shared / the smaller set)
fn overlap(a: &HashSet<String>, b: &HashSet<String>) -> (usize, f32) {
    let shared = a.intersection(b).count();
    let small = a.len().min(b.len()).max(1);
    (shared, shared as f32 / small as f32)
}

/// Joins ideas that say the same thing (found in different meetings) and keeps the list of meetings.
fn merge(found: Vec<(Raw, PoSource)>) -> Vec<PoIdea> {
    let mut out: Vec<(PoIdea, HashSet<String>)> = Vec::new();
    for (raw, src) in found {
        let t = tokens(&raw.title);
        let same = out.iter().position(|(i, ti)| plain(&i.title) == plain(&raw.title) || { let (n, r) = overlap(&t, ti); n >= 2 && r >= 0.6 });
        match same {
            Some(k) => {
                let (idea, _) = &mut out[k];
                if !idea.sources.contains(&src) {
                    idea.sources.push(src);
                }
                if !idea.quote_found && raw.quote_found {
                    idea.quote = raw.quote;
                    idea.quote_found = true;
                }
            }
            None => out.push((
                PoIdea { title: raw.title, why: raw.why, quote: raw.quote, quote_found: raw.quote_found, sources: vec![src], similar_key: None, similar_title: None },
                t,
            )),
        }
    }
    let mut ideas: Vec<PoIdea> = out.into_iter().map(|(i, _)| i).collect();
    ideas.sort_by(|a, b| b.sources.len().cmp(&a.sources.len()).then(b.quote_found.cmp(&a.quote_found)));
    ideas
}

/// Marks the ideas that look like an issue you already have. `issues` is (key, title).
fn mark_known(ideas: &mut [PoIdea], issues: &[(String, String)]) {
    let toks: Vec<HashSet<String>> = issues.iter().map(|(_, t)| tokens(t)).collect();
    for idea in ideas {
        let mine = tokens(&format!("{} {}", idea.title, idea.why));
        let best = toks.iter().enumerate().filter_map(|(k, t)| { let (n, _) = overlap(&mine, t); let r = n as f32 / t.len().max(1) as f32; (n >= 2 && r >= 0.6).then_some((k, r)) }).max_by(|a, b| a.1.total_cmp(&b.1));
        if let Some((k, _)) = best {
            idea.similar_key = Some(issues[k].0.clone());
            idea.similar_title = Some(issues[k].1.clone());
        }
    }
}

/// Cuts a long text into pieces of at most `max` characters at line ends (at most `limit` pieces).
fn chunks(text: &str, max: usize, limit: usize) -> Vec<String> {
    let mut out = vec![String::new()];
    for line in text.lines() {
        let line: String = line.chars().take(max).collect();
        if out.last().unwrap().len() + line.len() + 1 > max {
            if out.len() == limit {
                break;
            }
            out.push(String::new());
        }
        let cur = out.last_mut().unwrap();
        cur.push_str(&line);
        cur.push('\n');
    }
    out.retain(|c| !c.trim().is_empty());
    out
}

// ---- the running job -----------------------------------------------------------------------------------

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct PoStatus {
    /// "idle" or "running".
    pub phase: String,
    /// What it is doing now, for example "Reading 2 of 5: Customer call".
    pub progress: String,
    pub ideas: Vec<PoIdea>,
    pub notes_read: Vec<PoSource>,
    #[ts(type = "number")]
    pub jira_issues: usize,
    pub error: Option<String>,
    #[ts(type = "number")]
    pub job: u64,
    /// A finished run exists (so the page can tell "no ideas found" from "not run yet").
    pub done: bool,
}

#[derive(Default)]
struct Job {
    running: bool,
    progress: String,
    ideas: Vec<PoIdea>,
    notes_read: Vec<PoSource>,
    jira_issues: usize,
    error: Option<String>,
    n: u64,
    done: bool,
}

#[derive(Default)]
pub struct PoState {
    job: Mutex<Job>,
    cancel: AtomicBool,
}

pub type PoShared<'a> = State<'a, Arc<PoState>>;

impl PoState {
    fn status(&self) -> PoStatus {
        let j = self.job.lock().unwrap();
        PoStatus {
            phase: if j.running { "running" } else { "idle" }.into(),
            progress: j.progress.clone(),
            ideas: j.ideas.clone(),
            notes_read: j.notes_read.clone(),
            jira_issues: j.jira_issues,
            error: j.error.clone(),
            job: j.n,
            done: j.done,
        }
    }
}

#[tauri::command]
pub fn po_status(p: PoShared) -> PoStatus {
    p.status()
}

#[tauri::command]
pub fn po_cancel(p: PoShared) {
    p.cancel.store(true, Ordering::SeqCst);
}

/// Reads the meeting notes of the last `days` days and looks for feature ideas. Read the result with `po_status`.
#[tauri::command]
pub fn po_start(app: tauri::AppHandle, p: PoShared, a: AskShared, days: u32) -> Result<(), String> {
    if !(1..=180).contains(&days) {
        return Err("choose between 1 and 180 days".into());
    }
    let docs = {
        let notes = app.state::<Arc<Mutex<Notes>>>();
        let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
        g.search_docs()
    };
    let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let cutoff = now_ms.saturating_sub(days as u64 * 86_400_000);
    let mut meetings: Vec<_> = docs.into_iter().filter(|d| d.0.starts_with("Meetings/") && d.3 >= cutoff).collect();
    meetings.sort_by(|x, y| y.3.cmp(&x.3));
    meetings.truncate(MAX_NOTES);
    if meetings.is_empty() {
        return Err(format!("there are no meeting notes from the last {days} days; record a meeting first or choose more days"));
    }
    let issues: Vec<(String, String)> = app
        .state::<Arc<crate::jira::Jira>>()
        .task_views()
        .into_iter()
        .map(|t| {
            let key = t.id.trim_start_matches("j:").to_string();
            let title = t.title.strip_prefix(&key).unwrap_or(&t.title).trim().to_string();
            (key, title)
        })
        .collect();
    {
        let mut j = p.job.lock().unwrap();
        if j.running {
            return Err("already looking for ideas".into());
        }
        *j = Job { running: true, progress: "Loading the model…".into(), jira_issues: issues.len(), n: j.n + 1, ..Job::default() };
    }
    p.cancel.store(false, Ordering::SeqCst);
    let (app2, p2, a2) = (app.clone(), p.inner().clone(), a.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let meet = app2.state::<MeetState>();
        let qwen = meet_is_qwen(&app2);
        let total = meetings.len();
        let result = a2.with_llm(&meet, |llm| {
            let chunk_chars = ((llm.n_ctx as usize).saturating_sub(3000).max(2000) * 3).min(MAX_CHUNK_CHARS);
            let mut found: Vec<(Raw, PoSource)> = Vec::new();
            for (k, (id, title, body, _)) in meetings.iter().enumerate() {
                if p2.cancel.load(Ordering::SeqCst) {
                    break;
                }
                p2.job.lock().unwrap().progress = format!("Reading {} of {}: {}", k + 1, total, title);
                let src = PoSource { id: id.clone(), title: title.clone() };
                for piece in chunks(body, chunk_chars, MAX_CHUNKS_PER_NOTE) {
                    if p2.cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    let no_think = if qwen { "\n/no_think" } else { "" };
                    let raw = llm.complete(SYSTEM, &format!("{piece}\n\nList the feature ideas.{no_think}"), 700, &mut |_| {})?;
                    for r in parse_ideas(&summary::strip_think(&raw), &piece) {
                        found.push((r, src.clone()));
                    }
                }
                let mut ideas = merge(found.clone());
                mark_known(&mut ideas, &issues);
                let mut j = p2.job.lock().unwrap();
                j.ideas = ideas;
                j.notes_read.push(src);
            }
            Ok(())
        });
        let mut j = p2.job.lock().unwrap();
        j.running = false;
        j.done = result.is_ok();
        j.progress = if p2.cancel.load(Ordering::SeqCst) { "Stopped".into() } else { String::new() };
        if let Err(e) = result {
            j.error = Some(e);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(id: &str) -> PoSource {
        PoSource { id: id.into(), title: id.into() }
    }

    #[test]
    fn idea_lines_are_read_and_quotes_are_checked_against_the_text() {
        let text = "Anna: customers keep asking whether they can export the payslips as a PDF in bulk.\nBram: ok.";
        let answer = "Here you go:\n- IDEA: Bulk PDF export | HR admins need all payslips at once | \"can export the payslips as a PDF in bulk\"\nIDEA: Dark mode | someone wants it | \"we need a dark mode, said nobody\"\nIDEA: x | too short title\nidea: Bulk PDF export | duplicate | \"x\"\nnot an idea line";
        let r = parse_ideas(answer, text);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].title, "Bulk PDF export");
        assert_eq!(r[0].why, "HR admins need all payslips at once");
        assert!(r[0].quote_found);
        assert!(!r[1].quote_found, "a quote that is not in the text is flagged");
        assert!(parse_ideas("nothing here", text).is_empty());
    }

    #[test]
    fn the_same_idea_from_two_meetings_becomes_one_idea_with_two_sources() {
        let raw = |t: &str, q: bool| Raw { title: t.into(), why: "w".into(), quote: "quote".into(), quote_found: q };
        let ideas = merge(vec![
            (raw("Bulk PDF export of payslips", false), src("a")),
            (raw("Export payslips as bulk PDF", true), src("b")),
            (raw("Single sign-on with Microsoft", true), src("a")),
        ]);
        assert_eq!(ideas.len(), 2);
        assert_eq!(ideas[0].sources, vec![src("a"), src("b")]);
        assert!(ideas[0].quote_found, "keeps a verified quote");
        assert_eq!(ideas[1].title, "Single sign-on with Microsoft");
    }

    #[test]
    fn ideas_that_look_like_a_jira_issue_are_marked() {
        let raw = |t: &str, w: &str| Raw { title: t.into(), why: w.into(), quote: String::new(), quote_found: false };
        let mut ideas = merge(vec![
            (raw("Bulk PDF export", "HR admins need all payslips as PDF"), src("a")),
            (raw("Dark mode", "eyes hurt at night"), src("a")),
        ]);
        let issues = vec![("PAY-12".to_string(), "Export payslips to PDF".to_string()), ("PAY-13".to_string(), "Fix login bug".to_string())];
        mark_known(&mut ideas, &issues);
        let by = |t: &str| ideas.iter().find(|i| i.title == t).unwrap();
        assert_eq!(by("Bulk PDF export").similar_key.as_deref(), Some("PAY-12"));
        assert!(by("Dark mode").similar_key.is_none());
    }

    #[test]
    fn long_text_is_cut_at_line_ends_and_capped() {
        let text = (0..100).map(|i| format!("line {i} with some words")).collect::<Vec<_>>().join("\n");
        let c = chunks(&text, 300, 3);
        assert_eq!(c.len(), 3);
        assert!(c.iter().all(|x| x.len() <= 300 && x.ends_with('\n')));
        assert_eq!(chunks("short", 300, 3), ["short\n"]);
        assert!(chunks("  \n ", 300, 3).is_empty());
    }

    /// Real model: `NOTEFORGE_HELPER_DIR=target/release NF_LLM=/path/model.gguf cargo test -p noteforge-app -- --ignored po_real`
    #[test]
    #[ignore]
    fn po_real_model_finds_ideas_with_real_quotes() {
        let Ok(model) = std::env::var("NF_LLM") else { return };
        let mut llm = noteforge_meet::llm::Llm::start(std::path::Path::new(&model)).expect("model starts");
        let text = "Anna: The customer call went fine. Two admins told me they spend hours downloading payslips one by one; they really want to export all payslips of a month as one PDF.\nBram: Also the HR director asked if they can log in with their Microsoft account instead of another password.\nAnna: Fine. Bram will send the offer on Friday. The weather was nice.";
        let raw = llm.complete(SYSTEM, &format!("{text}\n\nList the feature ideas."), 500, &mut |_| {}).unwrap();
        let raw = summary::strip_think(&raw);
        println!("RAW: {raw}");
        let ideas = parse_ideas(&raw, text);
        for i in &ideas { println!("IDEA: {} | {} | found={}", i.title, i.why, i.quote_found); }
        assert!(ideas.len() >= 2 && ideas.len() <= 4, "{raw}");
        assert!(ideas.iter().all(|i| !i.title.to_lowercase().contains("offer")), "a task is not an idea: {raw}");
    }
}
