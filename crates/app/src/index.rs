//! In-memory view of a vault plus every operation that changes files in it.
//!
//! A note's id is its vault-relative path (`Work/Plan.md`). Notes in `.trash/` are kept in the
//! index with `trashed = true`. All file access goes through [`crate::vault`], which refuses paths
//! outside the vault root.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::vault::{self, ParsedNote};

#[derive(Debug, Clone)]
pub struct Entry {
    pub parsed: ParsedNote,
    pub modified: u64,
    pub size: u64,
    pub trashed: bool,
}

pub struct Index {
    root: PathBuf,
    entries: BTreeMap<String, Entry>,
    folders: BTreeSet<String>,
    attachments: Vec<String>,
    /// Files this index wrote itself: always parsed again, because a rewrite can keep the same size
    /// and (on coarse clocks) the same modification time.
    touched: BTreeSet<String>,
    /// Set when the vault is encrypted (see `vaultcrypt`).
    cipher: Option<std::sync::Arc<crate::vaultcrypt::Cipher>>,
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}

pub fn stem(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.strip_suffix(".md").unwrap_or(name)
}

pub fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(f, _)| f)
}

impl Index {
    pub fn open(root: &Path) -> Result<Self, String> {
        Self::open_with(root, None)
    }

    pub fn open_with(root: &Path, cipher: Option<std::sync::Arc<crate::vaultcrypt::Cipher>>) -> Result<Self, String> {
        fs::create_dir_all(root).map_err(io)?;
        let mut index = Index { root: root.to_path_buf(), entries: BTreeMap::new(), folders: BTreeSet::new(), attachments: Vec::new(), touched: BTreeSet::new(), cipher };
        index.rescan()?;
        Ok(index)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn cipher(&self) -> Option<std::sync::Arc<crate::vaultcrypt::Cipher>> {
        self.cipher.clone()
    }

    /// Switches the vault to encrypted (or back to plain) after its files were converted, and reads everything again.
    pub fn set_cipher(&mut self, cipher: Option<std::sync::Arc<crate::vaultcrypt::Cipher>>) -> Result<(), String> {
        self.cipher = cipher;
        self.entries.clear();
        self.rescan()?;
        Ok(())
    }

    /// Re-reads the vault. Files whose modification time and size are unchanged are not parsed again.
    /// Returns whether anything changed (including edits made by other programs).
    pub fn rescan(&mut self) -> Result<bool, String> {
        let scan = vault::scan(&self.root).map_err(io)?;
        let trash = vault::scan_trash(&self.root).map_err(io)?;
        let mut next = BTreeMap::new();
        for (f, trashed) in scan.notes.iter().map(|f| (f, false)).chain(trash.iter().map(|f| (f, true))) {
            let reuse = self.entries.get(&f.path).filter(|e| !self.touched.contains(&f.path) && e.modified == f.modified && e.size == f.size && e.trashed == trashed);
            let entry = match reuse {
                Some(e) => e.clone(),
                None => {
                    let text = vault::read_note_with(self.cipher.as_deref(), &self.root, &f.path).map_err(io)?;
                    Entry { parsed: vault::parse_note(&text), modified: f.modified, size: f.size, trashed }
                }
            };
            next.insert(f.path.clone(), entry);
        }
        self.touched.clear();
        let folders: BTreeSet<String> = scan.folders.into_iter().collect();
        let attachments: Vec<String> = scan.attachments.into_iter().map(|f| f.path).collect();
        let same = next.len() == self.entries.len()
            && next.iter().all(|(k, v)| self.entries.get(k).is_some_and(|o| o.modified == v.modified && o.size == v.size && o.trashed == v.trashed))
            && folders == self.folders
            && attachments == self.attachments;
        self.entries = next;
        self.folders = folders;
        self.attachments = attachments;
        Ok(!same)
    }

    // ---- reading -----------------------------------------------------------------------------

    pub fn entry(&self, path: &str) -> Option<&Entry> {
        self.entries.get(path)
    }

    pub fn entries(&self) -> impl Iterator<Item = (&String, &Entry)> {
        self.entries.iter()
    }

    pub fn folders(&self) -> &BTreeSet<String> {
        &self.folders
    }

    pub fn attachments(&self) -> &[String] {
        &self.attachments
    }

    fn live_paths(&self) -> Vec<String> {
        self.entries.iter().filter(|(_, e)| !e.trashed).map(|(p, _)| p.clone()).collect()
    }

    /// Notes that link to `path`, as paths, sorted.
    pub fn backlinks(&self, path: &str) -> Vec<String> {
        let live: BTreeMap<String, ParsedNote> = self.entries.iter().filter(|(_, e)| !e.trashed).map(|(p, e)| (p.clone(), e.parsed.clone())).collect();
        vault::backlinks(&live).remove(path).unwrap_or_default()
    }

    /// Resolves the target of a `[[link]]` to a note path.
    pub fn resolve_link(&self, target: &str) -> Option<String> {
        vault::resolve(target, &self.live_paths()).map(str::to_string)
    }

    /// Resolves an embed such as `![[photo.png]]` to an attachment path.
    pub fn resolve_attachment(&self, target: &str) -> Option<String> {
        vault::resolve_file(target, &self.attachments).map(str::to_string)
    }

    /// Notes as `(path, title)` and resolved links as `(from, to)` pairs, for the graph view.
    pub fn graph(&self) -> (Vec<(String, String)>, Vec<(String, String)>) {
        let live = self.live_paths();
        let nodes = live.iter().map(|p| (p.clone(), stem(p).to_string())).collect();
        let mut edges = BTreeSet::new();
        for p in &live {
            for l in &self.entries[p].parsed.links {
                if l.target.is_empty() {
                    continue;
                }
                if let Some(to) = vault::resolve(&l.target, &live) {
                    if to != p {
                        edges.insert((p.clone(), to.to_string()));
                    }
                }
            }
        }
        (nodes, edges.into_iter().collect())
    }

    // ---- notes -------------------------------------------------------------------------------

    /// Creates an empty note named `title` in `folder` and returns its path.
    pub fn create(&mut self, folder: &str, title: &str) -> Result<String, String> {
        let title = if title.trim().is_empty() { "Untitled" } else { title };
        let path = vault::unique_path(&self.root, folder, title);
        vault::write_note_with(self.cipher.as_deref(), &self.root, &path, "").map_err(io)?;
        self.rescan()?;
        Ok(path)
    }

    fn live(&self, path: &str) -> Result<&Entry, String> {
        match self.entries.get(path) {
            Some(e) if !e.trashed => Ok(e),
            Some(_) => Err(format!("note {path} is in the trash")),
            None => Err(format!("note {path} not found")),
        }
    }

    /// Rewrites the file for `path` through `edit(front, body) -> (front, body)`. Writes only when
    /// the text actually changes, so autosave never touches files needlessly.
    fn edit(&mut self, path: &str, edit: impl FnOnce(String, String) -> (String, String)) -> Result<(), String> {
        let entry = self.live(path)?;
        let (front, body) = (entry.parsed.front.clone(), entry.parsed.body.clone());
        let old = vault::read_note_with(self.cipher.as_deref(), &self.root, path).map_err(io)?;
        let (front, body) = edit(front, body);
        let new = vault::join_frontmatter(&front, &body);
        if new != old {
            vault::write_note_with(self.cipher.as_deref(), &self.root, path, &new).map_err(io)?;
            self.touched.insert(path.to_string());
            self.rescan()?;
        }
        Ok(())
    }

    /// Saves body, pin state and (if it differs from the file name) the title. A new title renames the
    /// file and updates `[[links]]` in other notes. Returns the note's path, which changes on rename.
    pub fn save(&mut self, path: &str, title: &str, body: &str, pinned: bool) -> Result<String, String> {
        self.edit(path, |front, _| {
            let front = vault::set_prop(&front, "pinned", &if pinned { vec!["true".to_string()] } else { vec![] });
            (front, body.to_string())
        })?;
        let title = title.trim();
        if title.is_empty() || title == stem(path) || vault::file_name_for(title) == path.rsplit('/').next().unwrap_or(path) {
            return Ok(path.to_string());
        }
        self.rename(path, title)
    }

    fn rename(&mut self, path: &str, title: &str) -> Result<String, String> {
        let old_stem = stem(path).to_string();
        let new_path = vault::unique_path(&self.root, folder_of(path), title);
        let from = vault::safe_join(&self.root, path).map_err(io)?;
        let to = vault::safe_join(&self.root, &new_path).map_err(io)?;
        fs::rename(from, to).map_err(io)?;
        let new_stem = stem(&new_path).to_string();
        // Fix links in every other note that pointed at the old name.
        let targets: Vec<String> = self
            .entries
            .iter()
            .filter(|(p, e)| !e.trashed && p.as_str() != path)
            .filter(|(_, e)| e.parsed.links.iter().any(|l| stem(&l.target).eq_ignore_ascii_case(&old_stem) && !l.target.contains('/')))
            .map(|(p, _)| p.clone())
            .collect();
        for p in targets {
            let text = vault::read_note_with(self.cipher.as_deref(), &self.root, &p).map_err(io)?;
            let fixed = vault::rewrite_links(&text, &old_stem, &new_stem);
            if fixed != text {
                vault::write_note_with(self.cipher.as_deref(), &self.root, &p, &fixed).map_err(io)?;
                self.touched.insert(p.clone());
            }
        }
        self.rescan()?;
        Ok(new_path)
    }

    pub fn set_status(&mut self, path: &str, status: Option<&str>) -> Result<(), String> {
        self.edit(path, |front, body| (vault::set_prop(&front, "status", &status.map(|s| vec![s.to_string()]).unwrap_or_default()), body))
    }

    /// Sets the tags of a note. Tags that exist in the properties block are written back there;
    /// a tag that was only written inline (`#tag`) is removed from the text when it is dropped.
    pub fn set_tags(&mut self, path: &str, tags: &[String]) -> Result<(), String> {
        let current = self.live(path)?.parsed.tags.clone();
        self.edit(path, |front, body| {
            let mut body = body;
            for old in &current {
                if !tags.iter().any(|t| t.eq_ignore_ascii_case(old)) {
                    body = vault::remove_inline_tag(&body, old);
                }
            }
            let inline = vault::extract_tags(&body);
            let fm: Vec<String> = tags.iter().filter(|t| !inline.iter().any(|i| i.eq_ignore_ascii_case(t))).cloned().collect();
            (vault::set_prop(&front, "tags", &fm), body)
        })
    }

    /// Moves a note into `folder` ("" is the vault root). Returns the new path.
    pub fn move_to(&mut self, path: &str, folder: &str) -> Result<String, String> {
        self.live(path)?;
        let folder = folder.trim_matches('/');
        if folder_of(path) == folder {
            return Ok(path.to_string());
        }
        let new_path = vault::unique_path(&self.root, folder, stem(path));
        let from = vault::safe_join(&self.root, path).map_err(io)?;
        let to = vault::safe_join(&self.root, &new_path).map_err(io)?;
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(io)?;
        }
        fs::rename(from, to).map_err(io)?;
        self.rescan()?;
        Ok(new_path)
    }

    pub fn trash(&mut self, path: &str) -> Result<(), String> {
        self.live(path)?;
        vault::trash_note(&self.root, path).map_err(io)?;
        self.rescan().map(|_| ())
    }

    /// Restores a trashed note to the vault root (the trash does not remember where it came from).
    pub fn restore(&mut self, path: &str) -> Result<String, String> {
        match self.entries.get(path) {
            Some(e) if e.trashed => {}
            _ => return Err(format!("note {path} is not in the trash")),
        }
        let new_path = vault::unique_path(&self.root, "", stem(path));
        let from = vault::safe_join(&self.root, path).map_err(io)?;
        let to = vault::safe_join(&self.root, &new_path).map_err(io)?;
        fs::rename(from, to).map_err(io)?;
        self.rescan()?;
        Ok(new_path)
    }

    /// Permanently deletes a note that is already in the trash.
    pub fn delete(&mut self, path: &str) -> Result<(), String> {
        match self.entries.get(path) {
            Some(e) if e.trashed => {}
            Some(_) => return Err("move the note to the trash before deleting it for good".to_string()),
            None => return Err(format!("note {path} not found")),
        }
        fs::remove_file(vault::safe_join(&self.root, path).map_err(io)?).map_err(io)?;
        self.rescan().map(|_| ())
    }

    pub fn empty_trash(&mut self) -> Result<usize, String> {
        let trashed: Vec<String> = self.entries.iter().filter(|(_, e)| e.trashed).map(|(p, _)| p.clone()).collect();
        for p in &trashed {
            fs::remove_file(vault::safe_join(&self.root, p).map_err(io)?).map_err(io)?;
        }
        self.rescan()?;
        Ok(trashed.len())
    }

    /// Writes a complete note file (used when importing). Never overwrites: a free name is chosen.
    pub fn import(&mut self, folder: &str, title: &str, text: &str, trashed: bool) -> Result<String, String> {
        let title = if title.trim().is_empty() { "Untitled" } else { title };
        let path = vault::unique_path(&self.root, folder, title);
        vault::write_note_with(self.cipher.as_deref(), &self.root, &path, text).map_err(io)?;
        let path = if trashed { vault::trash_note(&self.root, &path).map_err(io)? } else { path };
        self.rescan()?;
        Ok(path)
    }

    /// Saves image bytes into `attachments/` and returns the path (never overwrites).
    pub fn add_attachment(&mut self, name: &str, bytes: &[u8]) -> Result<String, String> {
        let rel = vault::attachment_path(&self.root, name)?;
        let file = vault::safe_join(&self.root, &rel).map_err(io)?;
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(io)?;
        }
        fs::write(&file, crate::vaultcrypt::seal_bytes(self.cipher.as_deref(), bytes)?).map_err(io)?;
        self.rescan()?;
        Ok(rel)
    }

    /// Makes sure a folder exists (all the way down) and returns its path.
    pub fn ensure_folder(&mut self, rel: &str) -> Result<String, String> {
        if rel.is_empty() {
            return Ok(String::new());
        }
        fs::create_dir_all(vault::safe_join(&self.root, rel).map_err(io)?).map_err(io)?;
        self.rescan()?;
        Ok(rel.to_string())
    }

    // ---- folders -----------------------------------------------------------------------------

    pub fn create_folder(&mut self, parent: &str, name: &str) -> Result<String, String> {
        let name = vault::folder_name(name).ok_or("folder name cannot be empty")?;
        let rel = if parent.is_empty() { name } else { format!("{}/{name}", parent.trim_matches('/')) };
        fs::create_dir_all(vault::safe_join(&self.root, &rel).map_err(io)?).map_err(io)?;
        self.rescan()?;
        Ok(rel)
    }

    /// Renames the last segment of `path`. Returns the new path.
    pub fn rename_folder(&mut self, path: &str, name: &str) -> Result<String, String> {
        let name = vault::folder_name(name).ok_or("folder name cannot be empty")?;
        let new_path = if folder_of(path).is_empty() { name } else { format!("{}/{name}", folder_of(path)) };
        if new_path == path {
            return Ok(new_path);
        }
        let to = vault::safe_join(&self.root, &new_path).map_err(io)?;
        if to.exists() {
            return Err(format!("{new_path} already exists"));
        }
        fs::rename(vault::safe_join(&self.root, path).map_err(io)?, to).map_err(io)?;
        self.rescan()?;
        Ok(new_path)
    }

    /// Deletes a folder without deleting anything in it: its contents move up one level.
    pub fn delete_folder(&mut self, path: &str) -> Result<(), String> {
        let dir = vault::safe_join(&self.root, path).map_err(io)?;
        let parent = folder_of(path).to_string();
        let parent_dir = if parent.is_empty() { self.root.clone() } else { vault::safe_join(&self.root, &parent).map_err(io)? };
        for entry in fs::read_dir(&dir).map_err(io)? {
            let entry = entry.map_err(io)?;
            let name = entry.file_name().to_string_lossy().to_string();
            let (base, ext) = match name.rsplit_once('.') {
                Some((b, e)) if entry.file_type().map_err(io)?.is_file() => (b.to_string(), format!(".{e}")),
                _ => (name.clone(), String::new()),
            };
            let mut n = 0;
            let target = loop {
                let candidate = parent_dir.join(if n == 0 { name.clone() } else { format!("{base} {n}{ext}") });
                if !candidate.exists() {
                    break candidate;
                }
                n += 1;
            };
            fs::rename(entry.path(), target).map_err(io)?;
        }
        fs::remove_dir(&dir).map_err(io)?;
        self.rescan().map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault_dir(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("nf-index-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn create_save_rename_updates_links() {
        let root = vault_dir("rename");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("", "Alpha").unwrap();
        let b = ix.create("Sub", "Beta").unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("Alpha.md", "Sub/Beta.md"));
        ix.save(&b, "Beta", "see [[Alpha]] and [[alpha#H|x]] and `[[Alpha]]`", false).unwrap();
        assert_eq!(ix.backlinks("Alpha.md"), ["Sub/Beta.md"]);

        let new = ix.save(&a, "Gamma", "body #idea", true).unwrap();
        assert_eq!(new, "Gamma.md");
        assert!(!root.join("Alpha.md").exists());
        let text = fs::read_to_string(root.join("Sub/Beta.md")).unwrap();
        assert_eq!(text, "see [[Gamma]] and [[Gamma#H|x]] and `[[Alpha]]`");
        let g = ix.entry("Gamma.md").unwrap();
        assert_eq!(g.parsed.prop("pinned"), Some("true"));
        assert_eq!(g.parsed.tags, ["idea"]);
        assert_eq!(fs::read_to_string(root.join("Gamma.md")).unwrap(), "---\npinned: true\n---\nbody #idea");
        assert_eq!(ix.backlinks("Gamma.md"), ["Sub/Beta.md"]);

        // unpin removes the property and the now-empty frontmatter block
        ix.save("Gamma.md", "Gamma", "body #idea", false).unwrap();
        assert_eq!(fs::read_to_string(root.join("Gamma.md")).unwrap(), "body #idea");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rename_never_overwrites() {
        let root = vault_dir("collide");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("", "A").unwrap();
        ix.create("", "B").unwrap();
        ix.save(&a, "A", "keep", false).unwrap();
        let moved = ix.save(&a, "B", "keep", false).unwrap();
        assert_eq!(moved, "B 1.md");
        assert!(root.join("B.md").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unchanged_save_does_not_write() {
        let root = vault_dir("noop");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("", "A").unwrap();
        ix.save(&a, "A", "x", false).unwrap();
        let before = fs::metadata(root.join("A.md")).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        ix.save(&a, "A", "x", false).unwrap();
        assert_eq!(fs::metadata(root.join("A.md")).unwrap().modified().unwrap(), before);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tags_status_and_external_edits() {
        let root = vault_dir("tags");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("", "A").unwrap();
        ix.save(&a, "A", "text #inline", false).unwrap();
        ix.set_tags(&a, &["inline".into(), "extra".into()]).unwrap();
        let e = ix.entry(&a).unwrap();
        assert_eq!(e.parsed.tags, ["extra", "inline"]);
        ix.set_tags(&a, &["extra".into()]).unwrap(); // drops the inline one from the text
        assert_eq!(ix.entry(&a).unwrap().parsed.tags, ["extra"]);
        assert!(!ix.entry(&a).unwrap().parsed.body.contains("#inline"));
        ix.set_status(&a, Some("doing")).unwrap();
        assert_eq!(ix.entry(&a).unwrap().parsed.prop("status"), Some("doing"));
        ix.set_status(&a, None).unwrap();
        assert_eq!(ix.entry(&a).unwrap().parsed.prop("status"), None);

        // a file written by another program is picked up by rescan, and reported as a change
        assert!(!ix.rescan().unwrap());
        fs::write(root.join("Outside.md"), "---\ntags: [ext]\n---\nhi [[A]]").unwrap();
        assert!(ix.rescan().unwrap());
        assert_eq!(ix.entry("Outside.md").unwrap().parsed.tags, ["ext"]);
        assert_eq!(ix.backlinks(&a), ["Outside.md"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn trash_restore_delete() {
        let root = vault_dir("trash");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("Sub", "A").unwrap();
        assert!(ix.delete(&a).is_err()); // must be trashed first
        ix.trash(&a).unwrap();
        assert!(ix.entry(&a).is_none());
        let t = ix.entry(".trash/A.md").unwrap();
        assert!(t.trashed);
        assert!(ix.save(".trash/A.md", "A", "x", false).is_err());
        assert!(ix.backlinks(".trash/A.md").is_empty());
        let back = ix.restore(".trash/A.md").unwrap();
        assert_eq!(back, "A.md");
        ix.trash(&back).unwrap();
        assert_eq!(ix.empty_trash().unwrap(), 1);
        assert!(!root.join(".trash/A.md").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn folders_create_rename_delete_move() {
        let root = vault_dir("folders");
        let mut ix = Index::open(&root).unwrap();
        assert_eq!(ix.create_folder("", "Work").unwrap(), "Work");
        assert_eq!(ix.create_folder("Work", "Clients").unwrap(), "Work/Clients");
        let n = ix.create("Work/Clients", "Acme").unwrap();
        assert_eq!(ix.rename_folder("Work", "Job").unwrap(), "Job");
        assert!(ix.entry("Job/Clients/Acme.md").is_some());
        assert!(ix.entry(&n).is_none());
        let moved = ix.move_to("Job/Clients/Acme.md", "").unwrap();
        assert_eq!(moved, "Acme.md");
        ix.delete_folder("Job").unwrap(); // Clients moves up
        assert!(ix.folders().contains("Clients") && !ix.folders().contains("Job"));
        assert!(ix.create_folder("", "a/b").unwrap().starts_with("a-b")); // separators are sanitised
        assert!(ix.rename_folder("Clients", "../escape").unwrap().contains("escape"));
        assert!(!root.parent().unwrap().join("escape").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn graph_and_resolution() {
        let root = vault_dir("graph");
        let mut ix = Index::open(&root).unwrap();
        let a = ix.create("", "A").unwrap();
        let b = ix.create("", "B").unwrap();
        ix.save(&a, "A", "[[B]] [[B]] [[Nope]] ![[pic.png]]", false).unwrap();
        fs::write(root.join("pic.png"), [1u8]).unwrap();
        ix.rescan().unwrap();
        let (nodes, edges) = ix.graph();
        assert_eq!(nodes.len(), 2);
        assert_eq!(edges, [("A.md".to_string(), b.clone())]);
        assert_eq!(ix.resolve_link("b").as_deref(), Some("B.md"));
        assert_eq!(ix.resolve_attachment("pic.png").as_deref(), Some("pic.png"));
        assert_eq!(ix.resolve_link("Nope"), None);
        let _ = fs::remove_dir_all(&root);
    }
}
