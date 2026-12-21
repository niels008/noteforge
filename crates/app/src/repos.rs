//! Code repositories of a product: what is already built, read from folders where the repository is cloned.
//!
//! Strictly read-only and local: Noteforge runs a few `git` queries (branch, tags, commit subjects) and reads the README,
//! the changelog and the names of the files in `docs/`. It never fetches or pulls, never reads source files, never
//! records who wrote a commit (only the subject lines), and needs no token. The summary is used to show what a product
//! already does, to mark ideas that look built, and (with the model on this computer) to suggest what to build next.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use ts_rs::TS;

const MAX_FILE: u64 = 96 * 1024;
const RECENT_DAYS: u32 = 90;
const MAX_RECENT: usize = 40;
const MAX_CAPS: usize = 80;
const MAX_REPOS: usize = 10;
const READMES: [&str; 5] = ["README.md", "Readme.md", "readme.md", "README", "README.txt"];
const CHANGELOGS: [&str; 5] = ["CHANGELOG.md", "Changelog.md", "CHANGES.md", "HISTORY.md", "RELEASES.md"];
/// Headings that say nothing about what the product does.
const GENERIC: [&str; 18] = [
    "license", "licence", "install", "installation", "contributing", "table of contents", "contents", "build", "building", "development", "requirements", "getting started", "usage", "support", "faq", "security", "changelog", "unreleased",
];

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct RepoRelease {
    pub name: String,
    /// The day the tag was made, as `YYYY-MM-DD`.
    pub date: String,
}

/// What one repository tells about the product. Never holds author names or e-mail addresses.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, Default, TS)]
#[ts(export)]
pub struct RepoDigest {
    pub path: String,
    pub name: String,
    pub branch: String,
    /// When the latest commit was made, in milliseconds since 1970 (0 when unknown).
    #[ts(type = "number")]
    pub last_commit_ms: u64,
    pub commits_90d: u32,
    /// The newest tags, newest first.
    pub releases: Vec<RepoRelease>,
    /// The first paragraph of the README.
    pub summary: String,
    /// Headings and bullet points from the README and the changelog: what the product says it can do.
    pub capabilities: Vec<String>,
    /// Subject lines of the commits of the last 90 days (no authors), newest first.
    pub recent: Vec<String>,
    /// Markdown files in `docs/`.
    pub docs: Vec<String>,
    /// Why this repository could not be read; empty when it could.
    pub error: Option<String>,
}

/// An idea that seems to be built already, and where that shows.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoBuilt {
    pub repo: String,
    /// The README or changelog line, or the commit subject, that matches.
    pub line: String,
    /// "docs" (README or changelog) or "commit".
    pub kind: String,
}

// ---- reading a repository -------------------------------------------------------------------------------

/// Checks that `path` is a folder with a git repository in it and returns its canonical path.
pub fn check_repo(path: &str) -> Result<PathBuf, String> {
    let p = path.trim();
    if p.is_empty() || p.len() > 1024 || p.contains('\0') {
        return Err("enter the folder where the repository is cloned".into());
    }
    let canon = std::fs::canonicalize(p).map_err(|_| "that folder does not exist".to_string())?;
    if !canon.is_dir() {
        return Err("that is not a folder".into());
    }
    if !canon.join(".git").exists() {
        return Err("that folder is not the top of a git repository (there is no .git in it)".into());
    }
    Ok(canon)
}

/// Runs one read-only git query. Nothing here touches the network or asks for a password.
fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(["--no-pager", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .map_err(|_| "git is not installed or cannot be started".to_string())?;
    if !out.status.success() {
        let e = String::from_utf8_lossy(&out.stderr);
        return Err(e.lines().next().unwrap_or("git failed").trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// A small text file of the repository, only when it really is inside it (a link pointing elsewhere is not followed).
fn read_inside(repo: &Path, name: &str) -> Option<String> {
    let f = std::fs::canonicalize(repo.join(name)).ok()?;
    if !f.starts_with(repo) || !f.is_file() || std::fs::metadata(&f).ok()?.len() > MAX_FILE {
        return None;
    }
    let bytes = std::fs::read(&f).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn first_file(repo: &Path, names: &[&str]) -> Option<String> {
    names.iter().find_map(|n| read_inside(repo, n))
}

/// Markdown stripped to plain words: no emphasis, code ticks or link targets.
fn strip_md(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find('[') {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 1..];
        match (tail.find("]("), tail.find(')')) {
            (Some(a), Some(b)) if a < b => {
                out.push_str(&tail[..a]);
                rest = &tail[b + 1..];
            }
            _ => {
                out.push('[');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    out.replace("**", "").replace("__", "").replace('`', "").trim().to_string()
}

fn short(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max { s.to_string() } else { format!("{}…", s.chars().take(max).collect::<String>().trim_end()) }
}

/// The first prose paragraph after the title.
pub fn summary_of(readme: &str) -> String {
    let mut para: Vec<String> = Vec::new();
    for line in readme.lines() {
        let t = line.trim();
        let skip = t.is_empty() || t.starts_with('#') || t.starts_with('<') || t.starts_with("![") || t.starts_with("[![") || t.starts_with("---") || t.starts_with("```") || t.starts_with('|');
        if skip {
            if !para.is_empty() {
                break;
            }
            continue;
        }
        para.push(strip_md(t));
    }
    short(&para.join(" "), 500)
}

/// Headings and bullet points that describe what the product does.
pub fn capabilities_from(text: &str, into: &mut Vec<String>) {
    let mut seen: HashSet<String> = into.iter().map(|s| s.to_lowercase()).collect();
    let mut in_code = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        let item = if let Some(h) = t.strip_prefix("### ").or_else(|| t.strip_prefix("## ")) {
            let h = strip_md(h);
            if GENERIC.contains(&h.to_lowercase().as_str()) || h.chars().count() < 4 { continue } else { h }
        } else if let Some(b) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")) {
            let b = strip_md(b.trim_start_matches("[ ] ").trim_start_matches("[x] "));
            if b.chars().count() < 12 { continue } else { short(&b, 140) }
        } else {
            continue;
        };
        if seen.insert(item.to_lowercase()) {
            into.push(item);
            if into.len() >= MAX_CAPS {
                return;
            }
        }
    }
}

fn day(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// Reads one repository. A folder that cannot be read gives a digest with `error` set, so one bad path never hides the others.
pub fn digest(path: &str) -> RepoDigest {
    match crate::hosting::parse_remote(path) {
        Ok(Some(remote)) => return crate::hosting::digest_remote(&remote),
        Err(e) => return RepoDigest { path: path.trim().to_string(), name: path.trim().to_string(), error: Some(e), ..Default::default() },
        Ok(None) => {}
    }
    let repo = match check_repo(path) {
        Ok(r) => r,
        Err(e) => return RepoDigest { path: path.trim().to_string(), name: Path::new(path.trim()).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), error: Some(e), ..Default::default() },
    };
    let mut d = RepoDigest { path: repo.to_string_lossy().into_owned(), name: repo.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), ..Default::default() };
    match git(&repo, &["rev-parse", "--abbrev-ref", "HEAD"]) {
        Ok(b) => d.branch = b.trim().to_string(),
        Err(e) => {
            d.error = Some(format!("git could not read this repository: {e}"));
            return d;
        }
    }
    d.last_commit_ms = git(&repo, &["log", "-1", "--format=%ct"]).ok().and_then(|s| s.trim().parse::<u64>().ok()).map(|s| s * 1000).unwrap_or(0);
    let since = format!("--since={RECENT_DAYS}.days");
    d.commits_90d = git(&repo, &["rev-list", "--count", &since, "HEAD"]).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
    let mut seen = HashSet::new();
    d.recent = git(&repo, &["log", &since, "--no-merges", "-n", "400", "--format=%s"])
        .unwrap_or_default()
        .lines()
        .map(|l| short(l, 140))
        .filter(|l| !l.is_empty() && seen.insert(l.to_lowercase()))
        .take(MAX_RECENT)
        .collect();
    d.releases = git(&repo, &["for-each-ref", "--sort=-creatordate", "--count=5", "--format=%(refname:short)|%(creatordate:unix)", "refs/tags"])
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let (n, t) = l.split_once('|')?;
            Some(RepoRelease { name: short(n, 60), date: day(t.trim().parse::<i64>().ok()? * 1000) })
        })
        .collect();
    if let Some(readme) = first_file(&repo, &READMES) {
        d.summary = summary_of(&readme);
        capabilities_from(&readme, &mut d.capabilities);
    }
    if let Some(log) = first_file(&repo, &CHANGELOGS) {
        capabilities_from(&log.chars().take(12_000).collect::<String>(), &mut d.capabilities);
    }
    if let Ok(rd) = std::fs::read_dir(repo.join("docs")) {
        let mut docs: Vec<String> = rd.flatten().filter_map(|e| e.file_name().into_string().ok()).filter(|n| n.to_lowercase().ends_with(".md")).collect();
        docs.sort();
        docs.truncate(30);
        d.docs = docs;
    }
    d
}

// ---- which ideas look built --------------------------------------------------------------------------------

fn words(s: &str) -> HashSet<String> {
    crate::po::idea_tokens(s)
}

/// Does `title` look like something these repositories already do? Looks at README/changelog lines first, then commit subjects:
/// a match needs two shared words that cover most of the title.
pub fn built_match(title: &str, repos: &[RepoDigest]) -> Option<PoBuilt> {
    let mine = words(title);
    if mine.len() < 2 {
        return None;
    }
    let fits = |line: &str| {
        let theirs = words(line);
        let n = mine.intersection(&theirs).count();
        n >= 2 && n as f32 / mine.len() as f32 >= 0.6
    };
    for r in repos.iter().filter(|r| r.error.is_none()) {
        if let Some(l) = r.capabilities.iter().find(|l| fits(l)) {
            return Some(PoBuilt { repo: r.name.clone(), line: l.clone(), kind: "docs".into() });
        }
    }
    for r in repos.iter().filter(|r| r.error.is_none()) {
        if let Some(l) = r.recent.iter().find(|l| fits(l)) {
            return Some(PoBuilt { repo: r.name.clone(), line: l.clone(), kind: "commit".into() });
        }
    }
    None
}

/// The digests of the repositories of a product (the ones that could be read come first in the list as they were added).
pub fn digests(paths: &[String]) -> Vec<RepoDigest> {
    paths.iter().take(MAX_REPOS).map(|p| digest(p)).collect()
}

// ---- commands ------------------------------------------------------------------------------------------------

type ProductsShared<'a> = State<'a, Arc<crate::products::ProductsState>>;

/// Sets the repositories of a product (folders on this computer). Every folder must be a git repository.
#[tauri::command]
pub fn products_set_repos(p: ProductsShared, id: String, repos: Vec<String>) -> Result<crate::products::ProductsStatus, String> {
    if repos.len() > MAX_REPOS {
        return Err(format!("at most {MAX_REPOS} repositories per product"));
    }
    let mut clean: Vec<String> = Vec::new();
    for r in repos.iter().filter(|r| !r.trim().is_empty()) {
        let canon = match crate::hosting::parse_remote(r)? {
            Some(remote) => crate::hosting::canonical(&remote), // a repository on GitHub or Azure DevOps: read with your token when it is used
            None => check_repo(r)?.to_string_lossy().into_owned(),
        };
        if !clean.contains(&canon) {
            clean.push(canon);
        }
    }
    p.set_repos(&id, clean)?;
    Ok(p.status())
}

/// What each repository of a product says, read now (nothing is stored).
#[tauri::command]
pub async fn repos_digest(p: ProductsShared<'_>, id: String) -> Result<Vec<RepoDigest>, String> {
    let paths = p.repos_of(&id)?;
    tauri::async_runtime::spawn_blocking(move || digests(&paths)).await.map_err(|e| e.to_string())
}

/// One thing the product could do next, and why.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct PoNext {
    pub title: String,
    pub why: String,
}

const NEXT_SYSTEM: &str = "You help a product owner decide what to build next. You get what the product already does (from its repository) and what customers asked for. Pick the requests that the product does NOT do yet and that look most valuable. Output ONLY lines in this exact format, at most 5:\nNEXT: <short feature name> | <why it is worth building, in one sentence, citing the request>\nDo not repeat something the product already does. If nothing is missing, output nothing.";

pub fn parse_next(answer: &str) -> Vec<PoNext> {
    answer
        .lines()
        .filter_map(|l| {
            let l = l.trim().trim_start_matches(['-', '*', ' ']);
            let rest = l.strip_prefix("NEXT:")?;
            let mut parts = rest.splitn(2, '|');
            let title = short(parts.next()?.trim(), 80);
            let why = short(parts.next().unwrap_or("").trim(), 240);
            (!title.is_empty()).then_some(PoNext { title, why })
        })
        .take(5)
        .collect()
}

/// Asks the model on this computer which customer requests (the ideas of the last run) are not built yet, given what the repositories say.
#[tauri::command]
pub async fn repos_suggest(app: tauri::AppHandle, p: ProductsShared<'_>, po: crate::po::PoShared<'_>, a: crate::ask::AskShared<'_>, id: String) -> Result<Vec<PoNext>, String> {
    let paths = p.repos_of(&id)?;
    if paths.is_empty() {
        return Err("add a repository to this product first".into());
    }
    let requests: Vec<String> = po
        .status()
        .ideas
        .iter()
        .filter(|i| i.built.is_none() && i.similar_key.is_none() && i.status != "done" && i.status != "rejected")
        .take(15)
        .map(|i| format!("- {} ({}; asked in {} meeting(s))", i.title, i.why, i.sources.len()))
        .collect();
    if requests.is_empty() {
        return Err("there are no open customer requests yet: use Find ideas on this page first".into());
    }
    let (a2, app2) = (a.inner().clone(), app.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let digs = digests(&paths);
        let mut known: Vec<String> = Vec::new();
        for d in digs.iter().filter(|d| d.error.is_none()) {
            known.extend(d.capabilities.iter().take(40).map(|c| format!("- {c}")));
            known.extend(d.recent.iter().take(15).map(|c| format!("- (recent change) {c}")));
        }
        let prompt = format!("What the product already does:\n{}\n\nWhat customers asked for:\n{}\n\nWhich of the requests are not built yet?", known.join("\n"), requests.join("\n"));
        let meet = app2.state::<crate::meetapp::MeetState>();
        let no_think = if crate::ask::meet_is_qwen(&app2) { "\n/no_think" } else { "" };
        a2.with_llm(&meet, |llm| llm.complete(NEXT_SYSTEM, &format!("{prompt}{no_think}"), 600, &mut |_| {}))
            .map(|raw| parse_next(&noteforge_meet::summary::strip_think(&raw)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) {
        let ok = Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"]).args(args).output().unwrap();
        assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
    }

    fn sample_repo(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("nf-repo-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("docs")).unwrap();
        std::fs::write(dir.join("README.md"), "# Payslip portal\n\n[![build](x)](y)\n\nHR admins publish payslips and employees read them.\n\n## What you can do\n- **Publish payslips** to every employee in one click\n- Export payroll runs to a spreadsheet file\n\n## License\nMIT\n").unwrap();
        std::fs::write(dir.join("CHANGELOG.md"), "## 1.2\n- Added two-factor sign-in for employees\n").unwrap();
        std::fs::write(dir.join("docs/setup.md"), "x").unwrap();
        std::fs::write(dir.join("secret.env"), "TOKEN=abc").unwrap();
        run(&dir, &["init", "-q"]);
        run(&dir, &["add", "."]);
        run(&dir, &["commit", "-q", "-m", "Add bulk payslip publishing"]);
        std::fs::write(dir.join("a.txt"), "1").unwrap();
        run(&dir, &["add", "."]);
        run(&dir, &["commit", "-q", "-m", "Fix rounding in overtime report"]);
        run(&dir, &["tag", "v1.2.0"]);
        dir
    }

    #[test]
    fn a_repository_is_summarised_without_authors_or_secrets() {
        let dir = sample_repo("digest");
        let d = digest(dir.to_str().unwrap());
        assert_eq!(d.error, None);
        assert_eq!(d.summary, "HR admins publish payslips and employees read them.");
        assert!(d.capabilities.iter().any(|c| c == "Publish payslips to every employee in one click"));
        assert!(d.capabilities.iter().any(|c| c.contains("two-factor sign-in")));
        assert!(!d.capabilities.iter().any(|c| c.to_lowercase() == "license"));
        assert_eq!(d.recent, vec!["Fix rounding in overtime report".to_string(), "Add bulk payslip publishing".to_string()]);
        assert_eq!(d.commits_90d, 2);
        assert_eq!(d.releases.len(), 1);
        assert_eq!(d.releases[0].name, "v1.2.0");
        assert_eq!(d.docs, vec!["setup.md".to_string()]);
        let all = format!("{d:?}");
        assert!(!all.contains("Test") && !all.contains("example.com"), "no author names or addresses");
        assert!(!all.contains("TOKEN") && !all.contains("abc"), "other files are never read");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn folders_that_are_not_repositories_are_refused_and_do_not_hide_the_others() {
        assert!(check_repo("").is_err());
        assert!(check_repo("/no/such/folder/at/all").is_err());
        let plain = std::env::temp_dir().join(format!("nf-plain-{}", std::process::id()));
        std::fs::create_dir_all(&plain).unwrap();
        assert!(check_repo(plain.to_str().unwrap()).unwrap_err().contains("not the top of a git repository"));
        let good = sample_repo("mixed");
        let list = digests(&[plain.to_string_lossy().into_owned(), good.to_string_lossy().into_owned()]);
        assert!(list[0].error.is_some());
        assert!(list[1].error.is_none());
        let _ = std::fs::remove_dir_all(plain);
        let _ = std::fs::remove_dir_all(good);
    }

    #[test]
    fn ideas_that_are_built_are_recognised_from_the_readme_or_a_commit() {
        let dir = sample_repo("built");
        let repos = vec![digest(dir.to_str().unwrap())];
        let a = built_match("Publish payslips in bulk", &repos).unwrap();
        assert_eq!(a.kind, "docs");
        assert_eq!(a.line, "Publish payslips to every employee in one click");
        let b = built_match("Fix overtime rounding report", &repos).unwrap();
        assert_eq!(b.kind, "commit");
        assert_eq!(built_match("Dark mode for the mobile app", &repos), None);
        assert_eq!(built_match("Payslips", &repos), None, "one word is not enough");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn markdown_is_reduced_to_plain_words() {
        assert_eq!(strip_md("**Bold** and [a link](http://x.y) with `code`"), "Bold and a link with code");
        let mut caps = vec![];
        capabilities_from("```\n- not a feature in code\n```\n- A real feature worth listing\n- short\n## Install\n## Sign-in with Touch ID\n", &mut caps);
        assert_eq!(caps, vec!["A real feature worth listing".to_string(), "Sign-in with Touch ID".to_string()]);
    }

    #[test]
    fn the_models_next_steps_are_parsed() {
        let n = parse_next("NEXT: Bulk export | Harbor asked for it twice\n- NEXT: Dark mode | two customers\nnoise\nNEXT: |");
        assert_eq!(n, vec![PoNext { title: "Bulk export".into(), why: "Harbor asked for it twice".into() }, PoNext { title: "Dark mode".into(), why: "two customers".into() }]);
    }
}
