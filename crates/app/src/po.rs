//! Product ideas for a product owner: the local language model reads your recent meeting notes and
//! transcripts and lists feature ideas that people asked for or complained about. Ideas that are already on
//! your Jira list (the issues loaded in Settings > Atlassian) are marked, so you do not add them twice.
//! The text goes to the model on this computer and nowhere else. The last finished run is kept in `po-ideas.json`
//! in the app data folder (same protection as the notes: use full-disk encryption), so the page is not empty
//! after a restart and the next run can mark ideas that are new.
//! Jira is only read: turning an idea into a story is done by copying it or making a task.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use noteforge_meet::summary;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{Manager, State};
use ts_rs::TS;

use crate::ask::{meet_is_qwen, AskShared};
use crate::meetapp::MeetState;
use crate::service::Notes;

const MAX_NOTES: usize = 15;
const MAX_CHUNKS_PER_NOTE: usize = 3;
const MAX_CHUNK_CHARS: usize = 24_000;
const MAX_IDEAS_PER_CHUNK: usize = 8;

const MAX_CONFLUENCE_PAGES: usize = 8;
const SYSTEM: &str = "You help a product owner. From a meeting transcript or notes, find product feature ideas: things users, customers or colleagues ask for, complain about, or wish they could do, and problems that a new capability would solve. Output ONLY lines in this exact format, one per idea:\nIDEA: <short feature name> | <who needs it and why, in one sentence> | <a short exact quote from the text> | <pain or request>\nUse pain when the person describes a problem or frustration without asking for anything specific, and request when they ask for or propose a specific capability.\nDo not list tasks for people, bugs that are already being fixed, or topics that were only discussed. Write in the language of the text, but copy the quote exactly as written. If there are no ideas, output nothing.";

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoSource {
    pub id: String,
    pub title: String,
    /// The customer this call or note is about (from its `customer/…` tag); empty when it has none.
    #[serde(default)]
    pub customer: String,
    /// The segment of that customer (from its `segment/…` tag); empty when it has none.
    #[serde(default)]
    pub segment: String,
    /// When the note was last changed, in milliseconds since 1970 (for a meeting: when it was written).
    #[serde(default)]
    #[ts(type = "number")]
    pub date_ms: u64,
    /// Where to open it when it is not a note (a Confluence page); empty for notes.
    #[serde(default)]
    pub url: String,
}

/// One piece of proof for an idea: what was said, and in which call or note.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoEvidence {
    pub source: PoSource,
    pub quote: String,
    /// The quote really occurs in that note.
    pub quote_found: bool,
    /// "pain" (a problem described), "request" (a specific ask) or empty when unknown.
    #[serde(default)]
    pub kind: String,
}

/// The product the person works on, so the finder looks for ideas for it only. Stored in `po-product.json`.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default, TS)]
#[ts(export)]
pub struct PoProduct {
    pub name: String,
    /// One or two sentences: who uses it and what it is for.
    pub about: String,
}

/// The extra rules added to the model's instructions when a product is set. Empty when it is not.
fn product_rules(p: &PoProduct) -> String {
    if p.name.trim().is_empty() {
        return String::new();
    }
    let about = if p.about.trim().is_empty() { String::new() } else { format!(" About it: {}", p.about.trim()) };
    format!("\nThe person who reads your ideas is the product owner of \"{}\".{about} Only list ideas that fit this product. Ignore ideas about other products, internal company matters and general chat.", p.name.trim())
}

/// A Confluence page that already seems to cover an idea.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoDoc {
    pub title: String,
    pub url: String,
}

pub const CUSTOMER_PREFIX: &str = "customer/";
pub const SEGMENT_PREFIX: &str = "segment/";

/// The customer and segment from a note's tag names (`customer/Acme`, `segment/Enterprise`).
pub fn research_meta(tag_names: &[String]) -> (String, String) {
    let find = |prefix: &str| tag_names.iter().find_map(|t| t.strip_prefix(prefix)).map(|v| v.trim().to_string()).unwrap_or_default();
    (find(CUSTOMER_PREFIX), find(SEGMENT_PREFIX))
}

#[derive(Clone, Serialize, Deserialize, Debug, TS)]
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
    /// Not in the previous saved run (always false when there was no previous run).
    #[serde(default)]
    pub is_new: bool,
    /// What you decided: "", "planned", "done" or "rejected". Remembered between runs.
    #[serde(default)]
    pub status: String,
    /// In how many runs (this one included) an idea like this came up.
    #[serde(default = "one")]
    pub runs: u32,
    /// The proof: one quote per call or note where it came up.
    #[serde(default)]
    pub evidence: Vec<PoEvidence>,
    /// Confluence pages (in the spaces chosen in Settings) that seem to cover this idea already. Empty when Confluence is not set up.
    #[serde(default)]
    pub docs: Vec<PoDoc>,
    /// The README, changelog or a recent commit of one of the product's repositories already covers this idea.
    #[serde(default)]
    pub built: Option<crate::repos::PoBuilt>,
}

fn one() -> u32 {
    1
}

// ---- reading what the model wrote ----------------------------------------------------------------------

#[derive(Clone)]
struct Raw {
    title: String,
    why: String,
    quote: String,
    quote_found: bool,
    kind: String,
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
        let kind = match plain(parts.next().unwrap_or("")).as_str() {
            "pain" => "pain",
            "request" => "request",
            _ => "",
        }
        .to_string();
        out.push(Raw { title, why, quote, quote_found, kind });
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

/// The words that count when comparing an idea with other text.
pub fn idea_tokens(s: &str) -> HashSet<String> {
    tokens(s)
}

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
                if !raw.quote.is_empty() && !idea.evidence.iter().any(|e| e.source.id == src.id && plain(&e.quote) == plain(&raw.quote)) {
                    idea.evidence.push(PoEvidence { source: src.clone(), quote: raw.quote.clone(), quote_found: raw.quote_found, kind: raw.kind.clone() });
                }
                if !idea.sources.contains(&src) {
                    idea.sources.push(src);
                }
                if !idea.quote_found && raw.quote_found {
                    idea.quote = raw.quote;
                    idea.quote_found = true;
                }
            }
            None => out.push((
                PoIdea {
                    evidence: if raw.quote.is_empty() { vec![] } else { vec![PoEvidence { source: src.clone(), quote: raw.quote.clone(), quote_found: raw.quote_found, kind: raw.kind.clone() }] },
                    title: raw.title, why: raw.why, quote: raw.quote, quote_found: raw.quote_found, sources: vec![src], similar_key: None, similar_title: None, is_new: false, status: String::new(), runs: 1, docs: vec![], built: None,
                },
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

/// Marks the ideas that the product's repositories seem to cover already.
fn mark_built(ideas: &mut [PoIdea], repos: &[crate::repos::RepoDigest]) {
    if repos.is_empty() {
        return;
    }
    for idea in ideas {
        idea.built = crate::repos::built_match(&idea.title, repos);
    }
}

/// Marks the ideas that were not in the previous run (nothing is marked when there was no previous run).
fn mark_new(ideas: &mut [PoIdea], previous: &[String]) {
    if previous.is_empty() {
        return;
    }
    let old: Vec<HashSet<String>> = previous.iter().map(|t| tokens(t)).collect();
    for idea in ideas {
        let t = tokens(&idea.title);
        idea.is_new = !previous.iter().zip(&old).any(|(p, tp)| plain(p) == plain(&idea.title) || { let (n, r) = overlap(&t, tp); n >= 2 && r >= 0.6 });
    }
}

fn similar(a: &str, ta: &HashSet<String>, b: &str) -> bool {
    if plain(a) == plain(b) {
        return true;
    }
    let (n, r) = overlap(ta, &tokens(b));
    n >= 2 && r >= 0.6
}

/// Gives each idea the status you chose for it (or for an idea with a similar title), and makes a decided idea not "new".
fn apply_marks(ideas: &mut [PoIdea], marks: &HashMap<String, String>) {
    for idea in ideas {
        let t = tokens(&idea.title);
        idea.status = marks.iter().find(|(k, _)| similar(&idea.title, &t, k)).map(|(_, v)| v.clone()).unwrap_or_default();
        if !idea.status.is_empty() {
            idea.is_new = false;
        }
    }
}

/// How many runs (this one included) an idea like this came up in; `history` holds the titles of the earlier runs.
fn count_runs(ideas: &mut [PoIdea], history: &[Vec<String>]) {
    for idea in ideas {
        let t = tokens(&idea.title);
        idea.runs = 1 + history.iter().filter(|run| run.iter().any(|p| similar(&idea.title, &t, p))).count() as u32;
    }
}

const MAX_HISTORY: usize = 12;

/// What is kept between runs.
#[derive(Serialize, Deserialize, Default)]
struct Saved {
    saved_ms: u64,
    ideas: Vec<PoIdea>,
    notes_read: Vec<PoSource>,
    /// Your decision per idea (key: the idea title in lower case).
    #[serde(default)]
    marks: HashMap<String, String>,
    /// The idea titles of the last finished runs, oldest first.
    #[serde(default)]
    history: Vec<Vec<String>>,
}

fn load_saved(path: &PathBuf) -> Option<Saved> {
    crate::sealed::read_json(path)
}

/// The last saved run for other parts of the app (the MCP server): ideas with your decisions applied, and when it was saved.
pub fn saved_run(dir: &std::path::Path) -> Option<(u64, Vec<PoIdea>)> {
    saved_run_file(&dir.join("po-ideas.json"))
}

fn saved_run_file(path: &PathBuf) -> Option<(u64, Vec<PoIdea>)> {
    let s = load_saved(path)?;
    let mut ideas = s.ideas;
    apply_marks(&mut ideas, &s.marks);
    Some((s.saved_ms, ideas))
}

fn save_saved(path: &PathBuf, s: &Saved) {
    let _ = crate::sealed::write_json(path, s); // a failed save only means the page is empty after a restart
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
    /// When the shown run was saved (milliseconds since 1970), if it was.
    #[ts(type = "number | null")]
    pub saved_ms: Option<u64>,
    /// The product the person works on (may be empty).
    pub product: PoProduct,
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
    saved_ms: Option<u64>,
    loaded: bool,
}

#[derive(Default)]
pub struct PoState {
    job: Mutex<Job>,
    cancel: AtomicBool,
    path: Mutex<Option<PathBuf>>,
    dir: PathBuf,
    pub(crate) marks: Mutex<HashMap<String, String>>,
    product: Mutex<PoProduct>,
    product_path: Option<PathBuf>,
    history: Mutex<Vec<Vec<String>>>,
}

pub type PoShared<'a> = State<'a, Arc<PoState>>;

impl PoState {
    pub fn open(dir: &std::path::Path) -> PoState {
        let path = dir.join("po-ideas.json");
        let saved = load_saved(&path).unwrap_or_default();
        let mut history = saved.history;
        if history.is_empty() && !saved.ideas.is_empty() {
            history.push(saved.ideas.iter().map(|i| i.title.clone()).collect()); // a file from before the history existed
        }
        let product_path = dir.join("po-product.json");
        let product = std::fs::read(&product_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        PoState { path: Mutex::new(Some(path)), dir: dir.to_path_buf(), product: Mutex::new(product), product_path: Some(product_path), marks: Mutex::new(saved.marks), history: Mutex::new(history), ..PoState::default() }
    }

    fn path(&self) -> Option<PathBuf> {
        self.path.lock().unwrap().clone()
    }

    /// The app data folder (the extra research files live next to the saved runs).
    pub fn dir(&self) -> &std::path::Path {
        &self.dir
    }

    pub fn is_running(&self) -> bool {
        self.job.lock().unwrap().running
    }

    /// Shows the saved run, decisions and history of another product (`None`: all products). Not while a run is going.
    pub fn switch(&self, product: Option<&str>) -> Result<(), String> {
        let mut j = self.job.lock().unwrap();
        if j.running {
            return Err("Find ideas is still running: stop it first".into());
        }
        let path = self.dir.join(match product {
            Some(id) => format!("po-ideas-{id}.json"),
            None => "po-ideas.json".into(),
        });
        let saved = load_saved(&path).unwrap_or_default();
        let mut history = saved.history;
        if history.is_empty() && !saved.ideas.is_empty() {
            history.push(saved.ideas.iter().map(|i| i.title.clone()).collect());
        }
        *self.marks.lock().unwrap() = saved.marks;
        *self.history.lock().unwrap() = history;
        *self.path.lock().unwrap() = Some(path);
        *j = Job::default(); // the saved run of that product is loaded by the next status
        Ok(())
    }

    /// Writes the shown run, your decisions and the history to disk. A failed save only means the page is empty after a restart.
    fn persist(&self, saved_ms: u64, ideas: &[PoIdea], notes_read: &[PoSource]) {
        if let Some(path) = self.path() {
            save_saved(&path, &Saved { saved_ms, ideas: ideas.to_vec(), notes_read: notes_read.to_vec(), marks: self.marks.lock().unwrap().clone(), history: self.history.lock().unwrap().clone() });
        }
    }

    pub fn status(&self) -> PoStatus {
        let mut j = self.job.lock().unwrap();
        if !j.loaded && j.n == 0 {
            j.loaded = true; // the saved run of an earlier session, shown until a new run starts
            if let Some(s) = self.path().as_ref().and_then(load_saved) {
                j.ideas = s.ideas;
                j.notes_read = s.notes_read;
                j.saved_ms = Some(s.saved_ms);
                j.done = true;
            }
        }
        PoStatus {
            phase: if j.running { "running" } else { "idle" }.into(),
            progress: j.progress.clone(),
            ideas: j.ideas.clone(),
            notes_read: j.notes_read.clone(),
            jira_issues: j.jira_issues,
            error: j.error.clone(),
            job: j.n,
            done: j.done,
            saved_ms: j.saved_ms,
            product: self.product.lock().unwrap().clone(),
        }
    }

    pub fn product(&self) -> PoProduct {
        self.product.lock().unwrap().clone()
    }

    pub fn set_product(&self, name: &str, about: &str) -> Result<(), String> {
        let (name, about) = (name.trim(), about.trim());
        if name.chars().count() > 80 || about.chars().count() > 400 {
            return Err("keep the name under 80 and the description under 400 characters".into());
        }
        let p = PoProduct { name: name.into(), about: about.into() };
        if let Some(path) = &self.product_path {
            std::fs::write(path, serde_json::to_vec_pretty(&p).map_err(|e| e.to_string())?).map_err(|_| "could not save the product".to_string())?;
        }
        *self.product.lock().unwrap() = p;
        Ok(())
    }
}

#[tauri::command]
pub fn po_status(p: PoShared) -> PoStatus {
    p.status()
}

/// Remembers what you decided about an idea: "", "planned", "done" or "rejected" (an empty string forgets it).

impl PoState {
    /// Remembers what you decided about an idea: "", "planned", "done" or "rejected" (an empty string forgets it).
    pub fn set_mark(&self, title: &str, status: &str) -> Result<(), String> {
    if !["", "planned", "done", "rejected"].contains(&status) {
        return Err("unknown status".into());
    }
    let key = plain(title);
    {
        let mut m = self.marks.lock().unwrap();
        if status.is_empty() { m.remove(&key); } else { m.insert(key.clone(), status.to_string()); }
    }
    let (saved_ms, ideas, notes) = {
        let mut j = self.job.lock().unwrap();
        for i in j.ideas.iter_mut().filter(|i| plain(&i.title) == key) {
            i.status = status.to_string();
            if !status.is_empty() { i.is_new = false; }
        }
        (j.saved_ms, j.ideas.clone(), j.notes_read.clone())
    };
    if let Some(ms) = saved_ms {
        self.persist(ms, &ideas, &notes);
    } else if let Some(path) = self.path() {
        // no finished run to show: only the decisions are written
        save_saved(&path, &Saved { marks: self.marks.lock().unwrap().clone(), history: self.history.lock().unwrap().clone(), ..Saved::default() });
    }
    Ok(())
    }
}

#[tauri::command]
pub fn po_set_status(p: PoShared, title: String, status: String) -> Result<(), String> {
    p.set_mark(&title, &status)
}

#[tauri::command]
pub fn po_set_product(p: PoShared, name: String, about: String) -> Result<PoStatus, String> {
    p.set_product(&name, &about)?;
    Ok(p.status())
}

/// The saved ideas of one product, for the roll-up across products.
#[derive(Serialize, TS)]
#[ts(export)]
pub struct PoRollupItem {
    pub product_id: String,
    pub ideas: Vec<PoIdea>,
}

/// The last saved ideas of every product (with decisions applied), so they can be compared side by side.
#[tauri::command]
pub fn po_rollup(po: PoShared, products: crate::products::ProductsShared) -> Vec<PoRollupItem> {
    products
        .status()
        .products
        .into_iter()
        .filter_map(|p| saved_run_file(&po.dir.join(format!("po-ideas-{}.json", p.id))).map(|(_, ideas)| PoRollupItem { product_id: p.id, ideas }))
        .collect()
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
    let active = app.state::<Arc<crate::products::ProductsState>>().active();
    let (docs, meta) = {
        let notes = app.state::<Arc<Mutex<Notes>>>();
        let g = notes.lock().map_err(|_| "internal state is unavailable".to_string())?;
        let scope = app.state::<Arc<crate::products::ProductsState>>().active_members(&g);
        let tag_names: HashMap<String, String> = g.sidebar().tags.into_iter().map(|t| (t.id, t.name)).collect();
        let meta: HashMap<String, (String, String)> = g
            .list(&crate::service::Filter { kind: "all".into(), ..Default::default() }, None)
            .into_iter()
            .map(|n| (n.id, research_meta(&n.tags.iter().filter_map(|t| tag_names.get(t).cloned()).collect::<Vec<_>>())))
            .collect();
        let mut docs = g.search_docs();
        if let Some((n, _)) = &scope {
            docs.retain(|d| n.contains(&d.0)); // only the notes of the active product
        }
        (docs, meta)
    };
    let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let cutoff = now_ms.saturating_sub(days as u64 * 86_400_000);
    let mut meetings: Vec<_> = docs.into_iter().filter(|d| (crate::products::in_meetings(&d.0) || meta.get(&d.0).is_some_and(|m| !m.0.is_empty())) && d.3 >= cutoff).collect(); // calls, and any note about a customer
    meetings.sort_by(|x, y| y.3.cmp(&x.3));
    meetings.truncate(MAX_NOTES);
    if meetings.is_empty() {
        return Err(format!("there are no meeting notes from the last {days} days; record a meeting first or choose more days"));
    }
    let issues: Vec<(String, String)> = app
        .state::<Arc<crate::jira::Jira>>()
        .task_views()
        .into_iter()
        .filter(|t| active.as_ref().is_none_or(|a| a.jira_projects.is_empty() || a.jira_projects.iter().any(|k| t.id.trim_start_matches("j:").starts_with(&format!("{k}-")))))
        .map(|t| {
            let key = t.id.trim_start_matches("j:").to_string();
            let title = t.title.strip_prefix(&key).unwrap_or(&t.title).trim().to_string();
            (key, title)
        })
        .collect();
    let product = match &active {
        Some(a) => PoProduct { name: a.name.clone(), about: a.about.clone() },
        None => p.product(),
    };
    let previous: Vec<String> = p.history.lock().unwrap().last().cloned().unwrap_or_default();
    let earlier: Vec<Vec<String>> = p.history.lock().unwrap().clone();
    let marks: HashMap<String, String> = p.marks.lock().unwrap().clone();
    {
        let mut j = p.job.lock().unwrap();
        if j.running {
            return Err("already looking for ideas".into());
        }
        *j = Job { running: true, progress: "Loading the model…".into(), jira_issues: issues.len(), n: j.n + 1, loaded: true, ..Job::default() };
    }
    p.cancel.store(false, Ordering::SeqCst);
    let spaces_of_product: Vec<String> = active.as_ref().map(|a| a.confluence_spaces.clone()).unwrap_or_default();
    let repo_paths: Vec<String> = active.as_ref().map(|a| a.repos.clone()).unwrap_or_default();
    let (app2, p2, a2) = (app.clone(), p.inner().clone(), a.inner().clone());
    tauri::async_runtime::spawn_blocking(move || {
        let repo_digests = crate::repos::digests(&repo_paths); // read once: what the product's repositories already do
        let system = format!("{SYSTEM}{}", product_rules(&product));
        let meet = app2.state::<MeetState>();
        let qwen = meet_is_qwen(&app2);
        // Recently changed pages of the Confluence spaces you chose are read like meeting notes (by the model on this computer only).
        let mut meetings = meetings;
        let mut urls: HashMap<String, String> = HashMap::new();
        {
            let conf = app2.state::<Arc<crate::confluence::Confluence>>();
            if conf.use_for_ideas() {
                if let Some(creds) = app2.state::<Arc<crate::jira::Jira>>().creds() {
                    p2.job.lock().unwrap().progress = "Reading Confluence pages…".into();
                    match conf.recent_pages(&creds, days, MAX_CONFLUENCE_PAGES, MAX_CHUNK_CHARS, &spaces_of_product) {
                        Ok(pages) => {
                            for pg in pages {
                                urls.insert(pg.id.clone(), pg.url);
                                meetings.push((pg.id, pg.title, pg.text, pg.modified_ms));
                            }
                        }
                        Err(e) => p2.job.lock().unwrap().error = Some(format!("Confluence was skipped: {e}")),
                    }
                }
            }
        }
        let total = meetings.len();
        let result = a2.with_llm(&meet, |llm| {
            let chunk_chars = ((llm.n_ctx as usize).saturating_sub(3000).max(2000) * 3).min(MAX_CHUNK_CHARS);
            let mut found: Vec<(Raw, PoSource)> = Vec::new();
            for (k, (id, title, body, date_ms)) in meetings.iter().enumerate() {
                if p2.cancel.load(Ordering::SeqCst) {
                    break;
                }
                p2.job.lock().unwrap().progress = format!("Reading {} of {}: {}", k + 1, total, title);
                let (customer, segment) = meta.get(id).cloned().unwrap_or_default();
                let src = PoSource { id: id.clone(), title: title.clone(), customer, segment, date_ms: *date_ms, url: urls.get(id).cloned().unwrap_or_default() };
                for piece in chunks(body, chunk_chars, MAX_CHUNKS_PER_NOTE) {
                    if p2.cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    let no_think = if qwen { "\n/no_think" } else { "" };
                    let raw = llm.complete(&system, &format!("{piece}\n\nList the feature ideas.{no_think}"), 700, &mut |_| {})?;
                    for r in parse_ideas(&summary::strip_think(&raw), &piece) {
                        found.push((r, src.clone()));
                    }
                }
                let mut ideas = merge(found.clone());
                mark_known(&mut ideas, &issues);
                mark_built(&mut ideas, &repo_digests);
                mark_new(&mut ideas, &previous);
                apply_marks(&mut ideas, &marks);
                count_runs(&mut ideas, &earlier);
                let mut j = p2.job.lock().unwrap();
                j.ideas = ideas;
                j.notes_read.push(src);
            }
            Ok(())
        });
        // What Confluence already says about each idea (read-only search from this computer; nothing goes to the model).
        if result.is_ok() && !p2.cancel.load(Ordering::SeqCst) {
            let titles: Vec<String> = p2.job.lock().unwrap().ideas.iter().map(|i| i.title.clone()).collect();
            if let Some(creds) = app2.state::<Arc<crate::jira::Jira>>().creds() {
                let conf = app2.state::<Arc<crate::confluence::Confluence>>();
                if conf.has_spaces() {
                    let found: Vec<Vec<PoDoc>> = titles.iter().map(|t| conf.search_all(&creds, t, &spaces_of_product).unwrap_or_default().into_iter().take(3).map(|p| PoDoc { title: p.title, url: p.url }).collect()).collect();
                    for (idea, docs) in p2.job.lock().unwrap().ideas.iter_mut().zip(found) {
                        idea.docs = docs;
                    }
                }
            }
        }
        let mut j = p2.job.lock().unwrap();
        j.running = false;
        j.done = result.is_ok();
        if result.is_ok() && !p2.cancel.load(Ordering::SeqCst) {
            let now = chrono::Utc::now().timestamp_millis().max(0) as u64;
            j.saved_ms = Some(now);
            {
                let mut h = p2.history.lock().unwrap();
                h.push(j.ideas.iter().map(|i| i.title.clone()).collect());
                let extra = h.len().saturating_sub(MAX_HISTORY);
                h.drain(..extra);
            }
            p2.persist(now, &j.ideas, &j.notes_read);
        }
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

    #[test]
    fn customer_and_segment_come_from_prefixed_tags() {
        let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(research_meta(&names(&["work", "customer/Acme", "segment/Enterprise"])), ("Acme".into(), "Enterprise".into()));
        assert_eq!(research_meta(&names(&["work"])), (String::new(), String::new()));
        assert_eq!(research_meta(&names(&["customer/ Bram BV "])).0, "Bram BV");
    }

    #[test]
    fn every_call_that_raised_an_idea_keeps_its_own_quote_as_evidence() {
        let raw = |t: &str, q: &str, found: bool| Raw { title: t.into(), why: "why".into(), quote: q.into(), quote_found: found, kind: String::new() };
        let s = |id: &str, c: &str| PoSource { id: id.into(), title: id.into(), customer: c.into(), segment: "Enterprise".into(), date_ms: 5, url: String::new() };
        let ideas = merge(vec![
            (raw("Export schedules to Excel", "we need Excel export", true), s("a", "Acme")),
            (raw("Excel export of schedules", "please add Excel export", true), s("b", "Bram")),
            (raw("Excel export of schedules", "please add Excel export", true), s("b", "Bram")),
        ]);
        assert_eq!(ideas.len(), 1);
        assert_eq!(ideas[0].sources.len(), 2);
        assert_eq!(ideas[0].evidence.len(), 2, "one quote per source, no repeats");
        assert_eq!(ideas[0].evidence[1].source.customer, "Bram");
    }

    #[test]
    fn ideas_missing_from_the_previous_run_are_new_and_a_run_is_saved_and_loaded() {
        let idea = |t: &str| PoIdea { title: t.into(), why: String::new(), quote: String::new(), quote_found: false, sources: vec![], similar_key: None, similar_title: None, is_new: false, status: String::new(), runs: 1, evidence: vec![], docs: vec![], built: None };
        let mut ideas = vec![idea("Export schedules to Excel"), idea("Single sign-on with own identity provider")];
        mark_new(&mut ideas, &["Excel export of schedules".to_string(), "Export schedules to Excel".to_string()]);
        assert_eq!((ideas[0].is_new, ideas[1].is_new), (false, true));
        let mut none = vec![idea("Anything")];
        mark_new(&mut none, &[]);
        assert!(!none[0].is_new, "no previous run: nothing is new");

        let dir = std::env::temp_dir().join(format!("nf-po-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = PoState::open(&dir);
        assert!(!p.status().done);
        save_saved(&p.path().unwrap(), &Saved { saved_ms: 5, ideas, notes_read: vec![PoSource { id: "a".into(), title: "A".into(), customer: String::new(), segment: String::new(), date_ms: 0, url: String::new() }], ..Saved::default() });
        let again = PoState::open(&dir).status();
        assert!(again.done && again.ideas.len() == 2 && again.saved_ms == Some(5) && again.notes_read.len() == 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decisions_are_remembered_for_similar_ideas_and_runs_are_counted() {
        let idea = |t: &str| PoIdea { title: t.into(), why: String::new(), quote: String::new(), quote_found: false, sources: vec![], similar_key: None, similar_title: None, is_new: true, status: String::new(), runs: 1, evidence: vec![], docs: vec![], built: None };
        let mut ideas = vec![idea("Export schedules to Excel"), idea("Single sign-on")];
        let marks: HashMap<String, String> = [("excel export of schedules".to_string(), "rejected".to_string())].into_iter().collect();
        apply_marks(&mut ideas, &marks);
        assert_eq!((ideas[0].status.as_str(), ideas[0].is_new), ("rejected", false));
        assert_eq!((ideas[1].status.as_str(), ideas[1].is_new), ("", true));
        count_runs(&mut ideas, &[vec!["Schedules export to Excel".into()], vec!["Something else".into()], vec!["Export schedules to Excel".into()]]);
        assert_eq!((ideas[0].runs, ideas[1].runs), (3, 1));
    }

    fn src(id: &str) -> PoSource {
        PoSource { id: id.into(), title: id.into(), customer: String::new(), segment: String::new(), date_ms: 0, url: String::new() }
    }

    #[test]
    fn an_idea_line_can_say_whether_it_is_a_pain_or_a_request() {
        let r = parse_ideas("IDEA: Bulk export | admins | we export by hand every month | Pain\nIDEA: Single sign-on | IT | we need single sign-on now | request\nIDEA: Dark mode | someone | I like dark things a lot | whatever\nIDEA: Audit trail | people | who changed this entry | ", "we export by hand every month. we need single sign-on now. I like dark things a lot. who changed this entry");
        assert_eq!(r.iter().map(|x| x.kind.as_str()).collect::<Vec<_>>(), vec!["pain", "request", "", ""]);
    }

    #[test]
    fn every_product_keeps_its_own_decisions_and_the_run_cannot_be_switched_while_it_goes() {
        let d = std::env::temp_dir().join(format!("nf-po-switch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let p = PoState::open(&d);
        p.switch(Some("pa")).unwrap();
        p.set_mark("Bulk export", "rejected").unwrap();
        p.switch(Some("pb")).unwrap();
        assert!(p.marks.lock().unwrap().is_empty(), "another product starts clean");
        p.set_mark("Dark mode", "planned").unwrap();
        p.switch(Some("pa")).unwrap();
        assert_eq!(p.marks.lock().unwrap().get("bulk export").map(String::as_str), Some("rejected"));
        assert!(p.marks.lock().unwrap().get("dark mode").is_none());
        p.switch(None).unwrap();
        assert!(p.marks.lock().unwrap().is_empty(), "all products is its own, separate run");
        p.job.lock().unwrap().running = true;
        assert!(p.switch(Some("pa")).is_err());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn the_product_is_remembered_and_shapes_the_instructions() {
        assert_eq!(product_rules(&PoProduct::default()), "");
        let r = product_rules(&PoProduct { name: "Payslip portal".into(), about: "HR admins publish payslips.".into() });
        assert!(r.contains("\"Payslip portal\"") && r.contains("HR admins publish payslips.") && r.contains("Only list ideas that fit this product"));
        let d = std::env::temp_dir().join(format!("nf-po-product-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = PoState::open(&d);
        assert_eq!(p.product(), PoProduct::default());
        p.set_product("  Payslip portal ", "For HR admins").unwrap();
        assert_eq!(PoState::open(&d).product(), PoProduct { name: "Payslip portal".into(), about: "For HR admins".into() });
        assert!(p.set_product(&"x".repeat(81), "").is_err());
        let _ = std::fs::remove_dir_all(d);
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
        let raw = |t: &str, q: bool| Raw { title: t.into(), why: "w".into(), quote: "quote".into(), quote_found: q, kind: String::new() };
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
        let raw = |t: &str, w: &str| Raw { title: t.into(), why: w.into(), quote: String::new(), quote_found: false, kind: String::new() };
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

    /// Real model on a transcript from a file (for example a made-up call): `NF_TRANSCRIPT=/path/transcript.txt` as above.
    #[test]
    #[ignore]
    fn po_real_ideas_from_a_transcript_file() {
        let (Ok(model), Ok(file)) = (std::env::var("NF_LLM"), std::env::var("NF_TRANSCRIPT")) else { return };
        let text = std::fs::read_to_string(file).expect("transcript");
        let mut llm = noteforge_meet::llm::Llm::start(std::path::Path::new(&model)).expect("model starts");
        let raw = llm.complete(SYSTEM, &format!("{text}\n\nList the feature ideas."), 700, &mut |_| {}).unwrap();
        let raw = summary::strip_think(&raw);
        println!("RAW: {raw}");
        for i in &parse_ideas(&raw, &text) { println!("IDEA: {} | why: {} | quote: \"{}\" | quote_found={}", i.title, i.why, i.quote, i.quote_found); }
    }
}
