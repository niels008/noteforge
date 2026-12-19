//! Talk to your notes, and make tasks from them. Everything runs on this computer: the question and the
//! passages of your notes that match it go to the local language model (the same one that writes meeting
//! summaries) and nowhere else. Nothing about a chat is kept after you close it.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use noteforge_meet::llm::Llm;
use noteforge_meet::summary;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use ts_rs::TS;

use crate::meetapp::MeetState;
use crate::service::Notes;

const IDLE_UNLOAD: Duration = Duration::from_secs(300);
const MAX_NOTES: usize = 8;
const MAX_CONTEXT_CHARS: usize = 30_000;
const MAX_HISTORY_TURNS: usize = 6;

// ---- finding tasks in a note --------------------------------------------------------------------------

/// The to-dos written in a note: unchecked checkboxes (`- [ ] …`) anywhere, and plain bullets under an
/// "Action items" / "Actiepunten" / "To do" heading. Checked items and duplicates are skipped.
pub fn action_items(body: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut in_actions = false;
    for raw in body.lines() {
        let l = raw.trim();
        if let Some(h) = l.strip_prefix("## ").or_else(|| l.strip_prefix("### ")) {
            let h = h.trim().to_lowercase();
            in_actions = ["action items", "actiepunten", "acties", "to do", "to-do", "todo", "next steps", "vervolgstappen"].iter().any(|k| h == *k);
            continue;
        }
        let item = if let Some(rest) = l.strip_prefix("- [ ]").or_else(|| l.strip_prefix("* [ ]")) {
            Some(rest)
        } else if in_actions && !l.contains("[x]") && !l.contains("[X]") {
            l.strip_prefix("- ").or_else(|| l.strip_prefix("* ")).or_else(|| l.strip_prefix("• "))
        } else {
            None
        };
        let Some(item) = item else { continue };
        let item = item.trim().trim_matches('*').trim();
        let none = ["none", "geen", "n/a", "-"];
        if item.chars().count() < 3 || none.contains(&item.to_lowercase().as_str()) {
            continue;
        }
        let item: String = item.chars().take(300).collect();
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&item)) {
            out.push(item);
        }
    }
    out
}

// ---- finding the right notes ---------------------------------------------------------------------------

pub struct Doc {
    pub id: String,
    pub title: String,
    pub body: String,
    pub modified: u64,
}

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct AskSource {
    /// The number the answer cites it by: [1], [2]…
    pub n: u32,
    pub id: String,
    pub title: String,
    #[serde(skip)]
    #[ts(skip)]
    pub text: String,
}

const STOP: &[&str] = &[
    "the", "and", "for", "are", "was", "what", "which", "who", "how", "when", "where", "why", "did", "does", "with", "about", "from", "that", "this", "have", "has", "had", "you", "your", "can", "could", "would", "should", "all", "any", "tell", "show", "give", "find", "last", "next", "met", "een", "het", "de", "van", "voor", "dat", "dit", "wat", "wie", "waar", "wanneer", "waarom", "hoe", "welke", "met", "over", "zijn", "was", "waren", "heb", "heeft", "hebben", "kan", "kun", "kunnen", "moet", "mijn", "onze", "ons", "alle", "geef", "laat", "zien", "vertel", "naar", "ook", "nog", "maar", "als", "dan", "bij", "aan", "uit", "per", "wij", "we", "ik", "je", "jij", "is", "op", "in", "te", "er", "en", "of", "to", "of", "me", "my", "our", "do", "be", "it", "on", "in", "at", "is", "an", "a",
];

fn terms(question: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in question.split(|c: char| !c.is_alphanumeric()) {
        let w = w.to_lowercase();
        if w.chars().count() >= 2 && !STOP.contains(&w.as_str()) && !out.contains(&w) {
            out.push(w);
        }
    }
    out
}

fn hits(hay: &str, t: &str) -> usize {
    hay.matches(t).count()
}

/// The notes that best match the question, each reduced to its best passages, within `budget` characters.
pub fn retrieve(docs: &[Doc], question: &str, budget: usize) -> Vec<AskSource> {
    let ts = terms(question);
    let mut scored: Vec<(f64, &Doc)> = docs
        .iter()
        .map(|d| {
            let (title, body) = (d.title.to_lowercase(), d.body.to_lowercase());
            let mut s = 0.0;
            let mut distinct = 0;
            for t in &ts {
                let (th, bh) = (hits(&title, t), hits(&body, t));
                if th + bh > 0 {
                    distinct += 1;
                }
                s += th as f64 * 5.0 + (bh.min(8) as f64);
            }
            (s + distinct as f64 * 3.0, d)
        })
        .collect();
    if ts.is_empty() || scored.iter().all(|(s, _)| *s <= 0.0) {
        // nothing to match on ("summarize my week"): the most recent notes
        scored = docs.iter().map(|d| (d.modified as f64 / 1e15, d)).collect();
    }
    scored.retain(|(s, _)| *s > 0.0);
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(b.1.modified.cmp(&a.1.modified)));
    scored.truncate(MAX_NOTES);
    let per = (budget / scored.len().max(1)).clamp(1200, 6000);
    scored
        .into_iter()
        .enumerate()
        .map(|(i, (_, d))| AskSource { n: i as u32 + 1, id: d.id.clone(), title: d.title.clone(), text: passages(&d.body, &ts, per) })
        .collect()
}

/// The parts of a note most about the question, kept in their original order, at most `max` characters.
fn passages(body: &str, ts: &[String], max: usize) -> String {
    if body.chars().count() <= max {
        return body.trim().to_string();
    }
    // paragraphs of roughly 500 characters, cut at line ends
    let mut paras: Vec<String> = Vec::new();
    let mut cur = String::new();
    for l in body.lines() {
        if !cur.is_empty() && cur.len() + l.len() > 500 {
            paras.push(std::mem::take(&mut cur));
        }
        if !l.trim().is_empty() {
            cur.push_str(l);
            cur.push('\n');
        }
    }
    if !cur.is_empty() {
        paras.push(cur);
    }
    let mut ranked: Vec<(usize, usize)> = paras
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let low = p.to_lowercase();
            (i, ts.iter().map(|t| if low.contains(t.as_str()) { 10 + hits(&low, t).min(5) } else { 0 }).sum::<usize>() + if i == 0 { 1 } else { 0 })
        })
        .collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut chosen: Vec<usize> = Vec::new();
    let mut used = 0;
    for (i, s) in ranked {
        if s == 0 && !chosen.is_empty() {
            break;
        }
        if used + paras[i].len() > max {
            continue;
        }
        used += paras[i].len();
        chosen.push(i);
    }
    chosen.sort_unstable();
    chosen.iter().map(|&i| paras[i].trim().to_string()).collect::<Vec<_>>().join("\n…\n")
}

#[derive(Clone, Deserialize, TS)]
#[ts(export)]
pub struct AskTurn {
    /// "user" or "assistant".
    pub role: String,
    pub text: String,
}

/// What the user is looking at when they open the assistant on some page: the open note, task or event (or just the page).
#[derive(Clone, Deserialize, TS)]
#[ts(export)]
pub struct AskFocus {
    /// The note's id, so the answer can cite it and the window can open it.
    #[ts(optional)]
    pub id: Option<String>,
    pub title: String,
    pub text: String,
}

const MAX_FOCUS_CHARS: usize = 12_000;

/// Added to the system prompt when the assistant is used from a page: it may also write text and suggest tasks, always in
/// a fixed format the window turns into buttons (nothing is changed until the user presses one).
const WRITE_RULES: &str = " Source [1] is what the user is looking at right now (an open note, task or event); prefer it. You can also help write. When asked to write, rewrite, summarize or draft text for the note, answer with one short sentence and then the text itself inside a fenced block that starts with ```draft and ends with ```. When asked for tasks (or when the source holds to-dos to follow up), add one line per task, exactly `TASK: title | YYYY-MM-DD` (leave out the date when there is none). Never claim you have changed, saved or created anything: the user does that with buttons. Keep placeholders such as [email] or [phone] as they are.";

const SYSTEM: &str = "You are the assistant inside the user's private notes app. Answer ONLY from the numbered note excerpts you are given. Cite the notes you used like [1] or [2][3] right after the claim. A source called \"Your tasks\" lists the user's open tasks and to-dos: use it for questions about tasks and to-dos. If the notes do not contain the answer, say so plainly and do not guess; never present something as an answer when it does not answer the question. If the user says your last answer was wrong or asks you to try again, take their correction into account and answer again. Answer in the language of the question. Be concise and concrete. Format for easy reading in Markdown: short paragraphs, \"- \" bullet lists for facts, numbered lists for steps, **bold** for the key terms, `code` for file names and commands; no tables and no headings unless the answer is long.";

pub fn build_prompt(sources: &[AskSource], history: &[AskTurn], question: &str) -> String {
    let mut s = String::new();
    if sources.is_empty() {
        s.push_str("(No notes matched this question.)\n\n");
    } else {
        s.push_str("Note excerpts:\n\n");
        for x in sources {
            s.push_str(&format!("[{}] {}\n{}\n\n", x.n, x.title, x.text));
        }
    }
    let recent: Vec<&AskTurn> = history.iter().rev().take(MAX_HISTORY_TURNS).collect::<Vec<_>>().into_iter().rev().collect();
    if !recent.is_empty() {
        s.push_str("The conversation so far:\n");
        for t in recent {
            let who = if t.role == "user" { "User" } else { "Assistant" };
            s.push_str(&format!("{who}: {}\n", t.text.chars().take(3000).collect::<String>()));
        }
        s.push('\n');
    }
    s.push_str(&format!("Question: {}", question.trim()));
    s
}

// ---- the running assistant -----------------------------------------------------------------------------

#[derive(Clone, Serialize, TS)]
#[ts(export)]
pub struct AskStatus {
    /// "idle", "thinking" (loading the model, searching) or "answering".
    pub phase: String,
    pub answer: String,
    pub sources: Vec<AskSource>,
    pub error: Option<String>,
    /// Counts up with every question, so the window can tell a new answer from the last one.
    #[ts(type = "number")]
    pub job: u64,
    /// "local" or "claude": where the answer is written (and, for claude, where the passages were sent).
    pub engine: String,
    /// What Claude has looked up in your notes so far (only with Claude Code), in order.
    pub activity: Vec<String>,
}

#[derive(Default)]
struct Job {
    phase: &'static str,
    answer: String,
    sources: Vec<AskSource>,
    error: Option<String>,
    n: u64,
    /// "local" (the model on this computer) or "claude" (excerpts are sent to Anthropic, see claude.rs).
    engine: &'static str,
    /// What Claude Code has looked up so far, one short line per step.
    activity: Vec<String>,
}

/// A plain-words line for something Claude Code looked up; None for tools that do not need showing.
pub(crate) fn activity_line(tool: &str) -> Option<&'static str> {
    Some(match tool {
        "search_notes" => "Searched your notes",
        "read_note" => "Read a note",
        "list_tasks" => "Checked your tasks",
        "list_events" => "Checked your calendar",
        "get_overview" => "Looked at your vault",
        "list_tags_and_folders" => "Looked at folders and tags",
        "note_action_items" => "Found action items in a note",
        "tasks_for_note" => "Checked the tasks linked to a note",
        "get_briefing" => "Read your briefing",
        "list_product_ideas" => "Looked at product ideas",
        _ => return None,
    })
}

pub struct AskState {
    llm: Mutex<Option<(Llm, Instant)>>,
    job: Mutex<Job>,
}

impl AskState {
    pub fn new() -> AskState {
        AskState { llm: Mutex::new(None), job: Mutex::new(Job { phase: "idle", ..Job::default() }) }
    }

    fn status(&self) -> AskStatus {
        let j = self.job.lock().unwrap();
        AskStatus { phase: j.phase.to_string(), answer: j.answer.clone(), sources: j.sources.clone(), error: j.error.clone(), job: j.n, engine: if j.engine.is_empty() { "local".into() } else { j.engine.to_string() }, activity: j.activity.clone() }
    }

    /// Runs `f` with the model (started on first use, kept loaded for a few minutes so follow-up questions are quick).
    pub(crate) fn with_llm<T>(&self, meet: &MeetState, f: impl FnOnce(&mut Llm) -> Result<T, String>) -> Result<T, String> {
        if meet.is_busy() {
            return Err("wait until the current meeting or summary is finished".into());
        }
        let (path, _) = meet.llm_path()?;
        let mut guard = self.llm.lock().unwrap();
        if guard.is_none() {
            *guard = Some((Llm::start(&path)?, Instant::now()));
        }
        let (llm, used) = guard.as_mut().unwrap();
        let r = f(llm);
        *used = Instant::now();
        if r.is_err() {
            *guard = None; // a failed run may have left the helper in a bad state: start fresh next time
        }
        r
    }

    /// Frees the model's memory when nobody has asked anything for a while.
    pub fn unload_if_idle(&self) {
        if let Ok(mut g) = self.llm.try_lock() {
            if g.as_ref().is_some_and(|(_, t)| t.elapsed() > IDLE_UNLOAD) {
                *g = None;
            }
        }
    }
}

pub fn spawn_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        if let Some(a) = app.try_state::<Arc<AskState>>() {
            a.unload_if_idle();
        }
    });
}

fn docs_of(app: &tauri::AppHandle) -> Result<Vec<Doc>, String> {
    let notes = app.state::<Arc<Mutex<Notes>>>();
    let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
    Ok(g.search_docs().into_iter().map(|(id, title, body, modified)| Doc { id, title, body, modified }).collect())
}

// ---- tasks as a source ---------------------------------------------------------------------------------

/// The id of the "Your tasks" source; the window opens the Tasks page for it instead of a note.
pub const TASKS_ID: &str = "@tasks";

/// Does the question want the user's tasks (not only what is written in notes)?
pub fn wants_tasks(question: &str) -> bool {
    let q = question.to_lowercase();
    ["todo", "to-do", "to do", "task", "taak", "taken", "deadline", "overdue", "due ", "achterstallig", "open items", "action item", "actiepunt"].iter().any(|k| q.contains(k))
}

/// The open tasks (soonest first) and the to-dos written in the five newest notes, as one numbered source.
pub fn tasks_source(tasks: &[crate::service::TaskView], docs: &[Doc], n: u32) -> Option<AskSource> {
    let mut open: Vec<&crate::service::TaskView> = tasks.iter().filter(|t| t.status != "done").collect();
    open.sort_by(|a, b| (a.due.is_none(), &a.due).cmp(&(b.due.is_none(), &b.due)));
    let mut text = String::new();
    if !open.is_empty() {
        text.push_str("Open tasks (soonest first):\n");
        for t in open.iter().take(40) {
            let due = t.due.as_deref().map(|d| format!(", due {d}")).unwrap_or_default();
            text.push_str(&format!("- {} [{}{}]\n", t.title, t.status, due));
        }
    }
    let mut recent: Vec<&Doc> = docs.iter().collect();
    recent.sort_by(|a, b| b.modified.cmp(&a.modified));
    let mut written = String::new();
    for d in recent.into_iter().take(5) {
        for item in action_items(&d.body).into_iter().take(8) {
            written.push_str(&format!("- {item} (from the note \"{}\")\n", d.title));
        }
    }
    if !written.is_empty() {
        text.push_str("\nTo-dos written in recent notes (not tasks yet):\n");
        text.push_str(&written);
    }
    (!text.is_empty()).then(|| AskSource { n, id: TASKS_ID.into(), title: "Your tasks".into(), text })
}

/// The passages the answer is written from: the best matching notes, and for questions about to-dos also the user's tasks.
fn gather_sources(docs: &[Doc], tasks: &[crate::service::TaskView], history: &[AskTurn], question: &str, all_notes: bool, budget: usize, focus: Option<&AskFocus>) -> Vec<AskSource> {
    // the note in front of the user is not searched twice: it is added whole below
    let others: Vec<Doc>;
    let docs = match focus.and_then(|f| f.id.as_deref()) {
        Some(id) => { others = docs.iter().filter(|d| d.id != id).map(|d| Doc { id: d.id.clone(), title: d.title.clone(), body: d.body.clone(), modified: d.modified }).collect(); &others[..] }
        None => docs,
    };
    let mut sources = retrieve(docs, &search_text(history, question), budget);
    if all_notes && (wants_tasks(question) || history.iter().rev().take(2).any(|t| t.role == "user" && wants_tasks(&t.text))) {
        if let Some(s) = tasks_source(tasks, docs, 1) {
            sources.insert(0, s);
        }
    }
    if let Some(f) = focus.filter(|f| !f.text.trim().is_empty()) {
        let text: String = f.text.chars().take(MAX_FOCUS_CHARS).collect();
        sources.insert(0, AskSource { n: 0, id: f.id.clone().unwrap_or_else(|| "@focus".into()), title: f.title.clone(), text });
    }
    for (i, x) in sources.iter_mut().enumerate() {
        x.n = i as u32 + 1;
    }
    sources
}

/// What to search the notes for: a short follow-up ("no, the other one") is searched together with the question before it.
pub fn search_text(history: &[AskTurn], question: &str) -> String {
    if terms(question).len() >= 4 {
        return question.to_string();
    }
    match history.iter().rev().find(|t| t.role == "user") {
        Some(prev) => format!("{} {}", prev.text, question),
        None => question.to_string(),
    }
}

/// Jira issues as searchable documents: the id is the task id ("j:ABC-1"), so a source chip can open the issue in Jira.
fn jira_docs(issues: &[crate::service::TaskView]) -> Vec<Doc> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    issues
        .iter()
        .map(|t| {
            let status = t.notes.lines().next().unwrap_or("").trim_start_matches("Jira · ");
            let mut body = format!("Jira issue. Status: {status}.");
            if t.priority > 0 {
                body.push_str(&format!(" Priority: {}.", ["", "low", "medium", "high"].get(usize::from(t.priority)).copied().unwrap_or("")));
            }
            if let Some(d) = &t.due {
                body.push_str(&format!(" Due: {d}."));
            }
            Doc { id: t.id.clone(), title: t.title.clone(), body, modified: now }
        })
        .collect()
}

pub type AskShared<'a> = State<'a, Arc<AskState>>;

#[tauri::command]
pub fn ask_status(a: AskShared) -> AskStatus {
    a.status()
}

/// Starts answering a question from your notes, or from the one note `note` (a single meeting, for example). The answer is written as it comes: read it with `ask_status`.
#[tauri::command]
pub fn ask_start(app: tauri::AppHandle, a: AskShared, question: String, history: Vec<AskTurn>, note: Option<String>, focus: Option<AskFocus>) -> Result<(), String> {
    let question = question.trim().to_string();
    if question.is_empty() || question.chars().count() > 2000 {
        return Err("write a question of up to 2000 characters".into());
    }
    let claude = app.state::<Arc<crate::claude::ClaudeState>>().active();
    {
        let mut j = a.job.lock().unwrap();
        if j.phase != "idle" {
            return Err("still answering the last question".into());
        }
        *j = Job { phase: "thinking", n: j.n + 1, engine: if claude.is_some() { "claude" } else { "local" }, ..Job::default() };
    }
    let (app2, a2) = (app.clone(), a.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let result = (|| -> Result<(), String> {
            let mut docs = docs_of(&app2)?;
            if let Some(id) = &note {
                docs.retain(|d| &d.id == id);
                if docs.is_empty() {
                    return Err("that note was not found".into());
                }
            }
            let all_notes = note.is_none();
            let mut tasks = if all_notes { app2.state::<Arc<Mutex<Notes>>>().lock().map(|g| g.list_tasks()).unwrap_or_default() } else { vec![] };
            // The product you are working on: only its notes and tasks (and its Jira projects and Confluence spaces) are used.
            let product = app2.state::<Arc<crate::products::ProductsState>>().active();
            if all_notes {
                let scope = app2.state::<Arc<Mutex<Notes>>>().lock().ok().and_then(|g| app2.state::<Arc<crate::products::ProductsState>>().active_members(&g));
                if let Some((n, t)) = scope {
                    docs.retain(|d| n.contains(&d.id));
                    tasks.retain(|x| t.contains(&x.id));
                }
            }
            // Your Jira issues: always for the model on this computer; for Claude only when you allowed it (Settings > Ask with Claude).
            if all_notes && (claude.is_none() || app2.state::<Arc<crate::claude::ClaudeState>>().share_jira()) {
                let mut issues = app2.state::<Arc<crate::jira::Jira>>().task_views();
                if let Some(p) = product.as_ref().filter(|p| !p.jira_projects.is_empty()) {
                    issues.retain(|t| p.jira_projects.iter().any(|k| t.id.trim_start_matches("j:").starts_with(&format!("{k}-"))));
                }
                docs.extend(jira_docs(&issues));
                tasks.extend(issues);
            }
            // Confluence pages from the spaces you chose: one search for this question, title and a short excerpt only. Claude only when you allowed it.
            if all_notes && app2.state::<Arc<crate::confluence::Confluence>>().has_spaces() && (claude.is_none() || app2.state::<Arc<crate::confluence::Confluence>>().share_claude()) {
                if let Some(creds) = app2.state::<Arc<crate::jira::Jira>>().creds() {
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
                    // A failed search never stops the answer: the notes are still used.
                    for p in app2.state::<Arc<crate::confluence::Confluence>>().search_in(&creds, &question, product.as_ref().map(|p| p.confluence_spaces.as_slice()).unwrap_or(&[])).unwrap_or_default() {
                        docs.push(Doc { id: p.id, title: p.title, body: format!("Confluence page. {}", p.excerpt), modified: now });
                    }
                }
            }
            // Notebooks kept away from Claude: their notes and tasks never go into what is sent. Only Claude is limited; the local model may read them.
            let keep_private = !app2.state::<Arc<crate::claude::ClaudeState>>().private_books().is_empty() && claude.is_some();
            if keep_private {
                let books = app2.state::<Arc<crate::claude::ClaudeState>>().private_books();
                let (hidden_notes, hidden_tasks) = app2.state::<Arc<Mutex<Notes>>>().lock().map(|g| g.ids_in_books(&books)).unwrap_or_default();
                if note.as_ref().is_some_and(|id| hidden_notes.contains(id)) {
                    return Err("This note is in a notebook you keep away from Claude. Turn Claude off for this question, or change that in Settings > Ask with Claude.".into());
                }
                docs.retain(|d| !hidden_notes.contains(&d.id));
                tasks.retain(|t| !hidden_tasks.contains(&t.id));
            }
            if let Some(c) = claude {
                // Claude: the same passages, with personal details masked, answered outside this computer (see claude.rs).
                let sources = gather_sources(&docs, &tasks, &history, &question, all_notes, MAX_CONTEXT_CHARS, focus.as_ref());
                {
                    let mut j = a2.job.lock().unwrap();
                    j.sources = sources.clone();
                    j.phase = "answering";
                }
                let masked: Vec<AskSource> = sources.iter().map(|s| AskSource { text: crate::claude::mask_personal(&s.text), title: crate::claude::mask_personal(&s.title), ..s.clone() }).collect();
                let turns: Vec<AskTurn> = history.iter().map(|t| AskTurn { role: t.role.clone(), text: crate::claude::mask_personal(&t.text) }).collect();
                let user = build_prompt(&masked, &turns, &crate::claude::mask_personal(&question));
                // Claude Code may also look things up in Noteforge itself, read-only: a private server that lives only for this answer.
                let seen = a2.clone();
                let observer: Arc<dyn Fn(&crate::mcp::Audit) + Send + Sync> = Arc::new(move |au| {
                    if let Some(line) = activity_line(&au.tool) {
                        if let Ok(mut j) = seen.job.lock() { j.activity.push(line.to_string()); }
                    }
                });
                let share_jira = app2.state::<Arc<crate::claude::ClaudeState>>().share_jira();
                let access = if c.cli.is_some() && c.lookup && !keep_private { crate::scoped_access(&app2, Some(observer), share_jira).ok() } else { None };
                let grant = access.as_ref().map(|a| crate::claude::Grant { url: a.url.clone(), token: a.token.clone(), jira: share_jira });
                let system = format!("{SYSTEM}{}{}{}", if focus.is_some() { WRITE_RULES } else { "" }, if grant.is_some() { crate::claude::LOOKUP_RULES } else { "" }, if grant.is_some() && share_jira { crate::claude::JIRA_RULES } else { "" });
                let answer = crate::claude::complete(&c, &system, &user, 2000, grant.as_ref())?;
                drop(access);
                a2.job.lock().unwrap().answer = summary::strip_think(&answer);
                return Ok(());
            }
            let meet = app2.state::<MeetState>();
            let a3 = a2.clone();
            let focus2 = focus.clone();
            let system = if focus.is_some() { format!("{SYSTEM}{WRITE_RULES}") } else { SYSTEM.to_string() };
            let max_tokens = if focus.is_some() { 1400 } else { 900 };
            let q = question.clone();
            let h = history.clone();
            let qwen = meet_is_qwen(&app2);
            a2.with_llm(&meet, move |llm| {
                let budget = (llm.n_ctx as usize).saturating_sub(3500).max(2000) * 3;
                let sources = gather_sources(&docs, &tasks, &h, &q, all_notes, budget.min(MAX_CONTEXT_CHARS), focus2.as_ref());
                {
                    let mut j = a3.job.lock().unwrap();
                    j.sources = sources.clone();
                    j.phase = "answering";
                }
                let user = build_prompt(&sources, &h, &q);
                let no_think = if qwen { "\n/no_think" } else { "" };
                let mut raw = String::new();
                let mut shown = 0usize;
                llm.complete(&system, &format!("{user}{no_think}"), max_tokens, &mut |t| {
                    raw.push_str(t);
                    let clean = summary::strip_think(&raw);
                    if (clean.len() > shown && !raw.contains("<think>")) || raw.contains("</think>") {
                        a3.job.lock().unwrap().answer = clean.clone();
                        shown = clean.len();
                    }
                })
                .map(|_| ())
            })
        })();
        let mut j = a2.job.lock().unwrap();
        j.phase = "idle";
        if let Err(e) = result {
            j.error = Some(e);
        }
    });
    Ok(())
}

pub(crate) fn meet_is_qwen(app: &tauri::AppHandle) -> bool {
    app.state::<MeetState>().llm_path().map(|(_, q)| q).unwrap_or(false)
}

/// The to-dos written in a note (see `action_items`).
#[tauri::command]
pub fn note_tasks(app: tauri::AppHandle, id: String) -> Result<Vec<String>, String> {
    let notes = app.state::<Arc<Mutex<Notes>>>();
    let body = notes.lock().map_err(|_| "internal state is unavailable".to_string())?.get(&id)?.body;
    Ok(action_items(&body))
}

/// Asks the local model to find the tasks in a note (a transcript, say) that nobody wrote down as a to-do.
#[tauri::command]
pub async fn note_tasks_ai(app: tauri::AppHandle, a: AskShared<'_>, id: String) -> Result<Vec<String>, String> {
    let a2 = a.inner().clone();
    let app2 = app.clone();
    let _ = app.emit("ask-busy", ());
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
        let notes = app2.state::<Arc<Mutex<Notes>>>();
        let body = notes.lock().map_err(|_| "internal state is unavailable".to_string())?.get(&id)?.body;
        let meet = app2.state::<MeetState>();
        a2.with_llm(&meet, |llm| {
            let budget = (llm.n_ctx as usize).saturating_sub(3500).max(2000) * 3;
            let text: String = body.chars().take(budget.min(MAX_CONTEXT_CHARS)).collect();
            let sys = "You find tasks in meeting notes and transcripts. Output ONLY a list, one task per line, each line starting with \"- [ ] \". A task is something a person must still do after the meeting; do not list topics that were only discussed, things already done, or general remarks. Include the owner and the deadline in brackets when the text says them, like \"- [ ] Send the offer (Anna, Friday)\". Write each task in the language of the notes. If there are no tasks, output nothing.";
            let r = llm.complete(sys, &format!("{text}\n\nList the tasks."), 700, &mut |_| {})?;
            Ok(action_items(&summary::strip_think(&r)))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn every_tool_claude_may_use_has_a_plain_words_line() {
        for t in crate::claude::READ_TOOLS {
            assert!(activity_line(t).is_some(), "{t} is not shown to the user");
        }
        assert!(activity_line("create_note").is_none());
    }

    use super::*;

    #[test]
    fn action_items_come_from_checkboxes_and_the_action_section_but_not_from_done_items() {
        let body = "## Summary\n- not a task\n\n## Action items\n- [ ] Send the offer (Anna, Friday)\n- Call the bank\n- [x] Done thing\n\n## Notes\n- [ ] Book a room\n- [ ] send the offer (anna, friday)\n\n## Actiepunten\n- Geen\n* **Plan de release**\n";
        assert_eq!(action_items(body), ["Send the offer (Anna, Friday)", "Call the bank", "Book a room", "Plan de release"]);
        assert!(action_items("just text, no tasks").is_empty());
    }

    fn doc(id: &str, title: &str, body: &str, modified: u64) -> Doc {
        Doc { id: id.into(), title: title.into(), body: body.into(), modified }
    }

    #[test]
    fn the_notes_about_the_question_are_found_and_numbered() {
        let docs = vec![
            doc("a", "Grocery list", "milk, eggs, bread", 3),
            doc("b", "Payroll migration kickoff", "We decided to go live on 1 April. Testing is 90% done.", 2),
            doc("c", "Holiday", "Beach and sun", 1),
        ];
        let s = retrieve(&docs, "When do we go live with the payroll migration?", 10_000);
        assert_eq!(s[0].id, "b");
        assert_eq!(s[0].n, 1);
        assert!(s[0].text.contains("1 April"));
        assert!(s.iter().all(|x| x.id != "a"), "unrelated notes are not sent to the model");
    }

    #[test]
    fn a_question_without_matching_words_uses_the_most_recent_notes() {
        let docs = vec![doc("old", "Old", "x", 1), doc("new", "New", "y", 9)];
        let s = retrieve(&docs, "summarize my week", 10_000);
        assert_eq!(s[0].id, "new");
    }

    #[test]
    fn jira_issues_become_documents_that_a_question_can_find() {
        let issue = crate::service::TaskView { id: "j:PAY-7".into(), title: "PAY-7 Loontransparantie report".into(), notes: "Jira · In Progress\nhttps://x.atlassian.net/browse/PAY-7".into(), status: "doing".into(), priority: 3, due: Some("2026-12-31".into()), time: None, parent: None, book: None, tags: vec![], readonly: true };
        let docs = jira_docs(&[issue]);
        assert_eq!(docs[0].id, "j:PAY-7");
        assert!(docs[0].body.contains("Status: In Progress.") && docs[0].body.contains("Priority: high.") && docs[0].body.contains("Due: 2026-12-31."), "{}", docs[0].body);
        let found = retrieve(&docs, "what do we have on loontransparantie?", 5_000);
        assert_eq!(found[0].id, "j:PAY-7");
    }

    #[test]
    fn long_notes_are_reduced_to_the_passages_about_the_question() {
        let mut body = String::new();
        for i in 0..200 {
            body.push_str(&format!("Filler line number {i} about nothing in particular at all.\n"));
        }
        body.push_str("The budget for the Nmbrs integration is 40k euro.\n");
        for i in 0..200 {
            body.push_str(&format!("More filler {i} without any relevant content here.\n"));
        }
        let docs = vec![doc("big", "Long meeting", &body, 1)];
        let s = retrieve(&docs, "what is the budget for the nmbrs integration", 3000);
        assert!(s[0].text.contains("40k euro"));
        assert!(s[0].text.len() <= 6100);
    }

    #[test]
    fn the_prompt_has_numbered_sources_recent_history_and_the_question() {
        let src = vec![AskSource { n: 1, id: "b".into(), title: "Kickoff".into(), text: "Go live 1 April".into() }];
        let hist: Vec<AskTurn> = (0..10).map(|i| AskTurn { role: if i % 2 == 0 { "user".into() } else { "assistant".into() }, text: format!("turn {i}") }).collect();
        let p = build_prompt(&src, &hist, " When? ");
        assert!(p.contains("[1] Kickoff\nGo live 1 April"));
        assert!(p.contains("turn 9") && !p.contains("turn 3"));
        assert!(p.ends_with("Question: When?"));
        assert!(build_prompt(&[], &[], "x").contains("No notes matched"));
    }

    fn task(title: &str, status: &str, due: Option<&str>) -> crate::service::TaskView {
        crate::service::TaskView { id: title.into(), title: title.into(), notes: String::new(), status: status.into(), priority: 0, due: due.map(str::to_string), time: None, parent: None, book: None, tags: vec![], readonly: false }
    }

    #[test]
    fn todo_questions_get_the_tasks_as_a_source() {
        assert!(wants_tasks("List recent todos") && wants_tasks("Welke taken zijn achterstallig?") && !wants_tasks("What are customers asking for?"));
        let docs = vec![doc("m1", "Call", "## Action items\n- [ ] Send the quote\n", 9)];
        let tasks = vec![task("Pay invoice", "todo", Some("2026-12-20")), task("Old", "done", None), task("Someday", "todo", None), task("Early", "doing", Some("2026-12-19"))];
        let s = tasks_source(&tasks, &docs, 3).unwrap();
        assert_eq!((s.n, s.id.as_str(), s.title.as_str()), (3, TASKS_ID, "Your tasks"));
        let (early, pay, some) = (s.text.find("Early").unwrap(), s.text.find("Pay invoice").unwrap(), s.text.find("Someday").unwrap());
        assert!(early < pay && pay < some, "soonest first, undated last: {}", s.text);
        assert!(!s.text.contains("Old") && s.text.contains("Send the quote") && s.text.contains("\"Call\""));
        assert!(tasks_source(&[], &[], 1).is_none());
    }

    #[test]
    fn a_short_follow_up_is_searched_with_the_question_before_it() {
        let hist = vec![AskTurn { role: "user".into(), text: "What did Acme ask for in the harbour call?".into() }, AskTurn { role: "assistant".into(), text: "x".into() }];
        assert_eq!(search_text(&hist, "no, the other one"), "What did Acme ask for in the harbour call? no, the other one");
        assert_eq!(search_text(&hist, "Which invoices are overdue for Acme this month?"), "Which invoices are overdue for Acme this month?");
        assert_eq!(search_text(&[], "no"), "no");
    }

    #[test]
    fn the_open_note_comes_first_whole_and_is_not_searched_twice() {
        let docs = vec![doc("a", "Plan", "Ship the payroll migration in April.", 5), doc("b", "Payroll notes", "payroll payroll details", 4), doc("c", "Other", "nothing", 3)];
        let focus = AskFocus { id: Some("a".into()), title: "Plan".into(), text: "Unsaved edit: ship in May.".into() };
        let s = gather_sources(&docs, &[], &[], "What about the payroll migration?", true, 20_000, Some(&focus));
        assert_eq!((s[0].n, s[0].id.as_str(), s[0].text.as_str()), (1, "a", "Unsaved edit: ship in May."), "the live text, not the saved file");
        assert_eq!(s.iter().filter(|x| x.id == "a").count(), 1);
        assert!(s.iter().any(|x| x.id == "b") && s.iter().enumerate().all(|(i, x)| x.n == i as u32 + 1));
        // a page without text adds nothing; a long note is cut
        let page = AskFocus { id: None, title: "Board".into(), text: String::new() };
        assert!(gather_sources(&docs, &[], &[], "payroll", true, 20_000, Some(&page)).iter().all(|x| x.title != "Board"));
        let long = AskFocus { id: None, title: "Long".into(), text: "x".repeat(MAX_FOCUS_CHARS + 500) };
        assert_eq!(gather_sources(&docs, &[], &[], "payroll", true, 20_000, Some(&long))[0].text.chars().count(), MAX_FOCUS_CHARS);
        assert!(WRITE_RULES.contains("```draft") && WRITE_RULES.contains("TASK:"));
    }

    /// Real model, real helper: `NOTEFORGE_HELPER_DIR=target/release NF_LLM=/path/model.gguf cargo test -p noteforge-app -- --ignored ask_real`
    #[test]
    #[ignore]
    fn ask_real_model_answers_from_the_notes_and_finds_tasks() {
        let Ok(model) = std::env::var("NF_LLM") else { return };
        let mut llm = Llm::start(std::path::Path::new(&model)).expect("model starts");
        let docs = vec![
            doc("n1", "Payroll migration kickoff", "## Summary\nWe decided to go live on 1 April if the two blocking bugs are fixed.\n\n## Action items\n- [ ] Fix the rounding bug (Anna, 12 March)\n- [ ] Book the test environment (Bram)\n", 5),
            doc("n2", "Groceries", "milk, eggs, bread", 4),
            doc("n3", "Offsite planning", "Venue: the old harbour. Budget 4000 euro. Date: 20 June.", 3),
        ];
        let q = "Wanneer gaan we live met de payroll migratie?";
        let src = retrieve(&docs, q, 20_000);
        assert_eq!(src[0].id, "n1");
        let ans = llm.complete(SYSTEM, &build_prompt(&src, &[], q), 300, &mut |_| {}).unwrap();
        let ans = summary::strip_think(&ans);
        println!("ANSWER: {ans}");
        assert!(ans.to_lowercase().contains("april"), "{ans}");
        assert!(ans.contains("[1]"), "cites the note: {ans}");
        let tasks = llm.complete("You find tasks. Output ONLY lines starting with \"- [ ] \".", "Anna sends the offer on Friday. Bram will book the room. We talked about the weather.\n\nList the tasks.", 200, &mut |_| {}).unwrap();
        let found = action_items(&summary::strip_think(&tasks));
        println!("TASKS: {found:?}");
        assert!(found.len() >= 2);
    }
}
