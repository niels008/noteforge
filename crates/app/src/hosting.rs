//! Repositories on GitHub and Azure DevOps, read with an access token you create yourself (read-only).
//!
//! Only two fixed hosts are ever contacted (`api.github.com` and `dev.azure.com`), always over https, with no redirects,
//! so the token cannot be sent anywhere else. The token lives in the system's secure store, never in a file or a log, and
//! is only used for GET requests. Like local clones, a remote repository gives a `RepoDigest`: README and changelog lines,
//! commit subjects of the last 90 days (never authors), release tags and the file names in `docs/`.

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::repos::{capabilities_from, summary_of, RepoDigest, RepoRelease};
use crate::secrets::{KeyStore, OsKeyStore};

const GITHUB: &str = "github-token";
const AZURE: &str = "azure-devops-token";
const RECENT_DAYS: i64 = 90;
const MAX_RECENT: usize = 40;

#[derive(Clone, Debug, PartialEq)]
pub enum Remote {
    Github { owner: String, repo: String },
    Ado { org: String, project: String, repo: String },
}

/// A name on either service: letters, digits, `.`, `_`, `-` and (for Azure DevOps projects) spaces.
fn valid_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' ')) && !s.starts_with(' ') && !s.ends_with(' ')
}

fn unescape(s: &str) -> String {
    s.replace("%20", " ")
}

/// `github:owner/repo`, `ado:org/project/repo` and the web or clone addresses of both become a `Remote`.
/// `Ok(None)` means "this is a folder on this computer"; an error means it looks remote but is not valid.
pub fn parse_remote(input: &str) -> Result<Option<Remote>, String> {
    let s = input.trim();
    let bad = || "use github:owner/repo, or the address of the repository on github.com or dev.azure.com".to_string();
    let (kind, rest) = if let Some(r) = s.strip_prefix("github:") {
        ("github-short", r.to_string())
    } else if let Some(r) = s.strip_prefix("ado:") {
        ("ado", r.to_string())
    } else if let Some(r) = s.strip_prefix("https://") {
        let r = r.split_once('@').filter(|(u, _)| !u.contains('/')).map(|(_, rest)| rest).unwrap_or(r); // https://org@dev.azure.com/…
        if let Some(p) = r.strip_prefix("github.com/") {
            ("github", p.to_string())
        } else if let Some(p) = r.strip_prefix("dev.azure.com/") {
            ("ado-url", p.to_string())
        } else {
            return Err(bad());
        }
    } else if s.starts_with("http://") || s.starts_with("git@") || s.starts_with("ssh://") {
        return Err(bad());
    } else {
        return Ok(None);
    };
    let clean = |p: &str| unescape(p.split(['?', '#']).next().unwrap_or("")).trim_matches('/').to_string();
    let parts: Vec<String> = clean(&rest).split('/').map(String::from).collect();
    match kind {
        "github" | "github-short" => {
            let repo = parts.get(1).map(|r| r.trim_end_matches(".git").to_string()).unwrap_or_default();
            // the short form is exactly owner/repo; a web address may continue (/tree/main/docs), which is ignored
            if parts.len() < 2 || (kind == "github-short" && parts.len() != 2) || !valid_name(&parts[0]) || !valid_name(&repo) || parts[0].contains(' ') || repo.contains(' ') {
                return Err(bad());
            }
            Ok(Some(Remote::Github { owner: parts[0].clone(), repo }))
        }
        "ado" if parts.len() == 3 && parts.iter().all(|p| valid_name(p)) => Ok(Some(Remote::Ado { org: parts[0].clone(), project: parts[1].clone(), repo: parts[2].clone() })),
        "ado-url" if parts.len() >= 4 && parts[2] == "_git" && [&parts[0], &parts[1], &parts[3]].iter().all(|p| valid_name(p)) => Ok(Some(Remote::Ado { org: parts[0].clone(), project: parts[1].clone(), repo: parts[3].trim_end_matches(".git").to_string() })),
        _ => Err(bad()),
    }
}

pub fn canonical(r: &Remote) -> String {
    match r {
        Remote::Github { owner, repo } => format!("github:{owner}/{repo}"),
        Remote::Ado { org, project, repo } => format!("ado:{org}/{project}/{repo}"),
    }
}

fn enc(s: &str) -> String {
    s.replace(' ', "%20")
}

// ---- talking to the services -------------------------------------------------------------------------------------

fn agent() -> ureq::Agent {
    crate::jira::agent() // https only, no redirects, 30 s, status codes are not errors
}

struct Reply {
    status: u16,
    body: String,
}

fn get(url: &str, headers: &[(&str, String)]) -> Result<Reply, String> {
    let mut req = agent().get(url);
    for (k, v) in headers {
        req = req.header(*k, v.as_str());
    }
    let mut resp = req.call().map_err(|e| format!("could not reach the service: {e}"))?;
    let status = resp.status().as_u16();
    let body = resp.body_mut().read_to_string().unwrap_or_default();
    Ok(Reply { status, body })
}

fn gh_headers(token: &Option<String>, accept: &str) -> Vec<(&'static str, String)> {
    let mut h = vec![("Accept", accept.to_string()), ("X-GitHub-Api-Version", "2022-11-28".into()), ("User-Agent", "Noteforge".into())];
    if let Some(t) = token {
        h.push(("Authorization", format!("Bearer {t}")));
    }
    h
}

fn ado_headers(token: &str, accept: &str) -> Vec<(&'static str, String)> {
    vec![("Accept", accept.to_string()), ("Authorization", format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!(":{token}")))), ("User-Agent", "Noteforge".into())]
}

fn iso_ms(s: &str) -> Option<u64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis().max(0) as u64)
}

fn subject(message: &str) -> String {
    let l = message.lines().next().unwrap_or("").trim();
    if l.chars().count() > 140 { format!("{}…", l.chars().take(140).collect::<String>().trim_end()) } else { l.to_string() }
}

fn since_iso() -> String {
    (chrono::Utc::now() - chrono::Duration::days(RECENT_DAYS)).format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn fill_from_text(d: &mut RepoDigest, readme: Option<String>, changelog: Option<String>) {
    if let Some(r) = readme {
        d.summary = summary_of(&r);
        capabilities_from(&r, &mut d.capabilities);
    }
    if let Some(c) = changelog {
        capabilities_from(&c.chars().take(12_000).collect::<String>(), &mut d.capabilities);
    }
}

fn md_names(names: impl Iterator<Item = String>) -> Vec<String> {
    let mut v: Vec<String> = names.filter(|n| n.to_lowercase().ends_with(".md")).collect();
    v.sort();
    v.truncate(30);
    v
}

fn token_help(host: &str, status: u16) -> String {
    match (host, status) {
        ("github", 401) => "GitHub rejected the token. Save a new one in Settings > Products.".into(),
        ("github", 403 | 404) => "GitHub does not show this repository to your token (or it does not exist). The token needs read access to its contents; save one in Settings > Products.".into(),
        ("ado", 401 | 203 | 302) => "Azure DevOps rejected the token. Save a new one (with the Code: Read scope) in Settings > Products.".into(),
        ("ado", 403 | 404) => "Azure DevOps does not show this repository to your token (or it does not exist). The token needs the Code: Read scope.".into(),
        (_, n) => format!("the service answered with an error ({n})"),
    }
}

// ---- GitHub ----------------------------------------------------------------------------------------------------

pub fn parse_github(repo: &Value, commits: &Value, readme: Option<String>, changelog: Option<String>, docs: &Value, releases: &Value, tags: &Value, name: &str, path: &str) -> RepoDigest {
    let mut d = RepoDigest { path: path.into(), name: name.into(), branch: repo["default_branch"].as_str().unwrap_or("").into(), ..Default::default() };
    let list = commits.as_array().cloned().unwrap_or_default();
    d.commits_90d = list.len() as u32;
    d.last_commit_ms = list.first().and_then(|c| c["commit"]["committer"]["date"].as_str()).and_then(iso_ms).or_else(|| repo["pushed_at"].as_str().and_then(iso_ms)).unwrap_or(0);
    let mut seen = std::collections::HashSet::new();
    d.recent = list.iter().filter_map(|c| c["commit"]["message"].as_str()).map(subject).filter(|s| !s.is_empty() && !s.starts_with("Merge ") && seen.insert(s.to_lowercase())).take(MAX_RECENT).collect();
    d.releases = releases.as_array().map(|a| a.iter().filter_map(|r| Some(RepoRelease { name: r["tag_name"].as_str()?.into(), date: r["published_at"].as_str().unwrap_or("").chars().take(10).collect() })).take(5).collect()).unwrap_or_default();
    if d.releases.is_empty() {
        d.releases = tags.as_array().map(|a| a.iter().filter_map(|t| Some(RepoRelease { name: t["name"].as_str()?.into(), date: String::new() })).take(5).collect()).unwrap_or_default();
    }
    d.docs = md_names(docs.as_array().into_iter().flatten().filter_map(|f| f["name"].as_str().map(String::from)));
    fill_from_text(&mut d, readme, changelog);
    d
}

fn github_digest(owner: &str, repo: &str, token: Option<String>) -> RepoDigest {
    let path = canonical(&Remote::Github { owner: owner.into(), repo: repo.into() });
    let fail = |e: String| RepoDigest { path: path.clone(), name: repo.into(), error: Some(e), ..Default::default() };
    let base = format!("https://api.github.com/repos/{owner}/{repo}");
    let json = |url: String| -> Result<Reply, String> { get(&url, &gh_headers(&token, "application/vnd.github+json")) };
    let first = match json(base.clone()) {
        Ok(r) => r,
        Err(e) => return fail(e),
    };
    if first.status != 200 {
        return fail(token_help("github", first.status));
    }
    let val = |r: Result<Reply, String>| r.ok().filter(|r| r.status == 200).and_then(|r| serde_json::from_str::<Value>(&r.body).ok()).unwrap_or(Value::Null);
    let raw = |url: String| get(&url, &gh_headers(&token, "application/vnd.github.raw+json")).ok().filter(|r| r.status == 200).map(|r| r.body);
    let repo_json: Value = serde_json::from_str(&first.body).unwrap_or(Value::Null);
    let commits = val(json(format!("{base}/commits?since={}&per_page=100", since_iso())));
    let releases = val(json(format!("{base}/releases?per_page=5")));
    let tags = if releases.as_array().is_some_and(|a| !a.is_empty()) { Value::Null } else { val(json(format!("{base}/tags?per_page=5"))) };
    let docs = val(json(format!("{base}/contents/docs")));
    parse_github(&repo_json, &commits, raw(format!("{base}/readme")), raw(format!("{base}/contents/CHANGELOG.md")), &docs, &releases, &tags, repo, &path)
}

// ---- Azure DevOps ----------------------------------------------------------------------------------------------

pub fn parse_ado(repo: &Value, commits: &Value, readme: Option<String>, changelog: Option<String>, docs: &Value, refs: &Value, name: &str, path: &str) -> RepoDigest {
    let mut d = RepoDigest { path: path.into(), name: name.into(), branch: repo["defaultBranch"].as_str().unwrap_or("").trim_start_matches("refs/heads/").into(), ..Default::default() };
    let list = commits["value"].as_array().cloned().unwrap_or_default();
    d.commits_90d = list.len() as u32;
    d.last_commit_ms = list.first().and_then(|c| c["committer"]["date"].as_str()).and_then(iso_ms).unwrap_or(0);
    let mut seen = std::collections::HashSet::new();
    d.recent = list.iter().filter_map(|c| c["comment"].as_str()).map(subject).filter(|s| !s.is_empty() && !s.starts_with("Merge ") && seen.insert(s.to_lowercase())).take(MAX_RECENT).collect();
    let mut tags: Vec<String> = refs["value"].as_array().map(|a| a.iter().filter_map(|r| r["name"].as_str()).map(|n| n.trim_start_matches("refs/tags/").to_string()).collect()).unwrap_or_default();
    tags.sort();
    tags.reverse();
    d.releases = tags.into_iter().take(5).map(|name| RepoRelease { name, date: String::new() }).collect();
    d.docs = md_names(docs["value"].as_array().into_iter().flatten().filter_map(|f| f["path"].as_str()).filter(|p| !p.ends_with('/')).filter_map(|p| p.rsplit('/').next().map(String::from)));
    fill_from_text(&mut d, readme, changelog);
    d
}

fn ado_digest(org: &str, project: &str, repo: &str, token: Option<String>) -> RepoDigest {
    let path = canonical(&Remote::Ado { org: org.into(), project: project.into(), repo: repo.into() });
    let fail = |e: String| RepoDigest { path: path.clone(), name: repo.into(), error: Some(e), ..Default::default() };
    let Some(token) = token else { return fail("Azure DevOps needs an access token: add one in Settings > Products.".into()) };
    let base = format!("https://dev.azure.com/{}/{}/_apis/git/repositories/{}", enc(org), enc(project), enc(repo));
    let json = |url: String| get(&url, &ado_headers(&token, "application/json"));
    let first = match json(format!("{base}?api-version=7.1")) {
        Ok(r) => r,
        Err(e) => return fail(e),
    };
    // A wrong token gets a 203 or a sign-in page, not a 401.
    if first.status != 200 || !first.body.trim_start().starts_with('{') {
        return fail(token_help("ado", first.status));
    }
    let val = |r: Result<Reply, String>| r.ok().filter(|r| r.status == 200).and_then(|r| serde_json::from_str::<Value>(&r.body).ok()).unwrap_or(Value::Null);
    let text = |file: &str| get(&format!("{base}/items?path={file}&api-version=7.1"), &ado_headers(&token, "text/plain")).ok().filter(|r| r.status == 200 && !r.body.trim_start().starts_with('{')).map(|r| r.body);
    let repo_json: Value = serde_json::from_str(&first.body).unwrap_or(Value::Null);
    let commits = val(json(format!("{base}/commits?searchCriteria.fromDate={}&$top=100&api-version=7.1", since_iso())));
    let refs = val(json(format!("{base}/refs?filter=tags/&api-version=7.1")));
    let docs = val(json(format!("{base}/items?scopePath=/docs&recursionLevel=OneLevel&api-version=7.1")));
    parse_ado(&repo_json, &commits, text("/README.md").or_else(|| text("/readme.md")), text("/CHANGELOG.md"), &docs, &refs, repo, &path)
}

/// Reads one remote repository with the token saved for its service (none is fine for a public GitHub repository).
pub fn digest_remote(r: &Remote) -> RepoDigest {
    match r {
        Remote::Github { owner, repo } => github_digest(owner, repo, OsKeyStore::with_account(GITHUB).get().ok().flatten().filter(|t| !t.is_empty())),
        Remote::Ado { org, project, repo } => ado_digest(org, project, repo, OsKeyStore::with_account(AZURE).get().ok().flatten().filter(|t| !t.is_empty())),
    }
}

// ---- tokens ----------------------------------------------------------------------------------------------------

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct HostingStatus {
    /// A GitHub token is saved.
    pub github: bool,
    /// An Azure DevOps token is saved.
    pub azure_devops: bool,
}

fn status() -> HostingStatus {
    let has = |a: &str| OsKeyStore::with_account(a).get().ok().flatten().is_some_and(|t| !t.is_empty());
    HostingStatus { github: has(GITHUB), azure_devops: has(AZURE) }
}

#[tauri::command]
pub fn hosting_status() -> HostingStatus {
    status()
}

/// Saves a token for `github` or `ado` in the system's secure store. A GitHub token is checked first; a wrong one is never saved.
#[tauri::command]
pub async fn hosting_save_token(host: String, token: String) -> Result<HostingStatus, String> {
    let t = token.trim().to_string();
    if t.len() < 20 || t.len() > 500 || t.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("that does not look like an access token (it has no spaces and is at least 20 characters long)".into());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<HostingStatus, String> {
        match host.as_str() {
            "github" => {
                let r = get("https://api.github.com/user", &gh_headers(&Some(t.clone()), "application/vnd.github+json"))?;
                if r.status != 200 {
                    return Err("GitHub rejected this token".into());
                }
                OsKeyStore::with_account(GITHUB).set(&t)?;
            }
            "ado" => OsKeyStore::with_account(AZURE).set(&t)?, // checked on first use: it needs the organisation name
            _ => return Err("choose github or ado".into()),
        }
        Ok(status())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn hosting_remove_token(host: String) -> Result<HostingStatus, String> {
    let account = match host.as_str() {
        "github" => GITHUB,
        "ado" => AZURE,
        _ => return Err("choose github or ado".into()),
    };
    OsKeyStore::with_account(account).set("")?;
    Ok(status())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn addresses_of_both_services_are_understood() {
        let gh = Some(Remote::Github { owner: "acme".into(), repo: "payslip-portal".into() });
        assert_eq!(parse_remote("github:acme/payslip-portal"), Ok(gh.clone()));
        assert_eq!(parse_remote("https://github.com/acme/payslip-portal"), Ok(gh.clone()));
        assert_eq!(parse_remote("https://github.com/acme/payslip-portal.git"), Ok(gh.clone()));
        assert_eq!(parse_remote("https://github.com/acme/payslip-portal/tree/main/docs?x=1"), Ok(gh));
        let ado = Some(Remote::Ado { org: "acme".into(), project: "HR Platform".into(), repo: "payslips".into() });
        assert_eq!(parse_remote("ado:acme/HR Platform/payslips"), Ok(ado.clone()));
        assert_eq!(parse_remote("https://dev.azure.com/acme/HR%20Platform/_git/payslips"), Ok(ado.clone()));
        assert_eq!(parse_remote("https://acme@dev.azure.com/acme/HR%20Platform/_git/payslips"), Ok(ado));
        assert_eq!(canonical(&Remote::Ado { org: "a".into(), project: "b c".into(), repo: "d".into() }), "ado:a/b c/d");
    }

    #[test]
    fn a_local_folder_is_not_remote_and_odd_addresses_are_refused() {
        assert_eq!(parse_remote("/Users/you/code/payslips"), Ok(None));
        assert_eq!(parse_remote("C:\\code\\payslips"), Ok(None));
        for bad in ["http://github.com/a/b", "https://evil.example/a/b", "git@github.com:a/b.git", "github:onlyowner", "github:a/b/../c", "ado:a/b", "https://dev.azure.com/a/b/c/d", "github:a b/c"] {
            assert!(parse_remote(bad).is_err(), "{bad} should be refused");
        }
    }

    #[test]
    fn a_github_answer_becomes_a_digest_without_authors() {
        let repo = json!({"default_branch": "main", "pushed_at": "2026-12-01T10:00:00Z"});
        let commits = json!([
            {"commit": {"message": "Add bulk publishing\n\nlong body", "committer": {"date": "2026-12-19T09:00:00Z", "name": "Dana Jansen", "email": "dana@example.com"}}, "author": {"login": "dana"}},
            {"commit": {"message": "Merge pull request #4", "committer": {"date": "2026-12-18T09:00:00Z"}}},
            {"commit": {"message": "Fix overtime rounding", "committer": {"date": "2026-12-17T09:00:00Z"}}}
        ]);
        let d = parse_github(&repo, &commits, Some("# P\n\nHR admins publish payslips.\n\n- Publish payslips to every employee\n".into()), Some("## 1.0\n- Two-factor sign-in for employees\n".into()), &json!([{"name": "setup.md"}, {"name": "img.png"}]), &json!([{"tag_name": "v2.4.0", "published_at": "2026-12-02T08:00:00Z"}]), &Value::Null, "payslips", "github:acme/payslips");
        assert_eq!(d.branch, "main");
        assert_eq!(d.recent, vec!["Add bulk publishing".to_string(), "Fix overtime rounding".to_string()]);
        assert_eq!(d.commits_90d, 3);
        assert_eq!(d.releases, vec![RepoRelease { name: "v2.4.0".into(), date: "2026-12-02".into() }]);
        assert_eq!(d.docs, vec!["setup.md".to_string()]);
        assert_eq!(d.summary, "HR admins publish payslips.");
        assert!(d.capabilities.iter().any(|c| c.contains("two-factor")) || d.capabilities.iter().any(|c| c.contains("Two-factor")));
        let all = format!("{d:?}");
        assert!(!all.contains("Dana") && !all.contains("example.com") && !all.contains("dana"), "no author data");
        assert!(d.last_commit_ms > 0);
    }

    #[test]
    fn an_azure_devops_answer_becomes_a_digest() {
        let repo = json!({"defaultBranch": "refs/heads/main"});
        let commits = json!({"value": [{"comment": "Add archive search", "committer": {"date": "2026-12-19T09:00:00Z", "name": "Sam", "email": "s@example.com"}}]});
        let docs = json!({"value": [{"path": "/docs"}, {"path": "/docs/roles.md"}, {"path": "/docs/x.png"}]});
        let refs = json!({"value": [{"name": "refs/tags/v1.0"}, {"name": "refs/tags/v1.1"}]});
        let d = parse_ado(&repo, &commits, None, None, &docs, &refs, "payslips", "ado:acme/HR/payslips");
        assert_eq!(d.branch, "main");
        assert_eq!(d.recent, vec!["Add archive search".to_string()]);
        assert_eq!(d.docs, vec!["roles.md".to_string()]);
        assert_eq!(d.releases[0].name, "v1.1");
        assert!(!format!("{d:?}").contains("example.com"));
    }

    #[test]
    fn the_token_only_goes_in_the_header_of_the_right_service() {
        let h = gh_headers(&Some("tok".into()), "x");
        assert!(h.iter().any(|(k, v)| *k == "Authorization" && v == "Bearer tok"));
        assert!(gh_headers(&None, "x").iter().all(|(k, _)| *k != "Authorization"));
        let a = ado_headers("pat", "x");
        let auth = a.iter().find(|(k, _)| *k == "Authorization").unwrap().1.clone();
        assert_eq!(auth, format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(":pat")));
    }
}
