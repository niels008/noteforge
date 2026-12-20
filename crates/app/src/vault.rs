//! Markdown vault: plain `.md` files in a folder (compatible with Obsidian vaults).
//!
//! This module is pure file/text logic with no UI or database dependency:
//! frontmatter, `#tags`, `[[wikilinks]]` / `![[embeds]]`, link resolution, backlinks,
//! and path-safe file access that can never leave the vault root.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

// ---- frontmatter ---------------------------------------------------------------------------------

/// Splits `---\n…\n---\n` frontmatter from the body. Returns `(frontmatter, body)`.
/// The frontmatter is the raw text between the fences (without them).
pub fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let text_nobom = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = text_nobom.strip_prefix("---\n").or_else(|| text_nobom.strip_prefix("---\r\n")) else {
        return (None, text_nobom);
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            let front = &rest[..offset];
            let body = &rest[offset + line.len()..];
            return (Some(front), body);
        }
        offset += line.len();
    }
    (None, text_nobom) // unterminated: treat everything as body
}

/// A frontmatter property: scalar values have one entry, lists have many.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prop {
    pub key: String,
    pub values: Vec<String>,
}

fn unquote(s: &str) -> String {
    let s = s.trim();
    if s.len() >= 2 && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\''))) {
        s[1..s.len() - 1].to_string()
    } else {
        s.to_string()
    }
}

/// Parses the small YAML subset Obsidian writes: `key: value`, `key: [a, b]`,
/// and block lists (`key:` followed by `- item` lines). Unknown shapes are skipped,
/// never failed on.
pub fn parse_props(front: &str) -> Vec<Prop> {
    let mut props: Vec<Prop> = Vec::new();
    let mut open_list: Option<usize> = None;
    for line in front.lines() {
        let trimmed = line.trim_end();
        if trimmed.trim().is_empty() || trimmed.trim_start().starts_with('#') {
            continue;
        }
        let indented = trimmed.starts_with(' ') || trimmed.starts_with('\t');
        let t = trimmed.trim_start();
        if let Some(item) = t.strip_prefix("- ").or_else(|| (t == "-").then_some("")) {
            if let Some(i) = open_list {
                let v = unquote(item);
                if !v.is_empty() {
                    props[i].values.push(v);
                }
            }
            continue;
        }
        if indented {
            continue; // nested mapping: not supported, ignore
        }
        open_list = None;
        let Some((key, value)) = t.split_once(':') else { continue };
        let key = key.trim().to_string();
        if key.is_empty() {
            continue;
        }
        let value = value.trim();
        if value.is_empty() {
            props.push(Prop { key, values: Vec::new() });
            open_list = Some(props.len() - 1);
        } else if let Some(inner) = value.strip_prefix('[').and_then(|v| v.strip_suffix(']')) {
            let values = inner.split(',').map(unquote).filter(|v| !v.is_empty()).collect();
            props.push(Prop { key, values });
        } else {
            props.push(Prop { key, values: vec![unquote(value)] });
        }
    }
    props
}

fn needs_quotes(v: &str) -> bool {
    v.is_empty()
        || v.starts_with(|c: char| " -?:,[]{}#&*!|>'\"%@`".contains(c))
        || v.contains(": ")
        || v.contains(" #")
        || v.ends_with(' ')
        || matches!(v.to_ascii_lowercase().as_str(), "null" | "yes" | "no")
}

fn yaml_scalar(v: &str) -> String {
    if needs_quotes(v) {
        format!("\"{}\"", v.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        v.to_string()
    }
}

/// Sets (or, with an empty `values`, removes) one property in raw frontmatter text, keeping every
/// other line untouched so that files edited in Obsidian keep their own formatting.
/// Lists are written as block lists. Returns the new raw frontmatter (no fences).
pub fn set_prop(front: &str, key: &str, values: &[String]) -> String {
    let lines: Vec<&str> = front.lines().collect();
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    let mut replaced = false;
    let render = |out: &mut Vec<String>| {
        match values {
            [] => {}
            [one] if key != "tags" => out.push(format!("{key}: {}", yaml_scalar(one))),
            many => {
                out.push(format!("{key}:"));
                for v in many {
                    out.push(format!("  - {}", yaml_scalar(v)));
                }
            }
        }
    };
    while i < lines.len() {
        let line = lines[i];
        let is_key = !line.starts_with(' ')
            && !line.starts_with('\t')
            && line.split_once(':').is_some_and(|(k, _)| k.trim() == key);
        if is_key {
            // Drop the key line and any block-list / indented continuation lines under it.
            i += 1;
            while i < lines.len() && (lines[i].starts_with(' ') || lines[i].starts_with('\t') || lines[i].trim_start().starts_with("- ")) {
                i += 1;
            }
            if !replaced {
                render(&mut out);
                replaced = true;
            }
            continue;
        }
        out.push(line.to_string());
        i += 1;
    }
    if !replaced {
        render(&mut out);
    }
    out.join("\n")
}

/// Reassembles a file from raw frontmatter and a body. An empty frontmatter writes no fences.
pub fn join_frontmatter(front: &str, body: &str) -> String {
    if front.trim().is_empty() {
        body.to_string()
    } else {
        format!("---\n{}\n---\n{}", front.trim_end_matches('\n'), body)
    }
}

// ---- inline syntax: links, embeds, tags ----------------------------------------------------------

/// A `[[target#heading|alias]]` link or `![[…]]` embed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub target: String,
    pub heading: Option<String>,
    pub alias: Option<String>,
    pub embed: bool,
}

/// Yields `(line, in_code_fence)` pairs; inline code spans are blanked out with spaces so that
/// `[[x]]` or `#tag` inside backticks is ignored.
fn prose_lines(body: &str) -> Vec<String> {
    let mut fence: Option<String> = None;
    let mut out = Vec::new();
    for line in body.lines() {
        let t = line.trim_start();
        let marker = if t.starts_with("```") {
            Some("```")
        } else if t.starts_with("~~~") {
            Some("~~~")
        } else {
            None
        };
        if let Some(m) = marker {
            match &fence {
                None => fence = Some(m.to_string()),
                Some(open) if open == m => fence = None,
                _ => {}
            }
            out.push(String::new());
            continue;
        }
        if fence.is_some() {
            out.push(String::new());
            continue;
        }
        out.push(blank_inline_code(line));
    }
    out
}

fn blank_inline_code(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut in_code = false;
    for c in line.chars() {
        if c == '`' {
            in_code = !in_code;
            out.push(' ');
        } else if in_code {
            out.push(' ');
        } else {
            out.push(c);
        }
    }
    out
}

/// Extracts every wikilink and embed from a Markdown body (ignoring code).
pub fn extract_links(body: &str) -> Vec<Link> {
    let mut links = Vec::new();
    for line in prose_lines(body) {
        let mut rest = line.as_str();
        while let Some(start) = rest.find("[[") {
            let embed = rest[..start].ends_with('!');
            let after = &rest[start + 2..];
            let Some(end) = after.find("]]") else { break };
            let inner = &after[..end];
            rest = &after[end + 2..];
            if inner.is_empty() || inner.contains('[') || inner.contains('\n') {
                continue;
            }
            let (target_part, alias) = match inner.split_once('|') {
                Some((t, a)) => (t, Some(a.trim().to_string()).filter(|a| !a.is_empty())),
                None => (inner, None),
            };
            let (target, heading) = match target_part.split_once('#') {
                Some((t, h)) => (t.trim(), Some(h.trim().to_string()).filter(|h| !h.is_empty())),
                None => (target_part.trim(), None),
            };
            // `[[#Heading]]` links within the same note: empty target is allowed only with heading.
            if target.is_empty() && heading.is_none() {
                continue;
            }
            links.push(Link { target: target.to_string(), heading, alias, embed });
        }
    }
    links
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '/')
}

/// Extracts inline `#tags` (not headings, not inside code, not purely numeric, not in URLs).
/// Nested tags such as `#work/clients` are kept whole.
pub fn extract_tags(body: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut tags = Vec::new();
    for line in prose_lines(body) {
        let chars: Vec<char> = line.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace() || matches!(chars[i - 1], '(' | '[' | ',')) {
                let mut j = i + 1;
                while j < chars.len() && is_tag_char(chars[j]) {
                    j += 1;
                }
                let tag: String = chars[i + 1..j].iter().collect();
                let tag = tag.trim_end_matches(['/', '-']).to_string();
                if !tag.is_empty() && tag.chars().any(|c| c.is_alphabetic() || c == '_') && !tag.starts_with('#') {
                    if seen.insert(tag.to_lowercase()) {
                        tags.push(tag);
                    }
                }
                i = j.max(i + 1);
            } else {
                i += 1;
            }
        }
    }
    tags
}

/// Removes every inline `#tag` (case-insensitive) from a body, leaving code untouched.
pub fn remove_inline_tag(body: &str, tag: &str) -> String {
    let want: Vec<char> = tag.trim_start_matches('#').to_lowercase().chars().collect();
    let mut fence = false;
    let mut out = String::with_capacity(body.len());
    for line in body.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            out.push_str(line);
            continue;
        }
        if fence || !line.contains('#') {
            out.push_str(line);
            continue;
        }
        let chars: Vec<char> = line.chars().collect();
        let mask: Vec<char> = blank_inline_code(line).chars().collect();
        let mut keep = vec![true; chars.len()];
        let mut i = 0;
        while i < chars.len() {
            if mask[i] == '#' && (i == 0 || mask[i - 1].is_whitespace() || matches!(mask[i - 1], '(' | '[' | ',')) {
                let mut j = i + 1;
                while j < chars.len() && is_tag_char(mask[j]) {
                    j += 1;
                }
                let name: Vec<char> = chars[i + 1..j].iter().flat_map(|c| c.to_lowercase()).collect();
                let trimmed: Vec<char> = {
                    let mut n = name.clone();
                    while matches!(n.last(), Some('/') | Some('-')) {
                        n.pop();
                    }
                    n
                };
                if trimmed == want {
                    let end = i + 1 + trimmed.len();
                    for k in keep.iter_mut().take(end).skip(i) {
                        *k = false;
                    }
                    if i > 0 && chars[i - 1] == ' ' {
                        keep[i - 1] = false;
                    }
                }
                i = j.max(i + 1);
            } else {
                i += 1;
            }
        }
        out.extend(chars.iter().zip(&keep).filter(|(_, k)| **k).map(|(c, _)| *c));
    }
    out
}

/// A folder name that is safe on every platform.
pub fn folder_name(name: &str) -> Option<String> {
    let n = file_name_for(name);
    let n = n.strip_suffix(".md").unwrap_or(&n).trim().to_string();
    (!n.is_empty()).then_some(n)
}

// ---- parsed note -----------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedNote {
    /// Raw frontmatter text (without fences), kept so saves preserve unknown properties.
    pub front: String,
    pub props: Vec<Prop>,
    pub body: String,
    /// Frontmatter `tags:` plus inline `#tags`, deduplicated case-insensitively.
    pub tags: Vec<String>,
    pub links: Vec<Link>,
}

pub fn parse_note(text: &str) -> ParsedNote {
    let (front, body) = split_frontmatter(text);
    let front = front.unwrap_or("").to_string();
    let props = parse_props(&front);
    let mut tags: Vec<String> = Vec::new();
    let mut seen = BTreeSet::new();
    let fm_tags = props
        .iter()
        .filter(|p| p.key == "tags" || p.key == "tag")
        .flat_map(|p| p.values.iter())
        .flat_map(|v| v.split_whitespace().map(|s| s.to_string()).collect::<Vec<_>>());
    for t in fm_tags.chain(extract_tags(body)) {
        let t = t.trim_start_matches('#').to_string();
        if !t.is_empty() && seen.insert(t.to_lowercase()) {
            tags.push(t);
        }
    }
    ParsedNote { front, props, body: body.to_string(), tags, links: extract_links(body) }
}

impl ParsedNote {
    pub fn prop(&self, key: &str) -> Option<&str> {
        self.props.iter().find(|p| p.key == key).and_then(|p| p.values.first()).map(|s| s.as_str())
    }
}

// ---- link resolution and backlinks -----------------------------------------------------------------

fn strip_md(s: &str) -> &str {
    s.strip_suffix(".md").unwrap_or(s)
}

/// Resolves a link target to a vault-relative path the way Obsidian does: a target with `/` matches
/// the path suffix; otherwise the file name. Case-insensitive; shortest path wins ties, then
/// alphabetical, so the result is deterministic. `paths` are vault-relative with `/` separators.
pub fn resolve<'a>(target: &str, paths: &'a [String]) -> Option<&'a str> {
    let want = strip_md(target.trim()).to_lowercase();
    if want.is_empty() {
        return None;
    }
    let mut best: Option<&String> = None;
    for p in paths {
        let lower = strip_md(p).to_lowercase();
        let hit = if want.contains('/') {
            lower == want || lower.ends_with(&format!("/{want}"))
        } else {
            lower == want || lower.rsplit('/').next() == Some(want.as_str())
        };
        if hit && best.is_none_or(|b| (p.len(), p.as_str()) < (b.len(), b.as_str())) {
            best = Some(p);
        }
    }
    best.map(|s| s.as_str())
}

/// Attachment resolution: like `resolve` but the target keeps its extension (`![[photo.png]]`).
pub fn resolve_file<'a>(target: &str, files: &'a [String]) -> Option<&'a str> {
    let want = target.trim().to_lowercase();
    let mut best: Option<&String> = None;
    for f in files {
        let lower = f.to_lowercase();
        let hit = lower == want || lower.ends_with(&format!("/{want}"));
        if hit && best.is_none_or(|b| (f.len(), f.as_str()) < (b.len(), b.as_str())) {
            best = Some(f);
        }
    }
    best.map(|s| s.as_str())
}

/// For every note path, which notes link to it (excluding itself).
pub fn backlinks(notes: &BTreeMap<String, ParsedNote>) -> BTreeMap<String, Vec<String>> {
    let paths: Vec<String> = notes.keys().cloned().collect();
    let mut out: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (from, note) in notes {
        for link in note.links.iter().filter(|l| !l.target.is_empty()) {
            if let Some(to) = resolve(&link.target, &paths) {
                if to != from {
                    out.entry(to.to_string()).or_default().insert(from.clone());
                }
            }
        }
    }
    out.into_iter().map(|(k, v)| (k, v.into_iter().collect())).collect()
}

/// Rewrites `[[old]]` links to `[[new]]` after a rename, preserving alias, heading and embed marker.
/// `old`/`new` are note names (path without `.md` or just the stem). Code is left untouched.
pub fn rewrite_links(body: &str, old: &str, new: &str) -> String {
    let old_l = strip_md(old).to_lowercase();
    let mut out = String::with_capacity(body.len());
    let mut fence = false;
    for line in body.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            out.push_str(line);
            continue;
        }
        if fence || !line.contains("[[") {
            out.push_str(line);
            continue;
        }
        // Even-numbered pieces between backticks are prose; odd ones are inline code.
        for (i, piece) in line.split('`').enumerate() {
            if i > 0 {
                out.push('`');
            }
            if i % 2 == 0 {
                out.push_str(&rewrite_piece(piece, &old_l, new));
            } else {
                out.push_str(piece);
            }
        }
    }
    out
}

fn rewrite_piece(piece: &str, old_l: &str, new: &str) -> String {
    let mut out = String::with_capacity(piece.len());
    let mut rest = piece;
    while let Some(s) = rest.find("[[") {
        out.push_str(&rest[..s + 2]);
        let after = &rest[s + 2..];
        let Some(e) = after.find("]]") else {
            out.push_str(after);
            return out;
        };
        let inner = &after[..e];
        let (head, alias) = match inner.split_once('|') {
            Some((h, a)) => (h, Some(a)),
            None => (inner, None),
        };
        let (name, heading) = match head.split_once('#') {
            Some((n, h)) => (n, Some(h)),
            None => (head, None),
        };
        if strip_md(name.trim()).to_lowercase() == old_l {
            out.push_str(new);
            if let Some(h) = heading {
                out.push('#');
                out.push_str(h);
            }
            if let Some(a) = alias {
                out.push('|');
                out.push_str(a);
            }
        } else {
            out.push_str(inner);
        }
        out.push_str("]]");
        rest = &after[e + 2..];
    }
    out.push_str(rest);
    out
}

// ---- file system ----------------------------------------------------------------------------------

/// Joins a vault-relative path onto `root`, refusing anything that could escape it:
/// absolute paths, `..`, and (for existing targets) symlinks pointing outside the root.
pub fn safe_join(root: &Path, rel: &str) -> io::Result<PathBuf> {
    let bad = |m: &str| io::Error::new(io::ErrorKind::PermissionDenied, m.to_string());
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.is_absolute() {
        return Err(bad("path must be relative to the vault"));
    }
    for c in rel_path.components() {
        match c {
            Component::Normal(_) => {}
            _ => return Err(bad("path may not contain `.`, `..` or a prefix")),
        }
    }
    let joined = root.join(rel_path);
    let root_real = root.canonicalize()?;
    // Canonicalize the deepest existing ancestor to catch symlink escapes.
    let mut probe = joined.clone();
    while !probe.exists() {
        if !probe.pop() {
            break;
        }
    }
    if probe.exists() && !probe.canonicalize()?.starts_with(&root_real) {
        return Err(bad("path resolves outside the vault"));
    }
    Ok(joined)
}

/// One file found in the vault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultFile {
    /// Vault-relative, `/`-separated.
    pub path: String,
    pub modified: u64,
    pub size: u64,
}

#[derive(Debug, Default)]
pub struct Scan {
    pub notes: Vec<VaultFile>,
    pub attachments: Vec<VaultFile>,
    /// Every visible folder, vault-relative, including empty ones.
    pub folders: Vec<String>,
}

/// Walks the vault. Hidden entries (names starting with `.`, such as `.obsidian` and `.trash`) are
/// skipped; symlinks are not followed. Markdown files are notes, everything else is an attachment.
pub fn scan(root: &Path) -> io::Result<Scan> {
    let mut out = Scan::default();
    walk(root, root, &mut out)?;
    out.notes.sort_by(|a, b| a.path.cmp(&b.path));
    out.attachments.sort_by(|a, b| a.path.cmp(&b.path));
    out.folders.sort();
    Ok(out)
}

/// Notes inside the vault's `.trash` folder, with paths like `.trash/Name.md`.
pub fn scan_trash(root: &Path) -> io::Result<Vec<VaultFile>> {
    let dir = root.join(".trash");
    let mut out = Scan::default();
    if dir.is_dir() {
        walk(root, &dir, &mut out)?;
    }
    out.notes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out.notes)
}

fn walk(root: &Path, dir: &Path, out: &mut Scan) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            let rel = path.strip_prefix(root).unwrap().components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
            if !rel.starts_with(".trash") {
                out.folders.push(rel);
            }
            walk(root, &path, out)?;
        } else if ft.is_file() {
            let meta = entry.metadata()?;
            let rel = path.strip_prefix(root).unwrap().components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
            let modified = meta.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
            let file = VaultFile { path: rel, modified, size: meta.len() };
            if name.to_lowercase().ends_with(".md") {
                out.notes.push(file);
            } else {
                out.attachments.push(file);
            }
        }
    }
    Ok(())
}

/// Reads a note file as UTF-8 text (lossy for invalid bytes so a stray byte never hides a note).
pub fn read_note(root: &Path, rel: &str) -> io::Result<String> {
    read_note_with(None, root, rel)
}

/// Like `read_note`, decrypting with the vault's cipher when it is encrypted.
pub fn read_note_with(cipher: Option<&crate::vaultcrypt::Cipher>, root: &Path, rel: &str) -> io::Result<String> {
    let p = safe_join(root, rel)?;
    let bytes = crate::vaultcrypt::open_bytes(cipher, fs::read(p)?).map_err(io::Error::other)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Writes atomically (temp file in the same folder, then rename) so a crash or a watching editor
/// never sees a half-written note. Creates missing folders.
pub fn write_note(root: &Path, rel: &str, text: &str) -> io::Result<()> {
    write_note_with(None, root, rel, text)
}

/// Like `write_note`, encrypting with the vault's cipher when it is encrypted.
pub fn write_note_with(cipher: Option<&crate::vaultcrypt::Cipher>, root: &Path, rel: &str, text: &str) -> io::Result<()> {
    fs::create_dir_all(root)?; // a brand-new vault folder may not exist yet
    let p = safe_join(root, rel)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = p.with_extension("md.noteforge-tmp");
    fs::write(&tmp, crate::vaultcrypt::seal_bytes(cipher, text.as_bytes()).map_err(io::Error::other)?)?;
    fs::rename(&tmp, &p)
}

/// Moves a note to `.trash/` inside the vault (Obsidian-compatible), never overwriting.
pub fn trash_note(root: &Path, rel: &str) -> io::Result<String> {
    let from = safe_join(root, rel)?;
    let name = Path::new(rel).file_name().unwrap().to_string_lossy().to_string();
    let (stem, ext) = name.rsplit_once('.').map_or((name.as_str(), ""), |(s, e)| (s, e));
    let mut n = 0;
    loop {
        let candidate = if n == 0 { name.clone() } else { format!("{stem} {n}.{ext}") };
        let to = root.join(".trash").join(&candidate);
        if !to.exists() {
            fs::create_dir_all(root.join(".trash"))?;
            fs::rename(&from, &to)?;
            return Ok(format!(".trash/{candidate}"));
        }
        n += 1;
    }
}

/// A file name that is safe on every platform, derived from a note title.
pub fn file_name_for(title: &str) -> String {
    let cleaned: String = title.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '^' | '[' | ']') || c.is_control() { '-' } else { c }).collect();
    let cleaned = cleaned.trim().trim_matches('.').trim().to_string();
    let cleaned = if cleaned.is_empty() { "Untitled".to_string() } else { cleaned };
    let cleaned: String = cleaned.chars().take(120).collect();
    format!("{cleaned}.md")
}

/// Image types that may be added to a vault from the app.
pub const IMAGE_EXTS: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];

/// A free path inside `attachments/` for an image called `name`, or an error for names that are not
/// plain images. Only the file name is used; any folder part is dropped.
pub fn attachment_path(root: &Path, name: &str) -> Result<String, String> {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let (stem, ext) = base.rsplit_once('.').ok_or("the file needs an extension such as .png")?;
    let ext = ext.to_ascii_lowercase();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(format!("only {} images can be added", IMAGE_EXTS.join(", ")));
    }
    let stem = folder_name(stem).unwrap_or_else(|| "image".to_string());
    let mut n = 0;
    loop {
        let file = if n == 0 { format!("{stem}.{ext}") } else { format!("{stem} {n}.{ext}") };
        let rel = format!("attachments/{file}");
        if !root.join(&rel).exists() {
            return Ok(rel);
        }
        n += 1;
    }
}

/// Picks a path in `folder` that does not exist yet (`Title.md`, `Title 1.md`, …).
pub fn unique_path(root: &Path, folder: &str, title: &str) -> String {
    let base = file_name_for(title);
    let (stem, ext) = base.rsplit_once('.').unwrap();
    let mut n = 0;
    loop {
        let name = if n == 0 { base.clone() } else { format!("{stem} {n}.{ext}") };
        let rel = if folder.is_empty() { name } else { format!("{}/{}", folder.trim_matches('/'), name) };
        if !root.join(&rel).exists() {
            return rel;
        }
        n += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("nf-vault-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn frontmatter_split() {
        let (f, b) = split_frontmatter("---\ntitle: A\n---\nBody\n");
        assert_eq!(f, Some("title: A\n"));
        assert_eq!(b, "Body\n");
        assert_eq!(split_frontmatter("No front\n").0, None);
        // unterminated fence is just body
        assert_eq!(split_frontmatter("---\nnope\n").0, None);
        // crlf
        assert_eq!(split_frontmatter("---\r\na: 1\r\n---\r\nx").1, "x");
        // a horizontal rule later in the body is not frontmatter
        assert_eq!(split_frontmatter("text\n---\nmore\n---\n").0, None);
    }

    #[test]
    fn props_scalar_inline_and_block_lists() {
        let p = parse_props("title: \"Hello: world\"\ntags: [a, 'b c', d]\naliases:\n  - One\n  - Two\npinned: true\n# comment\nnested:\n  x: 1\n");
        assert_eq!(p[0], Prop { key: "title".into(), values: vec!["Hello: world".into()] });
        assert_eq!(p[1].values, ["a", "b c", "d"]);
        assert_eq!(p[2].values, ["One", "Two"]);
        assert_eq!(p[3].values, ["true"]);
        assert_eq!(p[4].key, "nested");
        assert!(p[4].values.is_empty());
    }

    #[test]
    fn set_prop_preserves_other_lines() {
        let front = "title: Keep\nstatus: todo\naliases:\n  - A\nextra: 1";
        let out = set_prop(front, "status", &["doing".into()]);
        assert_eq!(out, "title: Keep\nstatus: doing\naliases:\n  - A\nextra: 1");
        // list replaced including its block items
        let out = set_prop(front, "aliases", &["X".into(), "Y".into()]);
        assert_eq!(out, "title: Keep\nstatus: todo\naliases:\n  - X\n  - Y\nextra: 1");
        // removal
        assert_eq!(set_prop(front, "status", &[]), "title: Keep\naliases:\n  - A\nextra: 1");
        // append when missing; tags always list
        assert_eq!(set_prop("a: 1", "tags", &["x".into()]), "a: 1\ntags:\n  - x");
        // values that need quoting
        assert_eq!(set_prop("", "title", &["a: b".into()]), "title: \"a: b\"");
        assert_eq!(set_prop("", "pinned", &["true".into()]), "pinned: true");
    }

    #[test]
    fn join_frontmatter_roundtrip() {
        let text = join_frontmatter("a: 1", "Body\n");
        assert_eq!(text, "---\na: 1\n---\nBody\n");
        assert_eq!(join_frontmatter("", "Body\n"), "Body\n");
        let n = parse_note(&text);
        assert_eq!(n.prop("a"), Some("1"));
        assert_eq!(n.body, "Body\n");
    }

    #[test]
    fn links_and_embeds() {
        let l = extract_links("See [[Alpha]], [[Beta#Intro|the beta]] and ![[pic.png]].\n[[#Local]] [[]] [[a [[b]]");
        assert_eq!(l.len(), 4);
        assert_eq!(l[0], Link { target: "Alpha".into(), heading: None, alias: None, embed: false });
        assert_eq!(l[1], Link { target: "Beta".into(), heading: Some("Intro".into()), alias: Some("the beta".into()), embed: false });
        assert_eq!(l[2], Link { target: "pic.png".into(), heading: None, alias: None, embed: true });
        assert_eq!(l[3].target, "");
        assert_eq!(l[3].heading.as_deref(), Some("Local"));
    }

    #[test]
    fn code_is_ignored() {
        let body = "```\n[[Fenced]] #fenced\n```\nInline `[[Tick]] #tick` and real [[Real]] #real\n~~~\n[[Tilde]]\n~~~\n";
        let l = extract_links(body);
        assert_eq!(l.iter().map(|l| l.target.as_str()).collect::<Vec<_>>(), ["Real"]);
        assert_eq!(extract_tags(body), ["real"]);
    }

    #[test]
    fn tags_rules() {
        let t = extract_tags("# Heading\n#idea and #work/clients, (#nested-tag) #123 not#tag https://x.y/#anchor #Idea\n");
        assert_eq!(t, ["idea", "work/clients", "nested-tag"]);
    }

    #[test]
    fn parse_note_merges_frontmatter_and_inline_tags() {
        let n = parse_note("---\ntags: [Work, ideas]\npinned: true\n---\nText #ideas #new and [[Other]]\n");
        assert_eq!(n.tags, ["Work", "ideas", "new"]);
        assert_eq!(n.prop("pinned"), Some("true"));
        assert_eq!(n.links.len(), 1);
        // `tags: a b` (space separated) and `#`-prefixed values are accepted
        assert_eq!(parse_note("---\ntags: \"#a b\"\n---\n").tags, ["a", "b"]);
    }

    #[test]
    fn resolution_like_obsidian() {
        let paths: Vec<String> = ["Inbox/Alpha.md", "Work/Clients/Alpha.md", "Beta.md", "Work/Gamma.md"].iter().map(|s| s.to_string()).collect();
        assert_eq!(resolve("alpha", &paths), Some("Inbox/Alpha.md")); // same length -> alphabetical
        assert_eq!(resolve("Clients/Alpha", &paths), Some("Work/Clients/Alpha.md"));
        assert_eq!(resolve("Work/Gamma.md", &paths), Some("Work/Gamma.md"));
        assert_eq!(resolve("Beta", &paths), Some("Beta.md"));
        assert_eq!(resolve("Missing", &paths), None);
        assert_eq!(resolve("", &paths), None);
        let files = vec!["attachments/pic.png".to_string()];
        assert_eq!(resolve_file("pic.png", &files), Some("attachments/pic.png"));
        assert_eq!(resolve_file("PIC.PNG", &files), Some("attachments/pic.png"));
    }

    #[test]
    fn backlinks_map() {
        let mut notes = BTreeMap::new();
        notes.insert("A.md".to_string(), parse_note("to [[B]] and [[A]] and [[Nope]]"));
        notes.insert("B.md".to_string(), parse_note("back to [[a]]"));
        notes.insert("C.md".to_string(), parse_note("also [[B|bee]]"));
        let bl = backlinks(&notes);
        assert_eq!(bl["B.md"], ["A.md", "C.md"]);
        assert_eq!(bl["A.md"], ["B.md"]); // self link excluded
        assert!(!bl.contains_key("C.md"));
    }

    #[test]
    fn rename_rewrites_links_but_not_code() {
        let body = "[[Old]] [[old#H|alias]] ![[Old]] [[Other]]\n```\n[[Old]]\n```\n";
        let out = rewrite_links(body, "Old", "New");
        assert_eq!(out, "[[New]] [[New#H|alias]] ![[New]] [[Other]]\n```\n[[Old]]\n```\n");
    }

    #[test]
    fn safe_join_blocks_escapes() {
        let root = tmp("join");
        assert!(safe_join(&root, "a/b.md").is_ok());
        assert!(safe_join(&root, "../x.md").is_err());
        assert!(safe_join(&root, "a/../../x.md").is_err());
        assert!(safe_join(&root, "/etc/passwd").is_err());
        assert!(safe_join(&root, "").is_err());
        #[cfg(unix)]
        {
            let outside = tmp("outside");
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            assert!(safe_join(&root, "link/x.md").is_err());
            assert!(write_note(&root, "link/x.md", "nope").is_err());
            assert!(!outside.join("x.md").exists());
            let _ = fs::remove_dir_all(&outside);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_write_trash() {
        let root = tmp("scan");
        write_note(&root, "Work/Plan.md", "# Plan\n").unwrap();
        write_note(&root, "Idea.md", "x").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        fs::write(root.join("pic.png"), [1, 2, 3]).unwrap();
        let s = scan(&root).unwrap();
        assert_eq!(s.notes.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["Idea.md", "Work/Plan.md"]);
        assert_eq!(s.attachments.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["pic.png"]);
        assert_eq!(read_note(&root, "Idea.md").unwrap(), "x");
        // no temp file left behind
        assert!(!root.join("Idea.md.noteforge-tmp").exists());

        let t = trash_note(&root, "Idea.md").unwrap();
        assert_eq!(t, ".trash/Idea.md");
        write_note(&root, "Idea.md", "again").unwrap();
        assert_eq!(trash_note(&root, "Idea.md").unwrap(), ".trash/Idea 1.md");
        assert_eq!(scan(&root).unwrap().notes.len(), 1); // trash is hidden
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn remove_tag_keeps_code_and_other_tags() {
        let body = "Hello #idea and #ideas #Idea.\n`#idea` stays\n```\n#idea\n```\n#idea\n";
        assert_eq!(remove_inline_tag(body, "idea"), "Hello and #ideas.\n`#idea` stays\n```\n#idea\n```\n\n");
        assert_eq!(remove_inline_tag("no tags here", "x"), "no tags here");
    }

    #[test]
    fn scan_lists_folders_and_trash() {
        let root = tmp("folders");
        write_note(&root, "A/B/n.md", "x").unwrap();
        fs::create_dir_all(root.join("Empty")).unwrap();
        write_note(&root, "x.md", "y").unwrap();
        trash_note(&root, "x.md").unwrap();
        let s = scan(&root).unwrap();
        assert_eq!(s.folders, ["A", "A/B", "Empty"]);
        assert_eq!(scan_trash(&root).unwrap()[0].path, ".trash/x.md");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn attachment_names_are_safe_and_unique() {
        let root = tmp("att");
        assert_eq!(attachment_path(&root, "Photo.PNG").unwrap(), "attachments/Photo.png");
        assert_eq!(attachment_path(&root, "../../etc/x.jpg").unwrap(), "attachments/x.jpg");
        assert_eq!(attachment_path(&root, "a:b.webp").unwrap(), "attachments/a-b.webp");
        assert!(attachment_path(&root, "run.sh").is_err());
        assert!(attachment_path(&root, "page.svg").is_err(), "svg can carry script, so it is not accepted from outside");
        assert!(attachment_path(&root, "noext").is_err());
        fs::create_dir_all(root.join("attachments")).unwrap();
        fs::write(root.join("attachments/p.png"), [1]).unwrap();
        assert_eq!(attachment_path(&root, "p.png").unwrap(), "attachments/p 1.png");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn names() {
        assert_eq!(file_name_for("a/b: c?"), "a-b- c-.md");
        assert_eq!(file_name_for("  "), "Untitled.md");
        assert_eq!(file_name_for("..hidden"), "hidden.md");
        let root = tmp("uniq");
        write_note(&root, "Note.md", "").unwrap();
        assert_eq!(unique_path(&root, "", "Note"), "Note 1.md");
        assert_eq!(unique_path(&root, "Sub/", "Note"), "Sub/Note.md");
        let _ = fs::remove_dir_all(&root);
    }
}
