//! The app's note operations, independent of Tauri so they can be tested directly.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::index::{self, Index};
use crate::{tutorial, vault};

use noteforge_core::{ChangeBatch, Envelope, Event, Peer, Replica, Status, SystemTimeSource, Task, TaskStatus};
use noteforge_store::Store;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub preview: String,
    #[ts(type = "number")]
    pub updated_ms: u64,
    pub pinned: bool,
    pub book: Option<String>,
    pub tags: Vec<String>,
    pub status: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct NoteView {
    pub id: String,
    pub title: String,
    pub body: String,
    pub pinned: bool,
    pub book: Option<String>,
    pub tags: Vec<String>,
    pub status: String,
    pub trashed: bool,
    #[ts(type = "number")]
    pub updated_ms: u64,
    /// Notes that link to this one.
    pub backlinks: Vec<LinkRef>,
}

/// Which notes the list shows. `kind` is one of all, pinned, unfiled, book, tag.
#[derive(Debug, Default, Deserialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct Filter {
    pub kind: String,
    #[ts(optional)]
    pub id: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct BookView {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    /// Notes in this notebook and everything below it.
    pub count: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct TagView {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub count: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct Sidebar {
    pub total: usize,
    pub pinned: usize,
    pub unfiled: usize,
    pub trash: usize,
    pub books: Vec<BookView>,
    pub tags: Vec<TagView>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct TaskView {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub status: String,
    pub priority: u8,
    pub due: Option<String>,
    pub time: Option<String>,
    pub parent: Option<String>,
    pub book: Option<String>,
    pub tags: Vec<String>,
    /// Comes from another system (Jira): shown here, changed there.
    pub readonly: bool,
}

/// Everything the UI can change on a task. Sent whole, so one call saves one edit.
#[derive(Debug, Deserialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct TaskInput {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub status: String,
    #[serde(default)]
    pub priority: u8,
    pub due: Option<String>,
    pub time: Option<String>,
    pub parent: Option<String>,
    pub book: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct EventView {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub date: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub book: Option<String>,
    pub tags: Vec<String>,
    /// Ticked off by the user.
    pub done: bool,
    /// Comes from Google Calendar: shown, but not editable here.
    pub readonly: bool,
    /// The online meeting (Google Meet, Zoom or Teams) of the event, to join with one click.
    pub link: Option<String>,
}

#[derive(Debug, Deserialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct EventInput {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub date: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub book: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub done: bool,
}

/// A link target shown in backlink lists and the graph.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct LinkRef {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct TextLink {
    pub target: String,
    /// The note it points to, or None when that note does not exist (yet).
    pub id: Option<String>,
    pub title: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct VaultInfo {
    pub path: String,
    pub notes: usize,
    pub folders: usize,
    pub attachments: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct GraphView {
    pub nodes: Vec<LinkRef>,
    pub edges: Vec<(String, String)>,
}

/// A note as the rest of the service sees it: file facts turned into the ids the UI already uses
/// (folders are notebooks, tag names are tag ids).
struct N {
    id: String,
    title: String,
    body: String,
    pinned: bool,
    book: Option<String>,
    tags: BTreeSet<String>,
    status: Status,
    trashed: bool,
    modified: u64,
}

pub struct Notes {
    replica: Replica,
    store: Store,
    index: Index,
    /// Where the chosen vault folder is remembered (next to the database).
    config: Option<PathBuf>,
    /// Where the keys of an encrypted vault come from (see `vaultcrypt`).
    access: crate::vaultcrypt::Access,
}

fn default_vault() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).ok_or("cannot find your home folder")?;
    Ok(PathBuf::from(home).join("Documents").join("Noteforge Vault"))
}

/// Standard base64 (RFC 4648) with padding.
pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Decodes standard base64 (padding optional, whitespace ignored). `None` for anything else.
pub fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

fn status_from(v: Option<&str>) -> Status {
    match v {
        Some("backlog") => Status::Backlog,
        Some("todo") => Status::Todo,
        Some("doing") => Status::Doing,
        Some("done") => Status::Done,
        _ => Status::None,
    }
}

impl Notes {
    /// Opens the app data. The vault folder is the one remembered next to the database; on the very
    /// first run it is `~/Documents/Noteforge Vault`, filled with the tutorial, and notes from an
    /// older database are exported into it (the old copies are left in place).
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        Self::open_keyed(path, None, crate::vaultcrypt::Access::default())
    }

    /// Like `open`, with the key that encrypts the database (64 hex digits; see `noteforge_store::Store::open_keyed`).
    pub fn open_keyed(path: impl AsRef<Path>, key: Option<&str>, access: crate::vaultcrypt::Access) -> Result<Self, String> {
        let path = path.as_ref();
        let config = path.with_file_name("vault-path.txt");
        let saved = std::fs::read_to_string(&config).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let first_run = saved.is_none();
        let root = match saved {
            Some(s) => PathBuf::from(s),
            None => default_vault()?,
        };
        let mut notes = Self::open_with_vault_keyed(path, &root, key, access)?;
        notes.config = Some(config.clone());
        if first_run {
            tutorial::seed(&root).map_err(|e| e.to_string())?;
            notes.migrate_legacy()?;
            std::fs::write(&config, root.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
            notes.refresh()?;
        }
        Ok(notes)
    }

    /// Opens with an explicit vault folder, without tutorial or migration.
    pub fn open_with_vault(path: impl AsRef<Path>, vault: &Path) -> Result<Self, String> {
        Self::open_with_vault_keyed(path, vault, None, crate::vaultcrypt::Access::default())
    }

    pub fn open_with_vault_keyed(path: impl AsRef<Path>, vault: &Path, key: Option<&str>, access: crate::vaultcrypt::Access) -> Result<Self, String> {
        // an encrypted vault needs its key before anything is read
        let cipher = crate::vaultcrypt::load(vault, &access)?;
        let mut store = Store::open_keyed(path, key).map_err(|e| e.to_string())?;
        let replica = store.open_replica(Box::new(SystemTimeSource)).map_err(|e| e.to_string())?;
        let index = Index::open_with(vault, cipher)?;
        let mut notes = Self { replica, store, index, config: None, access };
        notes.sync_meta()?;
        Ok(notes)
    }

    // ---- vault ------------------------------------------------------------------------------------

    /// Picks up changes made outside the app. Returns whether anything changed.
    pub fn refresh(&mut self) -> Result<bool, String> {
        let changed = self.index.rescan()?;
        if changed {
            self.sync_meta()?;
        }
        Ok(changed)
    }

    /// The cipher of an encrypted vault, for code that reads vault files itself (sync).
    pub fn vault_cipher(&self) -> Option<std::sync::Arc<crate::vaultcrypt::Cipher>> {
        self.index.cipher()
    }

    pub fn vault_encrypted(&self) -> bool {
        self.index.cipher().is_some()
    }

    /// Encrypts the whole vault and returns the recovery key (shown once). Nothing else may write to the vault meanwhile:
    /// the caller holds the notes lock.
    pub fn encrypt_vault(&mut self) -> Result<String, String> {
        if self.vault_encrypted() {
            return Err("this vault is already encrypted".into());
        }
        let (cipher, recovery) = crate::vaultcrypt::encrypt_vault(self.index.root(), &self.access)?;
        self.index.set_cipher(Some(cipher))?;
        Ok(recovery)
    }

    /// Writes every file back as plain content and turns encryption off.
    pub fn decrypt_vault(&mut self) -> Result<usize, String> {
        let cipher = self.index.cipher().ok_or("this vault is not encrypted")?;
        let n = crate::vaultcrypt::decrypt_vault(self.index.root(), &cipher)?;
        self.index.set_cipher(None)?;
        Ok(n)
    }

    pub fn vault_info(&self) -> VaultInfo {
        VaultInfo {
            path: self.index.root().to_string_lossy().to_string(),
            notes: self.index.entries().filter(|(_, e)| !e.trashed).count(),
            folders: self.index.folders().len(),
            attachments: self.index.attachments().len(),
        }
    }

    /// Switches to another vault folder (created if needed). An empty folder gets the tutorial.
    pub fn set_vault(&mut self, path: &str) -> Result<VaultInfo, String> {
        let path = path.trim();
        if path.is_empty() {
            return Err("choose a folder".to_string());
        }
        let root = PathBuf::from(path);
        if !root.is_absolute() {
            return Err("the vault folder must be an absolute path".to_string());
        }
        let index = Index::open_with(&root, crate::vaultcrypt::load(&root, &self.access)?)?;
        let empty = index.entries().next().is_none();
        self.index = index;
        if empty {
            tutorial::seed(&root).map_err(|e| e.to_string())?;
            self.index.rescan()?;
        }
        if let Some(cfg) = &self.config {
            std::fs::write(cfg, root.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
        }
        self.sync_meta()?;
        Ok(self.vault_info())
    }

    /// Exports notes stored in the database (from before the vault existed) as Markdown files.
    /// Nothing is deleted from the database.
    pub fn migrate_legacy(&mut self) -> Result<usize, String> {
        let legacy: Vec<(String, noteforge_core::Note)> = self.replica.notes().into_iter().map(|(id, n)| (id.to_string(), n.clone())).collect();
        let mut count = 0;
        for (_, note) in legacy {
            let folder = note.book.as_deref().and_then(|b| self.folder_for_book(b)).unwrap_or_default();
            let tag_names: Vec<String> =
                self.replica.tags().into_iter().filter(|(id, _)| note.tags.contains(*id)).map(|(_, t)| t.name.clone()).collect();
            let mut front = String::new();
            if !tag_names.is_empty() {
                front = vault::set_prop(&front, "tags", &tag_names);
            }
            if note.pinned {
                front = vault::set_prop(&front, "pinned", &["true".to_string()]);
            }
            if note.status != Status::None {
                front = vault::set_prop(&front, "status", &[status_name(note.status).to_string()]);
            }
            if !folder.is_empty() {
                self.index.ensure_folder(&folder)?;
            }
            self.index.import(&folder, &note.title, &vault::join_frontmatter(&front, &note.body), note.trashed)?;
            count += 1;
        }
        self.sync_meta()?;
        Ok(count)
    }

    /// Every folder in the vault has a notebook and every tag name a tag, so tasks, events and the
    /// sidebar keep working with ids.
    fn sync_meta(&mut self) -> Result<(), String> {
        let mut dirty = false;
        let folders: Vec<String> = self.index.folders().iter().cloned().collect(); // parents sort first
        for folder in folders {
            if self.book_id_for_folder(&folder).is_some() {
                continue;
            }
            let (parent, name) = match folder.rsplit_once('/') {
                Some((p, n)) => (self.book_id_for_folder(p), n.to_string()),
                None => (None, folder.clone()),
            };
            self.replica.create_book(&name, parent.as_deref());
            dirty = true;
        }
        let mut names: Vec<String> = Vec::new();
        for (_, e) in self.index.entries() {
            names.extend(e.parsed.tags.iter().cloned());
        }
        for name in names {
            if !self.replica.tags().iter().any(|(_, t)| t.name.eq_ignore_ascii_case(&name)) {
                self.replica.create_tag(&name);
                dirty = true;
            }
        }
        if dirty {
            self.persist()?;
        }
        Ok(())
    }

    fn book_id_for_folder(&self, folder: &str) -> Option<String> {
        if folder.is_empty() {
            return None;
        }
        let books = self.replica.books();
        let mut parent: Option<String> = None;
        for seg in folder.split('/') {
            let found = books.iter().find(|(_, b)| b.name == seg && b.parent == parent)?;
            parent = Some(found.0.to_string());
        }
        parent
    }

    /// The folder path for a notebook: its name chain up to the root.
    /// The folder path of a notebook (`Products/Payslip portal`), or None when it does not exist (any more).
    pub fn book_path(&self, id: &str) -> Option<String> {
        self.folder_for_book(id)
    }

    fn folder_for_book(&self, id: &str) -> Option<String> {
        let books = self.replica.books();
        let mut names = Vec::new();
        let mut cur = Some(id.to_string());
        while let Some(c) = cur {
            let (_, b) = books.iter().find(|(bid, _)| *bid == c)?;
            names.push(b.name.clone());
            if names.len() > 64 {
                return None;
            }
            cur = b.parent.clone();
        }
        names.reverse();
        Some(names.join("/"))
    }

    fn tag_name(&self, id: &str) -> Option<String> {
        self.replica.tags().into_iter().find(|(t, _)| *t == id).map(|(_, t)| t.name.clone())
    }

    fn notes_all(&self) -> Vec<N> {
        let folder_ids: HashMap<String, String> =
            self.index.folders().iter().filter_map(|f| self.book_id_for_folder(f).map(|id| (f.clone(), id))).collect();
        let tag_ids: HashMap<String, String> =
            self.replica.tags().into_iter().map(|(id, t)| (t.name.to_lowercase(), id.to_string())).collect();
        self.index
            .entries()
            .map(|(path, e)| N {
                id: path.clone(),
                title: index::stem(path).to_string(),
                body: e.parsed.body.clone(),
                pinned: e.parsed.prop("pinned") == Some("true"),
                book: folder_ids.get(index::folder_of(path)).cloned(),
                tags: e.parsed.tags.iter().filter_map(|t| tag_ids.get(&t.to_lowercase()).cloned()).collect(),
                status: status_from(e.parsed.prop("status")),
                trashed: e.trashed,
                modified: e.modified,
            })
            .collect()
    }

    /// Ids of the live notes and of the tasks that are in any of these notebooks or in a notebook below them.
    pub fn ids_in_books(&self, books: &[String]) -> (HashSet<String>, HashSet<String>) {
        if books.is_empty() {
            return (HashSet::new(), HashSet::new());
        }
        let mut within: HashSet<String> = HashSet::new();
        for b in books {
            within.extend(self.book_subtree(b));
        }
        let notes = self.notes_all().into_iter().filter(|n| !n.trashed && n.book.as_ref().is_some_and(|b| within.contains(b))).map(|n| n.id).collect();
        let tasks = self.list_tasks().into_iter().filter(|t| t.book.as_ref().is_some_and(|b| within.contains(b))).map(|t| t.id).collect();
        (notes, tasks)
    }

    /// Ids of the live notes and of the tasks that belong to a product: in its notebook (or one below it) or carrying its tag.
    pub fn product_members(&self, book: Option<&str>, tag: Option<&str>) -> (HashSet<String>, HashSet<String>) {
        let within: HashSet<String> = book.map(|b| self.book_subtree(b)).unwrap_or_default().into_iter().collect();
        let mine = |b: &Option<String>, tags: &[String]| b.as_ref().is_some_and(|b| within.contains(b)) || tag.is_some_and(|t| tags.iter().any(|x| x == t));
        let notes = self.notes_all().into_iter().filter(|n| !n.trashed && mine(&n.book, &n.tags.iter().cloned().collect::<Vec<_>>())).map(|n| n.id).collect();
        let tasks = self.list_tasks().into_iter().filter(|t| mine(&t.book, &t.tags)).map(|t| t.id).collect();
        (notes, tasks)
    }

    /// Ids of `book` and every notebook below it.
    fn book_subtree(&self, book: &str) -> Vec<String> {
        let books = self.replica.books();
        let mut out = vec![book.to_string()];
        let mut i = 0;
        while i < out.len() {
            let parent = out[i].clone();
            for (id, b) in &books {
                if b.parent.as_deref() == Some(parent.as_str()) && !out.iter().any(|o| o == id) {
                    out.push((*id).to_string());
                }
            }
            i += 1;
        }
        out
    }

    /// (id, title, body, modified) of every live note, for searching by the local assistant.
    pub fn search_docs(&self) -> Vec<(String, String, String, u64)> {
        self.notes_all().into_iter().filter(|n| !n.trashed).map(|n| (n.id, n.title, n.body, n.modified)).collect()
    }

    /// Live notes, pinned first and then most recently edited. `filter` picks the view (the trash is
    /// its own view; everything else hides trashed notes). The query may use operators, see [`parse_query`].
    pub fn list(&self, filter: &Filter, query: Option<&str>) -> Vec<NoteSummary> {
        let q = parse_query(query.unwrap_or(""));
        let words: Vec<String> = q.text.split_whitespace().map(str::to_lowercase).collect();
        let tag_names: HashMap<String, String> =
            self.replica.tags().into_iter().map(|(id, t)| (id.to_string(), t.name.to_lowercase())).collect();
        let found: Vec<N> = self
            .notes_all()
            .into_iter()
            .filter(|n| {
                words.is_empty() || {
                    let tags: Vec<&str> = n.tags.iter().filter_map(|t| tag_names.get(t).map(String::as_str)).collect();
                    let hay = format!("{}\n{}\n{}", n.title, n.body, tags.join(" ")).to_lowercase();
                    words.iter().all(|w| hay.contains(w))
                }
            })
            .collect();
        let view_books = match (filter.kind.as_str(), filter.id.as_deref()) {
            ("book", Some(id)) => Some(self.book_subtree(id)),
            _ => None,
        };
        // Operators name things by label; resolve them to ids once. An unknown name matches nothing.
        let op_books: Option<Vec<String>> = q.book.as_ref().map(|name| {
            let mut ids = Vec::new();
            for (id, b) in self.replica.books() {
                if b.name.eq_ignore_ascii_case(name) {
                    ids.extend(self.book_subtree(id));
                }
            }
            ids
        });
        let op_tags: Option<Vec<String>> = q.tag.as_ref().map(|name| {
            self.replica
                .tags()
                .into_iter()
                .filter(|(_, t)| t.name.eq_ignore_ascii_case(name))
                .map(|(id, _)| id.to_string())
                .collect()
        });
        let op_status = q.status.as_deref().map(parse_status);
        let mut out: Vec<N> = found
            .into_iter()
            .filter(|n| (filter.kind == "trash") == n.trashed)
            .filter(|n| match filter.kind.as_str() {
                "pinned" => n.pinned,
                "unfiled" => n.book.is_none(),
                "book" => n.book.as_ref().is_some_and(|b| view_books.as_ref().is_some_and(|bs| bs.contains(b))),
                "tag" => filter.id.as_ref().is_some_and(|t| n.tags.contains(t)),
                _ => true,
            })
            .filter(|n| match &op_books {
                Some(bs) => n.book.as_ref().is_some_and(|b| bs.contains(b)),
                None => true,
            })
            .filter(|n| match &op_tags {
                Some(ts) => n.tags.iter().any(|t| ts.contains(t)),
                None => true,
            })
            .filter(|n| match &op_status {
                Some(Ok(st)) => n.status == *st,
                Some(Err(_)) => false,
                None => true,
            })
            .filter(|n| !q.pinned || n.pinned)
            .collect();
        out.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.modified.cmp(&a.modified)).then(a.id.cmp(&b.id)));
        out.into_iter()
            .map(|n| NoteSummary {
                preview: preview(&n.body),
                id: n.id,
                title: n.title,
                updated_ms: n.modified,
                pinned: n.pinned,
                book: n.book,
                tags: n.tags.into_iter().collect(),
                status: status_name(n.status).to_string(),
            })
            .collect()
    }

    pub fn sidebar(&self) -> Sidebar {
        let all = self.notes_all();
        let notes: Vec<&N> = all.iter().filter(|n| !n.trashed).collect();
        let mut books: Vec<BookView> = self
            .replica
            .books()
            .into_iter()
            .map(|(id, b)| {
                let subtree = self.book_subtree(id);
                BookView {
                    id: id.to_string(),
                    name: b.name.clone(),
                    parent: b.parent.clone(),
                    count: notes.iter().filter(|n| n.book.as_ref().is_some_and(|nb| subtree.contains(nb))).count(),
                }
            })
            .collect();
        books.sort_by_key(|b| b.name.to_lowercase());
        let mut tags: Vec<TagView> = self
            .replica
            .tags()
            .into_iter()
            .map(|(id, t)| TagView {
                id: id.to_string(),
                name: t.name.clone(),
                color: t.color.clone(),
                count: notes.iter().filter(|n| n.tags.contains(id)).count(),
            })
            .collect();
        tags.sort_by_key(|t| t.name.to_lowercase());
        Sidebar {
            total: notes.len(),
            pinned: notes.iter().filter(|n| n.pinned).count(),
            unfiled: notes.iter().filter(|n| n.book.is_none()).count(),
            trash: all.len() - notes.len(),
            books,
            tags,
        }
    }

    pub fn get(&self, id: &str) -> Result<NoteView, String> {
        let n = self.notes_all().into_iter().find(|n| n.id == id).ok_or_else(|| format!("note {id} not found"))?;
        let backlinks = self
            .index
            .backlinks(id)
            .into_iter()
            .map(|p| LinkRef { title: index::stem(&p).to_string(), id: p })
            .collect();
        Ok(NoteView {
            id: n.id,
            title: n.title,
            body: n.body,
            pinned: n.pinned,
            book: n.book,
            tags: n.tags.into_iter().collect(),
            status: status_name(n.status).to_string(),
            trashed: n.trashed,
            updated_ms: n.modified,
            backlinks,
        })
    }

    /// New empty note. It starts in `book` and carries `tag`, so "new note" while browsing a notebook
    /// or tag lands where the user is looking.
    pub fn create(&mut self, book: Option<&str>, tag: Option<&str>, status: Option<&str>) -> Result<NoteView, String> {
        let status = status.map(parse_status).transpose()?.unwrap_or_default();
        let folder = book.filter(|b| self.live_kind(b, "book")).and_then(|b| self.folder_for_book(b)).unwrap_or_default();
        let tag = tag.and_then(|t| self.tag_name(t));
        let folder = self.index.ensure_folder(&folder)?;
        let path = self.index.create(&folder, "")?;
        if let Some(name) = tag {
            self.index.set_tags(&path, &[name])?;
        }
        if status != Status::None {
            self.index.set_status(&path, Some(status_name(status)))?;
        }
        self.sync_meta()?;
        self.get(&path)
    }

    /// Creates a note in one step: named `title`, in `folder` (made if missing; "" is the vault root),
    /// with `body` and `tags`. Names are made file-safe. Used by integrations; the UI creates empty notes.
    pub fn create_note_in(&mut self, folder: &str, title: &str, body: &str, tags: &[String]) -> Result<NoteView, String> {
        let mut parts = Vec::new();
        for seg in folder.split('/').filter(|s| !s.trim().is_empty()) {
            parts.push(vault::folder_name(seg).ok_or("the folder name is not valid")?);
        }
        let folder = self.index.ensure_folder(&parts.join("/"))?;
        let path = self.index.create(&folder, title)?;
        let path = self.index.save(&path, title, body, false)?;
        let names: Vec<String> = tags
            .iter()
            .map(|t| t.trim().trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join("-").chars().take(80).collect::<String>())
            .filter(|t| !t.is_empty())
            .collect();
        if !names.is_empty() {
            self.index.set_tags(&path, &names)?;
        }
        self.sync_meta()?;
        self.get(&path)
    }

    /// Writes the example notes that show how linking works. Existing files are never overwritten.
    pub fn add_sample_notes(&mut self) -> Result<usize, String> {
        let mut added = 0;
        for (title, body) in crate::samples::NOTES {
            if self.index.entry(&crate::samples::path(title)).is_some() {
                continue;
            }
            self.create_note_in(crate::samples::FOLDER, title, body, &[crate::samples::TAG.to_string()])?;
            added += 1;
        }
        Ok(added)
    }

    /// Moves the example notes to the trash (recoverable). Other notes, even in the same folder, stay.
    pub fn remove_sample_notes(&mut self) -> Result<usize, String> {
        let mut removed = 0;
        for (title, _) in crate::samples::NOTES {
            let path = crate::samples::path(title);
            if self.index.entry(&path).is_some() {
                self.index.trash(&path)?;
                removed += 1;
            }
        }
        let left = self.index.entries().any(|(p, _)| crate::index::folder_of(p) == crate::samples::FOLDER);
        if !left && self.index.folders().contains(crate::samples::FOLDER) {
            let _ = self.index.delete_folder(crate::samples::FOLDER);
        }
        self.sync_meta()?;
        Ok(removed)
    }

    fn live_kind(&self, id: &str, kind: &str) -> bool {
        match kind {
            "book" => self.replica.books().iter().any(|(b, _)| *b == id),
            _ => self.replica.tags().iter().any(|(t, _)| *t == id),
        }
    }

    /// Save an edit. Writing identical content is a no-op so autosave does not touch the file. A new
    /// title renames the file (and fixes links to it), so the note's id, which is its path, is returned.
    pub fn update(&mut self, id: &str, title: &str, body: &str, pinned: bool) -> Result<String, String> {
        let new = self.index.save(id, title, body, pinned)?;
        if new != id {
            self.relink_planner(index::stem(id), index::stem(&new))?;
        }
        self.sync_meta()?;
        Ok(new)
    }

    /// After a note is renamed, fixes `[[links]]` to it in task and event notes (the vault notes are fixed by the index).
    fn relink_planner(&mut self, old: &str, new: &str) -> Result<(), String> {
        if old.eq_ignore_ascii_case(new) {
            return Ok(());
        }
        let task_fixes: Vec<(String, String)> = self
            .replica
            .tasks()
            .into_iter()
            .filter(|(_, t)| t.notes.contains("[["))
            .map(|(id, t)| (id.to_string(), vault::rewrite_links(&t.notes, old, new)))
            .filter(|(id, fixed)| self.replica.tasks().iter().any(|(i, t)| i == id && &t.notes != fixed))
            .collect();
        let event_fixes: Vec<(String, String)> = self
            .replica
            .events()
            .into_iter()
            .filter(|(_, e)| e.notes.contains("[["))
            .map(|(id, e)| (id.to_string(), vault::rewrite_links(&e.notes, old, new)))
            .filter(|(id, fixed)| self.replica.events().iter().any(|(i, e)| i == id && &e.notes != fixed))
            .collect();
        let changed = !task_fixes.is_empty() || !event_fixes.is_empty();
        for (id, fixed) in task_fixes {
            self.replica.update_task(&id, |t| t.notes = fixed).map_err(|e| e.to_string())?;
        }
        for (id, fixed) in event_fixes {
            self.replica.update_event(&id, |e| e.notes = fixed).map_err(|e| e.to_string())?;
        }
        if changed { self.persist() } else { Ok(()) }
    }

    /// The notes that the `[[links]]` in `text` point to (for a task's or event's notes field).
    pub fn links_in(&self, text: &str) -> Vec<TextLink> {
        let mut seen = std::collections::HashSet::new();
        vault::extract_links(text)
            .into_iter()
            .filter(|l| !l.embed && !l.target.trim().is_empty() && seen.insert(l.target.to_lowercase()))
            .map(|l| {
                let id = self.index.resolve_link(&l.target);
                let title = id.as_deref().map(|p| index::stem(p).to_string()).unwrap_or_else(|| l.target.clone());
                TextLink { target: l.target, id, title }
            })
            .collect()
    }

    /// Ids of the tasks whose notes link to this note.
    pub fn tasks_for_note(&self, note_id: &str) -> Vec<String> {
        self.replica
            .tasks()
            .into_iter()
            .filter(|(_, t)| t.notes.contains("[["))
            .filter(|(_, t)| self.links_in(&t.notes).iter().any(|l| l.id.as_deref() == Some(note_id)))
            .map(|(id, _)| id.to_string())
            .collect()
    }

    /// Permanently delete a note that is in the trash.
    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        self.index.delete(id)
    }

    /// Move a note to the vault's `.trash` folder. It can be restored until it is deleted for good.
    pub fn trash(&mut self, id: &str) -> Result<(), String> {
        self.index.trash(id)
    }

    /// Restores a note from the trash into the vault root and returns its new id.
    pub fn restore(&mut self, id: &str) -> Result<String, String> {
        let new = self.index.restore(id)?;
        self.sync_meta()?;
        Ok(new)
    }

    /// Permanently delete every note in the trash. Returns how many were removed.
    pub fn empty_trash(&mut self) -> Result<usize, String> {
        self.index.empty_trash()
    }

    pub fn set_status(&mut self, id: &str, status: &str) -> Result<(), String> {
        let status = parse_status(status)?;
        let current = self.index.entry(id).ok_or_else(|| format!("note {id} not found"))?;
        if status_from(current.parsed.prop("status")) == status {
            return Ok(());
        }
        self.index.set_status(id, (status != Status::None).then(|| status_name(status)))
    }

    /// Moves a note to a notebook (`None` is the vault root). Returns the new id.
    pub fn set_book(&mut self, id: &str, book: Option<&str>) -> Result<String, String> {
        let folder = match book {
            Some(b) => self.folder_for_book(b).ok_or_else(|| format!("notebook {b} not found"))?,
            None => String::new(),
        };
        self.index.ensure_folder(&folder)?;
        let new = self.index.move_to(id, &folder)?;
        self.sync_meta()?;
        Ok(new)
    }

    /// Moves a note to a folder given by its path such as `Work/Clients` (created if missing; empty is the vault root). Returns the new id.
    pub fn move_to_folder(&mut self, id: &str, folder: &str) -> Result<String, String> {
        let folder = folder.trim().trim_matches('/');
        self.index.ensure_folder(folder)?;
        let new = self.index.move_to(id, folder)?;
        self.sync_meta()?;
        Ok(new)
    }

    pub fn set_note_tags(&mut self, id: &str, tags: Vec<String>) -> Result<(), String> {
        let mut names = Vec::new();
        for t in &tags {
            names.push(self.tag_name(t).ok_or_else(|| format!("tag {t} not found"))?);
        }
        self.index.set_tags(id, &names)?;
        self.sync_meta()
    }

    pub fn create_book(&mut self, name: &str, parent: Option<&str>) -> Result<String, String> {
        let name = clean_name(name)?;
        let parent_folder = match parent {
            Some(p) => self.folder_for_book(p).ok_or_else(|| format!("notebook {p} not found"))?,
            None => String::new(),
        };
        self.index.ensure_folder(&parent_folder)?;
        let folder = self.index.create_folder(&parent_folder, &name)?;
        self.sync_meta()?;
        self.book_id_for_folder(&folder).ok_or_else(|| "could not create the notebook".to_string())
    }

    pub fn rename_book(&mut self, id: &str, name: &str) -> Result<(), String> {
        let name = clean_name(name)?;
        let folder = self.folder_for_book(id).ok_or_else(|| format!("notebook {id} not found"))?;
        let new_name = if self.index.folders().contains(&folder) {
            let new_path = self.index.rename_folder(&folder, &name)?;
            index::stem(&new_path).to_string()
        } else {
            name
        };
        self.replica.update_book(id, |b| b.name = new_name).map_err(|e| e.to_string())?;
        self.persist()?;
        self.sync_meta()
    }

    /// Deleting a notebook never deletes notes: its notes and sub-notebooks move up one level.
    pub fn delete_book(&mut self, id: &str) -> Result<(), String> {
        let folder = self.folder_for_book(id).ok_or_else(|| format!("notebook {id} not found"))?;
        let parent = self.replica.books().into_iter().find(|(b, _)| *b == id).and_then(|(_, b)| b.parent.clone());
        let children: Vec<String> = self
            .replica
            .books()
            .into_iter()
            .filter(|(_, b)| b.parent.as_deref() == Some(id))
            .map(|(c, _)| c.to_string())
            .collect();
        for c in children {
            self.replica.update_book(&c, |b| b.parent = parent.clone()).map_err(|e| e.to_string())?;
        }
        self.persist()?;
        if self.index.folders().contains(&folder) {
            self.index.delete_folder(&folder)?;
        }
        self.replica.delete(id).map_err(|e| e.to_string())?;
        self.persist()?;
        self.sync_meta()
    }

    /// Returns the id of the tag with this name (case-insensitive), creating it if needed.
    pub fn create_tag(&mut self, name: &str) -> Result<String, String> {
        let name = clean_name(name)?;
        if let Some((id, _)) = self.replica.tags().into_iter().find(|(_, t)| t.name.eq_ignore_ascii_case(&name)) {
            return Ok(id.to_string());
        }
        let id = self.replica.create_tag(&name);
        self.persist()?;
        Ok(id)
    }

    /// Notes (ids) whose text uses the tag with this id.
    fn notes_with_tag(&self, tag: &str) -> Vec<String> {
        self.notes_all().into_iter().filter(|n| !n.trashed && n.tags.contains(tag)).map(|n| n.id).collect()
    }

    /// Renames a tag everywhere it is used in the vault.
    pub fn rename_tag(&mut self, id: &str, name: &str) -> Result<(), String> {
        let name = clean_name(name)?;
        let old = self.tag_name(id).ok_or_else(|| format!("tag {id} not found"))?;
        for path in self.notes_with_tag(id) {
            let tags: Vec<String> = self.index.entry(&path).map(|e| e.parsed.tags.clone()).unwrap_or_default();
            let new: Vec<String> = tags.into_iter().map(|t| if t.eq_ignore_ascii_case(&old) { name.clone() } else { t }).collect();
            self.index.set_tags(&path, &new)?;
        }
        self.replica.update_tag(id, |t| t.name = name).map_err(|e| e.to_string())?;
        self.persist()?;
        self.sync_meta()
    }

    pub fn set_tag_color(&mut self, id: &str, color: Option<&str>) -> Result<(), String> {
        if let Some(c) = color {
            let ok = c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
            if !ok {
                return Err("colour must look like #rrggbb".to_string());
            }
        }
        self.replica.update_tag(id, |t| t.color = color.map(str::to_string)).map_err(|e| e.to_string())?;
        self.persist()
    }

    /// Removes the tag from every note that uses it, then deletes it.
    pub fn delete_tag(&mut self, id: &str) -> Result<(), String> {
        let old = self.tag_name(id).ok_or_else(|| format!("tag {id} not found"))?;
        for path in self.notes_with_tag(id) {
            let tags: Vec<String> = self.index.entry(&path).map(|e| e.parsed.tags.clone()).unwrap_or_default();
            let kept: Vec<String> = tags.into_iter().filter(|t| !t.eq_ignore_ascii_case(&old)).collect();
            self.index.set_tags(&path, &kept)?;
        }
        self.replica.delete(id).map_err(|e| e.to_string())?;
        self.persist()?;
        self.sync_meta()
    }

    // ---- links ------------------------------------------------------------------------------------

    /// The note a `[[link]]` points to, if any.
    pub fn resolve_link(&self, target: &str) -> Option<String> {
        self.index.resolve_link(target)
    }

    /// Titles for `[[` autocomplete, most recently edited first.
    pub fn note_names(&self) -> Vec<LinkRef> {
        let mut v: Vec<(u64, LinkRef)> = self
            .index
            .entries()
            .filter(|(_, e)| !e.trashed)
            .map(|(p, e)| (e.modified, LinkRef { id: p.clone(), title: index::stem(p).to_string() }))
            .collect();
        v.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.id.cmp(&b.1.id)));
        v.into_iter().map(|(_, l)| l).collect()
    }

    pub fn graph(&self) -> GraphView {
        let (nodes, edges) = self.index.graph();
        GraphView { nodes: nodes.into_iter().map(|(id, title)| LinkRef { id, title }).collect(), edges }
    }

    /// Adds an image (sent as base64) to the vault's `attachments` folder. Returns the file name to
    /// embed with `![[name]]`. Only common image types, at most 20 MB.
    pub fn add_image(&mut self, name: &str, data: &str) -> Result<String, String> {
        if data.len() > 28 * 1024 * 1024 {
            return Err("image is larger than 20 MB".to_string());
        }
        let bytes = base64_decode(data).ok_or("the image data is not valid base64")?;
        if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
            return Err("image is empty or larger than 20 MB".to_string());
        }
        let path = self.index.add_attachment(name, &bytes)?;
        Ok(path.rsplit('/').next().unwrap_or(&path).to_string())
    }

    /// Reads an attachment (an image, say) that a note embeds, for display. Only files inside the
    /// vault can be read, and only files the scan classified as attachments.
    pub fn attachment(&self, target: &str) -> Result<(String, Vec<u8>), String> {
        let path = self.index.resolve_attachment(target).ok_or_else(|| format!("attachment {target} not found"))?;
        let file = vault::safe_join(self.index.root(), &path).map_err(|e| e.to_string())?;
        if std::fs::metadata(&file).map_err(|e| e.to_string())?.len() > 20 * 1024 * 1024 {
            return Err("attachment is larger than 20 MB".to_string());
        }
        let bytes = crate::vaultcrypt::open_bytes(self.index.cipher().as_deref(), std::fs::read(file).map_err(|e| e.to_string())?)?;
        let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "pdf" => "application/pdf",
            _ => "application/octet-stream",
        };
        Ok((mime.to_string(), bytes))
    }

    // ---- tasks and events ---------------------------------------------------------------------

    pub fn list_tasks(&self) -> Vec<TaskView> {
        let mut out: Vec<TaskView> = self
            .replica
            .tasks()
            .into_iter()
            .map(|(id, t)| TaskView {
                id: id.to_string(),
                title: t.title.clone(),
                notes: t.notes.clone(),
                status: task_status_name(t.status).to_string(),
                priority: t.priority,
                due: t.due.clone(),
                time: t.time.clone(),
                parent: t.parent.clone(),
                book: t.book.clone(),
                tags: t.tags.iter().cloned().collect(),
                readonly: false,
            })
            .collect();
        // Dated tasks first by date and time, undated after; ids break ties so the order is stable.
        out.sort_by(|a, b| {
            (a.due.is_none(), &a.due, &a.time, &a.id).cmp(&(b.due.is_none(), &b.due, &b.time, &b.id))
        });
        out
    }

    fn check_refs(&self, book: &Option<String>, tags: &[String]) -> Result<(), String> {
        if let Some(b) = book {
            if !self.live_kind(b, "book") {
                return Err(format!("folder {b} not found"));
            }
        }
        if let Some(t) = tags.iter().find(|t| !self.live_kind(t, "tag")) {
            return Err(format!("tag {t} not found"));
        }
        Ok(())
    }

    fn task_from(&self, id: Option<&str>, input: TaskInput, require_title: bool) -> Result<Task, String> {
        let title = input.title.trim().chars().take(300).collect::<String>();
        if require_title && title.is_empty() {
            return Err("title cannot be empty".to_string());
        }
        if input.priority > 3 {
            return Err("priority must be 0 to 3".to_string());
        }
        let due = input.due.filter(|d| !d.is_empty());
        let time = input.time.filter(|t| !t.is_empty());
        if let Some(d) = &due {
            check_date(d)?;
        }
        if let Some(t) = &time {
            check_time(t)?;
            if due.is_none() {
                return Err("a time needs a due date".to_string());
            }
        }
        if let Some(p) = &input.parent {
            let parent = self.replica.tasks().into_iter().find(|(pid, _)| pid == p).map(|(_, t)| t);
            let parent = parent.ok_or_else(|| format!("parent task {p} not found"))?;
            if Some(p.as_str()) == id {
                return Err("a task cannot be its own subtask".to_string());
            }
            if parent.parent.is_some() {
                return Err("subtasks cannot have subtasks".to_string());
            }
        }
        self.check_refs(&input.book, &input.tags)?;
        Ok(Task {
            title,
            notes: input.notes,
            status: parse_task_status(&input.status)?,
            priority: input.priority,
            due,
            time,
            parent: input.parent,
            book: input.book,
            tags: input.tags.into_iter().collect(),
        })
    }

    pub fn create_task(&mut self, input: TaskInput) -> Result<String, String> {
        let task = self.task_from(None, input, true)?;
        let id = self.replica.create_task(task);
        self.persist()?;
        Ok(id)
    }

    pub fn update_task(&mut self, id: &str, input: TaskInput) -> Result<(), String> {
        let task = self.task_from(Some(id), input, false)?;
        let has_subtasks = self.replica.tasks().iter().any(|(_, t)| t.parent.as_deref() == Some(id));
        if has_subtasks && task.parent.is_some() {
            return Err("a task with subtasks cannot become a subtask".to_string());
        }
        if self.replica.tasks().iter().all(|(tid, _)| *tid != id) {
            return Err(format!("task {id} not found"));
        }
        if self.replica.get(id).is_some_and(|d| {
            matches!(&d.body, noteforge_core::Body::Task(old) if *old == task)
        }) {
            return Ok(()); // unchanged: do not churn version vectors
        }
        self.replica.update_task(id, |t| *t = task).map_err(|e| e.to_string())?;
        self.persist()
    }

    /// Deletes the task and its subtasks.
    pub fn delete_task(&mut self, id: &str) -> Result<(), String> {
        let subs: Vec<String> = self
            .replica
            .tasks()
            .into_iter()
            .filter(|(_, t)| t.parent.as_deref() == Some(id))
            .map(|(s, _)| s.to_string())
            .collect();
        self.replica.delete(id).map_err(|e| e.to_string())?;
        for s in subs {
            self.replica.delete(&s).map_err(|e| e.to_string())?;
        }
        self.persist()
    }

    pub fn list_events(&self) -> Vec<EventView> {
        let mut out: Vec<EventView> = self
            .replica
            .events()
            .into_iter()
            .map(|(id, e)| EventView {
                id: id.to_string(),
                title: e.title.clone(),
                notes: e.notes.clone(),
                date: e.date.clone(),
                start: e.start.clone(),
                end: e.end.clone(),
                book: e.book.clone(),
                tags: e.tags.iter().cloned().collect(),
                done: e.done,
                readonly: false,
                link: crate::gcal::meet_link(&e.notes),
            })
            .collect();
        out.sort_by(|a, b| (&a.date, &a.start, &a.id).cmp(&(&b.date, &b.start, &b.id)));
        out
    }

    fn event_from(&self, input: EventInput, require_title: bool) -> Result<Event, String> {
        let title = input.title.trim().chars().take(300).collect::<String>();
        if require_title && title.is_empty() {
            return Err("title cannot be empty".to_string());
        }
        check_date(&input.date)?;
        let start = input.start.filter(|t| !t.is_empty());
        let end = input.end.filter(|t| !t.is_empty());
        if let Some(t) = &start {
            check_time(t)?;
        }
        if let Some(t) = &end {
            check_time(t)?;
            match &start {
                None => return Err("an end time needs a start time".to_string()),
                Some(s) if t < s => return Err("an event cannot end before it starts".to_string()),
                _ => {}
            }
        }
        self.check_refs(&input.book, &input.tags)?;
        Ok(Event {
            title,
            notes: input.notes,
            date: input.date,
            start,
            end,
            book: input.book,
            tags: input.tags.into_iter().collect(),
            done: input.done,
        })
    }

    pub fn create_event(&mut self, input: EventInput) -> Result<String, String> {
        let event = self.event_from(input, true)?;
        let id = self.replica.create_event(event);
        self.persist()?;
        Ok(id)
    }

    pub fn update_event(&mut self, id: &str, input: EventInput) -> Result<(), String> {
        let event = self.event_from(input, false)?;
        self.replica.update_event(id, |e| *e = event).map_err(|e| e.to_string())?;
        self.persist()
    }

    pub fn delete_event(&mut self, id: &str) -> Result<(), String> {
        self.replica.delete(id).map_err(|e| e.to_string())?;
        self.persist()
    }

    // ---- device sync -----------------------------------------------------------------------------

    pub fn device_id(&self) -> String {
        self.replica.device().to_string()
    }

    pub fn vault_root(&self) -> PathBuf {
        self.index.root().to_path_buf()
    }

    pub fn sync_seq(&self) -> u64 {
        self.replica.seq()
    }

    pub fn sync_checkpoint(&self, peer: &str) -> u64 {
        self.replica.checkpoints().get(peer).copied().unwrap_or(0)
    }

    pub fn sync_changes_since(&self, since: u64) -> (Vec<Envelope>, u64) {
        (self.replica.changed_since(since).into_iter().map(|(_, e)| e).collect(), self.replica.seq())
    }

    /// Merges what a paired device changed (tasks, events, folders, tags). Returns whether anything here changed.
    pub fn sync_apply(&mut self, peer: &str, envelopes: Vec<Envelope>, last_seq: u64) -> Result<bool, String> {
        struct Fetched<'a>(&'a str, Vec<Envelope>, u64);
        impl Peer for Fetched<'_> {
            fn peer_id(&self) -> &str { self.0 }
            fn changes_since(&self, _since: u64) -> ChangeBatch { ChangeBatch { envelopes: self.1.clone(), last_seq: self.2 } }
        }
        let report = self.replica.pull_from(&Fetched(peer, envelopes, last_seq)).map_err(|e| e.to_string())?;
        let merged = self.dedupe_meta()?;
        self.persist()?;
        Ok(report.applied > 0 || merged)
    }

    /// Two devices that each saw a folder or tag for the first time created their own copy of it. Keep one
    /// (the smallest id, so every device picks the same) and point tasks and events at it.
    fn dedupe_meta(&mut self) -> Result<bool, String> {
        let mut changed = false;
        // tags: one per name, ignoring case
        let mut tag_keep: HashMap<String, String> = HashMap::new();
        let mut tag_map: HashMap<String, String> = HashMap::new();
        let mut tags: Vec<(String, String)> = self.replica.tags().iter().map(|(i, t)| (i.to_string(), t.name.to_lowercase())).collect();
        tags.sort();
        for (id, name) in tags {
            match tag_keep.get(&name) {
                Some(keep) => { tag_map.insert(id, keep.clone()); }
                None => { tag_keep.insert(name, id); }
            }
        }
        // folders: one per (canonical parent, name); parents are resolved first
        let books: Vec<(String, Option<String>, String)> = self.replica.books().iter().map(|(i, b)| (i.to_string(), b.parent.clone(), b.name.to_lowercase())).collect();
        let mut book_map: HashMap<String, String> = HashMap::new();
        for _ in 0..8 {
            let mut keep: HashMap<(Option<String>, String), String> = HashMap::new();
            let mut next: HashMap<String, String> = HashMap::new();
            let mut sorted = books.clone();
            sorted.sort_by(|a, b| a.0.cmp(&b.0));
            for (id, parent, name) in &sorted {
                let parent = parent.as_ref().map(|p| book_map.get(p).unwrap_or(p).clone());
                match keep.get(&(parent.clone(), name.clone())) {
                    Some(k) => { next.insert(id.clone(), k.clone()); }
                    None => { keep.insert((parent, name.clone()), id.clone()); }
                }
            }
            if next == book_map { break; }
            book_map = next;
        }
        if tag_map.is_empty() && book_map.is_empty() {
            return Ok(false);
        }
        let task_ids: Vec<String> = self.replica.tasks().iter().map(|(i, _)| i.to_string()).collect();
        for id in task_ids {
            let _ = self.replica.update_task(&id, |t| {
                if let Some(k) = t.book.as_ref().and_then(|b| book_map.get(b)) { t.book = Some(k.clone()); }
                t.tags = t.tags.iter().map(|x| tag_map.get(x).unwrap_or(x).clone()).collect();
            });
        }
        let event_ids: Vec<String> = self.replica.events().iter().map(|(i, _)| i.to_string()).collect();
        for id in event_ids {
            let _ = self.replica.update_event(&id, |e| {
                if let Some(k) = e.book.as_ref().and_then(|b| book_map.get(b)) { e.book = Some(k.clone()); }
                e.tags = e.tags.iter().map(|x| tag_map.get(x).unwrap_or(x).clone()).collect();
            });
        }
        for (id, keep) in &book_map {
            for child in books.iter().filter(|b| b.1.as_deref() == Some(id.as_str())).map(|b| b.0.clone()) {
                let keep = keep.clone();
                let _ = self.replica.update_book(&child, |b| b.parent = Some(keep));
            }
            self.replica.delete(id).map_err(|e| e.to_string())?;
            changed = true;
        }
        for id in tag_map.keys() {
            self.replica.delete(id).map_err(|e| e.to_string())?;
            changed = true;
        }
        Ok(changed)
    }

    fn persist(&mut self) -> Result<(), String> {
        self.store.save(&self.replica).map_err(|e| e.to_string())
    }
}

/// A search query split into free text and operators:
/// `notebook:Work` (or `book:`), `tag:todo`, `status:doing`, `is:pinned`. Values with spaces are quoted:
/// `notebook:"Side projects"`. Anything else, including unknown operators, stays free text.
#[derive(Debug, Default, PartialEq, Eq)]
struct Query {
    text: String,
    book: Option<String>,
    tag: Option<String>,
    status: Option<String>,
    pinned: bool,
}

fn parse_query(input: &str) -> Query {
    let mut q = Query::default();
    let mut words: Vec<String> = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_whitespace() {
            i += 1;
            continue;
        }
        let mut token = String::new();
        let mut quoted = false;
        while i < chars.len() && (quoted || !chars[i].is_whitespace()) {
            if chars[i] == '"' {
                quoted = !quoted;
            } else {
                token.push(chars[i]);
            }
            i += 1;
        }
        let lower = token.to_lowercase();
        match lower.split_once(':') {
            Some(("notebook" | "book", _)) if !token.ends_with(':') => q.book = Some(token[token.find(':').unwrap() + 1..].to_string()),
            Some(("tag", _)) if !token.ends_with(':') => q.tag = Some(token[token.find(':').unwrap() + 1..].to_string()),
            Some(("status", v)) if !v.is_empty() => q.status = Some(v.to_string()),
            Some(("is", "pinned")) => q.pinned = true,
            _ => words.push(token),
        }
    }
    q.text = words.join(" ");
    q
}

fn task_status_name(s: TaskStatus) -> &'static str {
    match s {
        TaskStatus::Todo => "todo",
        TaskStatus::Doing => "doing",
        TaskStatus::Waiting => "waiting",
        TaskStatus::Done => "done",
    }
}

fn parse_task_status(s: &str) -> Result<TaskStatus, String> {
    Ok(match s {
        "todo" => TaskStatus::Todo,
        "doing" => TaskStatus::Doing,
        "waiting" => TaskStatus::Waiting,
        "done" => TaskStatus::Done,
        other => return Err(format!("unknown task status {other}")),
    })
}

/// `YYYY-MM-DD`, a real calendar date.
fn check_date(d: &str) -> Result<(), String> {
    let bad = || format!("date must look like 2026-10-29, got {d:?}");
    let b = d.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|&i| b[i].is_ascii_digit()) {
        return Err(bad());
    }
    let (y, m, day): (u32, u32, u32) = (d[..4].parse().map_err(|_| bad())?, d[5..7].parse().map_err(|_| bad())?, d[8..].parse().map_err(|_| bad())?);
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if leap { 29 } else { 28 },
        _ => return Err(bad()),
    };
    if y == 0 || day == 0 || day > max {
        return Err(bad());
    }
    Ok(())
}

/// `HH:MM`, 24-hour.
fn check_time(t: &str) -> Result<(), String> {
    let bad = || format!("time must look like 09:30, got {t:?}");
    let b = t.as_bytes();
    if b.len() != 5 || b[2] != b':' || ![0, 1, 3, 4].iter().all(|&i| b[i].is_ascii_digit()) {
        return Err(bad());
    }
    let (h, m): (u32, u32) = (t[..2].parse().map_err(|_| bad())?, t[3..].parse().map_err(|_| bad())?);
    if h > 23 || m > 59 {
        return Err(bad());
    }
    Ok(())
}

fn status_name(s: Status) -> &'static str {
    match s {
        Status::None => "none",
        Status::Backlog => "backlog",
        Status::Todo => "todo",
        Status::Doing => "doing",
        Status::Done => "done",
    }
}

fn parse_status(s: &str) -> Result<Status, String> {
    Ok(match s {
        "none" => Status::None,
        "backlog" => Status::Backlog,
        "todo" => Status::Todo,
        "doing" => Status::Doing,
        "done" => Status::Done,
        other => return Err(format!("unknown status {other}")),
    })
}

fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("name cannot be empty".to_string());
    }
    Ok(name.chars().take(80).collect())
}

/// First non-empty line of the body, trimmed and capped, for the list view.
fn preview(body: &str) -> String {
    let line = body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    line.chars().take(120).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Opens the service with the vault in a folder next to the database, never in the user's home.
    fn open_test(db: impl AsRef<std::path::Path>) -> Notes {
        let db = db.as_ref();
        Notes::open_with_vault(db, &db.with_file_name("vault")).unwrap()
    }

    fn temp_db(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("noteforge-app-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("notes.db")
    }

    #[test]
    fn create_edit_list_delete() {
        let mut n = open_test(temp_db("crud"));
        let a = n.create(None, None, None).unwrap().id;
        let a = n.update(&a, "Shopping", "milk\neggs", false).unwrap();
        let b = n.create(None, None, None).unwrap().id;
        n.update(&b, "Ideas", "\n\n  build a notes app", true).unwrap();

        let list = n.list(&Filter::default(), None);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].title, "Ideas", "pinned note sorts first");
        assert_eq!(list[0].preview, "build a notes app");
        assert_eq!(list[1].preview, "milk");

        assert_eq!(n.list(&Filter::default(), Some("EGGS")).len(), 1, "search is case-insensitive");
        assert_eq!(n.list(&Filter::default(), Some("   ")).len(), 2, "blank query lists everything");

        assert!(n.delete(&a).is_err(), "a live note must be trashed before it can be deleted for good");
        n.trash(&a).unwrap();
        n.delete(".trash/Shopping.md").unwrap();
        assert_eq!(n.list(&Filter::default(), None).len(), 1);
        assert!(n.get(&a).is_err());
        assert!(n.delete(".trash/Shopping.md").is_err(), "deleting twice reports an error");
    }

    #[test]
    fn saving_unchanged_content_does_not_write() {
        let mut n = open_test(temp_db("noop"));
        let id = n.create(None, None, None).unwrap().id;
        let id = n.update(&id, "t", "b", false).unwrap();
        let file = n.index.root().join(&id);
        let before = std::fs::metadata(&file).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        assert_eq!(n.update(&id, "t", "b", false).unwrap(), id);
        assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), before, "identical save leaves the file alone");
    }

    #[test]
    fn everything_survives_a_restart() {
        let path = temp_db("restart");
        let id = {
            let mut n = open_test(&path);
            let id = n.create(None, None, None).unwrap().id;
            n.update(&id, "Keep me", "- [ ] one", true).unwrap()
        };
        assert_eq!(id, "Keep me.md");
        let n = open_test(&path);
        let note = n.get(&id).unwrap();
        assert_eq!((note.title.as_str(), note.body.as_str(), note.pinned), ("Keep me", "- [ ] one", true));
    }

    #[test]
    fn preview_is_capped_by_characters_not_bytes() {
        let long = "é".repeat(300);
        assert_eq!(preview(&long).chars().count(), 120);
    }

    fn filter(kind: &str, id: Option<&str>) -> Filter {
        Filter { kind: kind.to_string(), id: id.map(str::to_string) }
    }

    #[test]
    fn notebooks_filter_include_sub_notebooks_and_counts() {
        let mut n = open_test(temp_db("books"));
        let work = n.create_book("Work", None).unwrap();
        let sub = n.create_book("Meetings", Some(&work)).unwrap();
        let a = n.create(Some(&work), None, None).unwrap().id;
        let b = n.create(Some(&sub), None, None).unwrap().id;
        let c = n.create(None, None, None).unwrap().id;
        let (a, _b, _c) = (
            n.update(&a, "A", "x", false).unwrap(),
            n.update(&b, "B", "x", false).unwrap(),
            n.update(&c, "C", "x", false).unwrap(),
        );
        assert_eq!(n.list(&filter("book", Some(&work)), None).len(), 2);
        assert_eq!(n.list(&filter("book", Some(&sub)), None).len(), 1);
        assert_eq!(n.list(&filter("unfiled", None), None).len(), 1);
        let side = n.sidebar();
        assert_eq!((side.total, side.unfiled), (3, 1));
        assert_eq!(side.books.iter().find(|x| x.id == work).unwrap().count, 2);

        // Deleting a notebook keeps its notes and moves them up a level.
        n.delete_book(&work).unwrap();
        assert_eq!(n.list(&Filter::default(), None).len(), 3);
        assert!(n.get(&a).is_err(), "the file moved up out of Work");
        assert_eq!(n.get("A.md").unwrap().book, None);
        assert_eq!(n.get("Meetings/B.md").unwrap().book.is_some(), true);
        assert_eq!(n.sidebar().books[0].parent, None, "sub-notebook moved to the top level");
    }

    #[test]
    fn tags_are_deduplicated_filterable_and_removed_from_notes_on_delete() {
        let mut n = open_test(temp_db("tags"));
        let t = n.create_tag("Todo").unwrap();
        assert_eq!(n.create_tag("  todo ").unwrap(), t, "same name reuses the tag");
        let id = n.create(None, Some(&t), None).unwrap().id;
        assert_eq!(n.get(&id).unwrap().tags, vec![t.clone()]);
        assert_eq!(n.list(&filter("tag", Some(&t)), None).len(), 1);
        assert_eq!(n.sidebar().tags[0].count, 1);

        n.set_tag_color(&t, Some("#00ff00")).unwrap();
        assert!(n.set_tag_color(&t, Some("green")).is_err());
        n.rename_tag(&t, "Done").unwrap();
        assert_eq!(n.sidebar().tags[0].name, "Done");

        n.delete_tag(&t).unwrap();
        assert!(n.get(&id).unwrap().tags.is_empty());
        assert!(n.sidebar().tags.is_empty());
    }

    #[test]
    fn invalid_references_are_rejected() {
        let mut n = open_test(temp_db("bad"));
        let id = n.create(Some("book:nope"), Some("tag:nope"), None).unwrap().id;
        let note = n.get(&id).unwrap();
        assert!((note.book.clone(), note.tags.clone()) == (None, vec![]));
        assert!(n.set_book(&id, Some("book:nope")).is_err());
        assert!(n.set_note_tags(&id, vec!["tag:nope".into()]).is_err());
        assert!(n.create_book("  ", None).is_err());
        assert!(n.create_book("x", Some("book:nope")).is_err());
    }

    #[test]
    fn status_moves_notes_between_board_columns() {
        let mut n = open_test(temp_db("status"));
        let plain = n.create(None, None, None).unwrap();
        assert_eq!(plain.status, "none", "new notes start off the board");
        let card = n.create(None, None, Some("todo")).unwrap().id;
        assert_eq!(n.get(&card).unwrap().status, "todo");

        n.set_status(&card, "doing").unwrap();
        let listed = n.list(&Filter::default(), None);
        assert_eq!(listed.iter().find(|x| x.id == card).unwrap().status, "doing");

        let file = n.index.root().join(&card);
        let before = std::fs::metadata(&file).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        n.set_status(&card, "doing").unwrap();
        assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), before, "same status is not rewritten");

        assert!(n.set_status(&card, "someday").is_err());
        assert!(n.set_status("note:nope", "done").is_err());
        assert!(n.create(None, None, Some("bogus")).is_err());
    }

    #[test]
    fn status_survives_a_restart() {
        let path = temp_db("status-restart");
        let id = {
            let mut n = open_test(&path);
            n.create(None, None, Some("done")).unwrap().id
        };
        assert_eq!(open_test(&path).get(&id).unwrap().status, "done");
    }

    #[test]
    fn trash_hides_restores_and_empties() {
        let mut n = open_test(temp_db("trash"));
        let book = n.create_book("Work", None).unwrap();
        let a = n.create(Some(&book), None, None).unwrap().id;
        let b = n.create(None, None, Some("todo")).unwrap().id;
        let a = n.update(&a, "Keep", "x", false).unwrap();
        let b = n.update(&b, "Bin", "x", false).unwrap();

        n.trash(&b).unwrap();
        assert_eq!(n.list(&Filter::default(), None).len(), 1, "trashed notes leave every normal view");
        assert_eq!(n.list(&filter("trash", None), None).len(), 1);
        let side = n.sidebar();
        assert_eq!((side.total, side.trash), (1, 1));
        assert!(n.get(&b).is_err(), "a trashed note is addressed by its .trash path");
        assert!(n.get(".trash/Bin.md").unwrap().trashed);

        let b = n.restore(".trash/Bin.md").unwrap();
        assert_eq!(b, "Bin.md", "restored notes land in the vault root");
        assert_eq!((n.sidebar().total, n.sidebar().trash), (2, 0));
        assert_eq!(n.get(&b).unwrap().status, "todo", "restoring keeps the board status");

        n.trash(&a).unwrap();
        n.trash(&b).unwrap();
        assert_eq!(n.empty_trash().unwrap(), 2);
        assert!(n.get(&a).is_err() && n.get(&b).is_err());
        assert_eq!(n.sidebar().trash, 0);
        assert!(!n.index.root().join(".trash/Bin.md").exists(), "emptied for good");
    }

    #[test]
    fn trash_survives_a_restart() {
        let path = temp_db("trash-restart");
        let id = {
            let mut n = open_test(&path);
            let id = n.create(None, None, None).unwrap().id;
            n.trash(&id).unwrap();
            id
        };
        assert_eq!(id, "Untitled.md");
        assert!(open_test(&path).get(".trash/Untitled.md").unwrap().trashed);
    }

    #[test]
    fn query_operators_are_parsed() {
        let q = parse_query(r#"meeting notebook:"Side projects" TAG:Todo status:doing is:pinned  notes"#);
        assert_eq!(q.text, "meeting notes");
        assert_eq!(q.book.as_deref(), Some("Side projects"));
        assert_eq!(q.tag.as_deref(), Some("Todo"));
        assert_eq!(q.status.as_deref(), Some("doing"));
        assert!(q.pinned);
        // Unknown operators and empty values stay ordinary text.
        assert_eq!(parse_query("http://x tag: foo:bar").text, "http://x tag: foo:bar");
        assert_eq!(parse_query("").text, "");
    }

    #[test]
    fn search_operators_narrow_results() {
        let mut n = open_test(temp_db("ops"));
        let work = n.create_book("Work", None).unwrap();
        let sub = n.create_book("Meetings", Some(&work)).unwrap();
        let t = n.create_tag("urgent").unwrap();
        let a = n.create(Some(&sub), Some(&t), Some("doing")).unwrap().id;
        let b = n.create(None, None, Some("done")).unwrap().id;
        let a = n.update(&a, "Plan", "launch plan", true).unwrap();
        let b = n.update(&b, "Retro", "launch retro", false).unwrap();
        let all = Filter::default();
        let ids = |q: &str| n.list(&all, Some(q)).into_iter().map(|x| x.id).collect::<Vec<_>>();

        assert_eq!(ids("launch").len(), 2);
        assert_eq!(ids("launch notebook:work"), vec![a.clone()], "notebook: includes sub-notebooks");
        assert_eq!(ids("tag:URGENT"), vec![a.clone()]);
        assert_eq!(ids("status:done"), vec![b.clone()]);
        assert_eq!(ids("is:pinned launch"), vec![a.clone()]);
        assert!(ids("notebook:nowhere").is_empty());
        assert!(ids("status:bogus").is_empty());
        assert_eq!(ids("notebook:work tag:urgent status:doing launch"), vec![a]);
    }

    fn task(title: &str) -> TaskInput {
        TaskInput { title: title.into(), notes: String::new(), status: "todo".into(), priority: 0, due: None, time: None, parent: None, book: None, tags: vec![] }
    }

    #[test]
    fn task_crud_sorting_and_persistence() {
        let path = temp_db("tasks");
        let (a, b, c);
        {
            let mut n = open_test(&path);
            a = n.create_task(TaskInput { due: Some("2026-10-30".into()), ..task("later") }).unwrap();
            b = n.create_task(TaskInput { due: Some("2026-10-29".into()), time: Some("07:30".into()), priority: 3, ..task("early") }).unwrap();
            c = n.create_task(task("inbox")).unwrap();
            let list = n.list_tasks();
            assert_eq!(list.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["early", "later", "inbox"], "dated first, undated last");
            n.update_task(&b, TaskInput { status: "done".into(), due: Some("2026-10-29".into()), time: Some("07:30".into()), priority: 3, ..task("early") }).unwrap();
            let seq = n.replica.seq();
            n.update_task(&b, TaskInput { status: "done".into(), due: Some("2026-10-29".into()), time: Some("07:30".into()), priority: 3, ..task("early") }).unwrap();
            assert_eq!(n.replica.seq(), seq, "an identical save writes nothing");
            n.delete_task(&c).unwrap();
        }
        let n = open_test(&path);
        let list = n.list_tasks();
        assert_eq!(list.len(), 2);
        assert_eq!(list.iter().find(|t| t.id == b).unwrap().status, "done");
        assert!(list.iter().any(|t| t.id == a));
    }

    #[test]
    fn task_validation() {
        let mut n = open_test(temp_db("task-bad"));
        assert!(n.create_task(task("  ")).is_err());
        assert!(n.create_task(TaskInput { due: Some("2026-02-30".into()), ..task("x") }).is_err(), "no 30 February");
        assert!(n.create_task(TaskInput { due: Some("2024-02-29".into()), ..task("x") }).is_ok(), "leap day is fine");
        assert!(n.create_task(TaskInput { due: Some("29-10-2026".into()), ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { due: Some("2026-10-29".into()), time: Some("24:00".into()), ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { time: Some("09:00".into()), ..task("x") }).is_err(), "time needs a date");
        assert!(n.create_task(TaskInput { priority: 4, ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { status: "later".into(), ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { book: Some("book:nope".into()), ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { tags: vec!["tag:nope".into()], ..task("x") }).is_err());
        assert!(n.create_task(TaskInput { parent: Some("task:nope".into()), ..task("x") }).is_err());
        assert!(n.update_task("task:nope", task("x")).is_err());
    }

    #[test]
    fn subtasks_are_one_level_and_die_with_their_parent() {
        let mut n = open_test(temp_db("subtasks"));
        let p = n.create_task(task("parent")).unwrap();
        let s = n.create_task(TaskInput { parent: Some(p.clone()), ..task("child") }).unwrap();
        assert!(n.create_task(TaskInput { parent: Some(s.clone()), ..task("grandchild") }).is_err());
        assert!(n.update_task(&p, TaskInput { parent: Some(p.clone()), ..task("parent") }).is_err());
        assert!(n.update_task(&p, TaskInput { parent: Some(s.clone()), ..task("parent") }).is_err());
        n.delete_task(&p).unwrap();
        assert!(n.list_tasks().is_empty(), "deleting a task deletes its subtasks");
    }

    #[test]
    fn events_validate_and_sort() {
        let mut n = open_test(temp_db("events"));
        let ev = |title: &str, date: &str, start: Option<&str>, end: Option<&str>| EventInput {
            title: title.into(), notes: String::new(), date: date.into(), start: start.map(Into::into), end: end.map(Into::into), book: None, tags: vec![], done: false,
        };
        let late = n.create_event(ev("Dinner", "2026-10-29", Some("19:00"), None)).unwrap();
        let early = n.create_event(ev("Review", "2026-10-29", Some("10:00"), Some("11:00"))).unwrap();
        n.create_event(ev("Holiday", "2026-10-28", None, None)).unwrap();
        let titles: Vec<String> = n.list_events().into_iter().map(|e| e.title).collect();
        assert_eq!(titles, ["Holiday", "Review", "Dinner"]);
        assert!(n.create_event(ev("x", "2026-10-29", Some("10:00"), Some("09:00"))).is_err());
        assert!(n.create_event(ev("x", "2026-10-29", None, Some("09:00"))).is_err());
        assert!(n.create_event(ev("", "2026-10-29", None, None)).is_err());
        n.update_event(&late, ev("Dinner with Pete", "2026-10-30", Some("19:30"), None)).unwrap();
        assert_eq!(n.list_events().last().unwrap().date, "2026-10-30");
        // Ticking an event off is kept, and an update that does not mention it clears it only if the caller says so.
        let mut tick = ev("Review done", "2026-10-31", Some("09:00"), None);
        tick.done = true;
        let id = n.create_event(tick).unwrap();
        assert!(n.list_events().iter().find(|e| e.id == id).unwrap().done);
        assert!(!n.list_events().iter().find(|e| e.id == late).unwrap().done);
        n.update_event(&id, ev("Review done", "2026-10-31", Some("09:00"), None)).unwrap();
        assert!(!n.list_events().iter().find(|e| e.id == id).unwrap().done);
        n.delete_event(&id).unwrap();
        n.delete_event(&early).unwrap();
        assert_eq!(n.list_events().len(), 2);
    }

    #[test]
    fn legacy_database_notes_are_exported_and_kept() {
        let db = temp_db("migrate");
        let mut n = open_test(&db);
        let book = n.replica.create_book("Work", None);
        let tag = n.replica.create_tag("Ideas");
        let a = n.replica.create_note("Plan", "- ship it\n");
        n.replica.update_note(&a, |x| { x.book = Some(book.clone()); x.tags.insert(tag.clone()); x.pinned = true; x.status = Status::Doing; }).unwrap();
        let b = n.replica.create_note("", "no title");
        let c = n.replica.create_note("Old", "gone");
        n.replica.update_note(&c, |x| x.trashed = true).unwrap();
        let _ = b;
        assert_eq!(n.migrate_legacy().unwrap(), 3);

        let plan = n.get("Work/Plan.md").unwrap();
        assert_eq!((plan.title.as_str(), plan.body.as_str(), plan.pinned, plan.status.as_str()), ("Plan", "- ship it\n", true, "doing"));
        assert_eq!(plan.tags.len(), 1);
        assert_eq!(plan.book.as_deref(), Some(book.as_str()), "folder maps back onto the existing notebook");
        assert!(n.get("Untitled.md").is_ok());
        assert!(n.get(".trash/Old.md").unwrap().trashed);
        assert_eq!(n.replica.notes().len(), 3, "the database copies are left alone");
        assert_eq!(n.sidebar().books.len(), 1, "no duplicate notebook was created");
        assert_eq!(n.sidebar().tags.len(), 1, "no duplicate tag was created");
        let text = std::fs::read_to_string(n.index.root().join("Work/Plan.md")).unwrap();
        assert_eq!(text, "---\ntags:\n  - Ideas\npinned: true\nstatus: doing\n---\n- ship it\n");
    }

    #[test]
    fn a_new_empty_vault_gets_the_tutorial_and_an_existing_one_does_not() {
        let mut n = open_test(temp_db("tutorial"));
        let other = n.index.root().with_file_name("vault2");
        let _ = std::fs::remove_dir_all(&other);
        let info = n.set_vault(other.to_str().unwrap()).unwrap();
        assert_eq!(info.notes, 8);
        assert!(n.get("Start here/Start here.md").unwrap().pinned);
        assert!(n.sidebar().books.iter().any(|b| b.name == "Start here"));
        assert!(n.sidebar().tags.iter().any(|t| t.name == "tutorial"));
        // Backlinks work on the tutorial itself.
        assert!(!n.get("Start here/2 Links and backlinks.md").unwrap().backlinks.is_empty());
        assert_eq!(n.resolve_link("start here").as_deref(), Some("Start here/Start here.md"));
        assert!(n.set_vault("relative/path").is_err());
        assert!(n.set_vault("  ").is_err());

        let third = other.with_file_name("vault3");
        let _ = std::fs::remove_dir_all(&third);
        std::fs::create_dir_all(&third).unwrap();
        std::fs::write(third.join("Mine.md"), "mine").unwrap();
        assert_eq!(n.set_vault(third.to_str().unwrap()).unwrap().notes, 1);
        let _ = std::fs::remove_dir_all(&other);
        let _ = std::fs::remove_dir_all(&third);
    }

    #[test]
    fn renames_keep_links_and_folders_and_tags_in_step() {
        let mut n = open_test(temp_db("renames"));
        let work = n.create_book("Work", None).unwrap();
        let a = n.create(Some(&work), None, None).unwrap().id;
        let a = n.update(&a, "Alpha", "hello #urgent", false).unwrap();
        let b = n.create(None, None, None).unwrap().id;
        let b = n.update(&b, "Beta", "see [[Alpha]]", false).unwrap();
        assert_eq!(n.get(&a).unwrap().backlinks, vec![LinkRef { id: b.clone(), title: "Beta".into() }]);

        let a2 = n.update(&a, "Omega", "hello #urgent", false).unwrap();
        assert_eq!(a2, "Work/Omega.md");
        assert_eq!(n.get(&b).unwrap().body, "see [[Omega]]", "links follow the rename");

        // Renaming a notebook renames its folder; the notebook keeps its id.
        n.rename_book(&work, "Job").unwrap();
        assert_eq!(n.get("Job/Omega.md").unwrap().book.as_deref(), Some(work.as_str()));
        assert_eq!(n.sidebar().books.len(), 1);

        // Renaming a tag rewrites inline tags too.
        let urgent = n.sidebar().tags[0].id.clone();
        n.rename_tag(&urgent, "later").unwrap();
        assert_eq!(n.get("Job/Omega.md").unwrap().body, "hello", "the inline #urgent was dropped…");
        assert_eq!(n.sidebar().tags.len(), 1);
        assert_eq!(n.sidebar().tags[0].name, "later");
        assert_eq!(n.sidebar().tags[0].count, 1, "…and the note now carries the renamed tag");

        // Moving a note between notebooks moves the file.
        let moved = n.set_book(&b, Some(&work)).unwrap();
        assert_eq!(moved, "Job/Beta.md");
        assert_eq!(n.set_book(&moved, None).unwrap(), "Beta.md");
    }

    #[test]
    fn edits_made_outside_the_app_are_picked_up() {
        let mut n = open_test(temp_db("outside"));
        let root = n.index.root().to_path_buf();
        assert!(!n.refresh().unwrap());
        std::fs::create_dir_all(root.join("Ext")).unwrap();
        std::fs::write(root.join("Ext/Doc.md"), "---\ntags: [fresh]\n---\nlinks to [[Doc]] #inline").unwrap();
        assert!(n.refresh().unwrap());
        let doc = n.get("Ext/Doc.md").unwrap();
        assert_eq!(doc.tags.len(), 2);
        assert!(n.sidebar().books.iter().any(|b| b.name == "Ext"));
        assert!(!n.refresh().unwrap(), "nothing changed the second time");
        std::fs::remove_file(root.join("Ext/Doc.md")).unwrap();
        assert!(n.refresh().unwrap());
        assert!(n.get("Ext/Doc.md").is_err());
    }

    #[test]
    fn attachments_are_served_only_from_inside_the_vault() {
        let n = open_test(temp_db("attach"));
        let root = n.index.root().to_path_buf();
        std::fs::write(root.join("dot.png"), [137u8, 80, 78, 71]).unwrap();
        let mut n = n;
        n.refresh().unwrap();
        let (mime, bytes) = n.attachment("dot.png").unwrap();
        assert_eq!((mime.as_str(), bytes.len()), ("image/png", 4));
        assert!(n.attachment("../notes.db").is_err());
        assert!(n.attachment("/etc/passwd").is_err());
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foob"), "Zm9vYg==");
        for sample in [&b""[..], b"f", b"fo", b"foo", b"foob", &[0u8, 255, 128, 7, 9][..]] {
            assert_eq!(base64_decode(&base64(sample)).unwrap(), sample);
        }
        assert_eq!(base64_decode("Zm9v\nYg").unwrap(), b"foob");
        assert!(base64_decode("not base64!").is_none());

        let mut n = n;
        let name = n.add_image("Shot.PNG", &base64(&[137, 80, 78, 71])).unwrap();
        assert_eq!(name, "Shot.png");
        assert_eq!(n.add_image("Shot.png", &base64(&[1])).unwrap(), "Shot 1.png");
        assert_eq!(n.attachment("Shot.png").unwrap().1, vec![137, 80, 78, 71]);
        assert!(n.add_image("x.exe", &base64(&[1])).is_err());
        assert!(n.add_image("x.png", "@@@").is_err());
        assert!(n.add_image("x.png", "").is_err());
    }

    #[test]
    fn sample_notes_link_up_and_can_be_removed() {
        let db = temp_db("samples");
        let mut n = open_test(&db);
        assert_eq!(n.add_sample_notes().unwrap(), crate::samples::NOTES.len());
        assert_eq!(n.add_sample_notes().unwrap(), 0, "a second call adds nothing");
        // every link and embed in every example note finds its note
        for (title, body) in crate::samples::NOTES {
            for l in crate::vault::extract_links(body) {
                assert!(n.index.resolve_link(&l.target).is_some(), "{title}: [[{}]] does not resolve", l.target);
            }
        }
        let sam = n.get(&crate::samples::path("Sam Rivera")).unwrap();
        assert!(sam.backlinks.len() >= 4, "Sam is mentioned by several notes, got {}", sam.backlinks.len());
        assert!(sam.tags.iter().any(|t| t.eq_ignore_ascii_case("sample")) || !sam.tags.is_empty());
        // a note the user adds to the folder survives removal
        n.create_note_in("Examples", "Mine", "keep me", &[]).unwrap();
        assert_eq!(n.remove_sample_notes().unwrap(), crate::samples::NOTES.len());
        assert!(n.get(&crate::samples::path("Sam Rivera")).is_err());
        assert!(n.get("Mine.md").is_ok() || n.get("Examples/Mine.md").is_ok());
    }

    #[test]
    fn tasks_link_to_notes_and_follow_renames() {
        let db = temp_db("tasklinks");
        let mut n = open_test(&db);
        let note = n.create_note_in("", "Plan", "body", &[]).unwrap();
        let task = n.create_task(TaskInput { title: "t".into(), notes: "see [[Plan]] and [[Nowhere]] and [[Plan|again]]\n`[[Plan]]` is code".into(), status: "todo".into(), priority: 0, due: None, time: None, parent: None, book: None, tags: vec![] }).unwrap();
        let links = n.links_in(&n.list_tasks()[0].notes);
        assert_eq!(links.len(), 2, "each note once, code ignored");
        assert_eq!(links[0].id.as_deref(), Some(note.id.as_str()));
        assert_eq!(links[1].id, None);
        assert_eq!(n.tasks_for_note(&note.id), vec![task.clone()]);
        // renaming the note keeps the task's links working
        let new_id = n.update(&note.id, "Roadmap", "body", false).unwrap();
        let notes = n.list_tasks()[0].notes.clone();
        assert!(notes.contains("[[Roadmap]]") && notes.contains("[[Roadmap|again]]") && notes.contains("[[Nowhere]]") && notes.contains("`[[Plan]]`"), "{notes}");
        assert_eq!(n.tasks_for_note(&new_id), vec![task]);
    }

    #[test]
    fn create_note_in_sets_folder_title_body_and_tags() {
        let mut n = open_test(temp_db("create-in"));
        let note = n.create_note_in("Projects/Alpha", "Kick-off: plan?", "Agenda\n- one", &["#Work".into(), "big idea".into(), "  ".into()]).unwrap();
        assert_eq!(note.id, "Projects/Alpha/Kick-off- plan-.md");
        assert_eq!(note.body, "Agenda\n- one");
        assert_eq!(note.tags.len(), 2);
        assert!(n.sidebar().books.iter().any(|b| b.name == "Alpha"));
        assert!(n.sidebar().tags.iter().any(|t| t.name == "big-idea"));
        let second = n.create_note_in("", "Kick-off: plan?", "", &[]).unwrap();
        assert_eq!(second.id, "Kick-off- plan-.md");
        assert_eq!(n.create_note_in("../escape", "x", "", &[]).unwrap().id, "Untitled/escape/x.md", ".. is neutralised, not followed");
        assert!(!n.index.root().parent().unwrap().join("escape").exists(), "never leaves the vault");
    }

    #[test]
    fn notes_and_tasks_in_a_kept_away_notebook_are_found_including_sub_notebooks() {
        let mut n = open_test(temp_db("private-books"));
        n.create_note_in("Customers", "Call", "x", &[]).unwrap();
        n.create_note_in("Customers/Harbor", "Notes", "x", &[]).unwrap();
        n.create_note_in("Projects", "Plan", "x", &[]).unwrap();
        let books = n.sidebar().books;
        let book = |name: &str| books.iter().find(|b| b.name == name).unwrap().id.clone();
        let customers = book("Customers");
        let mut t = task("Call back");
        t.book = Some(book("Harbor"));
        let hidden_task = n.create_task(t).unwrap();
        let mut other = task("Elsewhere");
        other.book = Some(book("Projects"));
        n.create_task(other).unwrap();
        let (notes, tasks) = n.ids_in_books(&[customers]);
        assert_eq!(notes.len(), 2, "the notebook and the one below it: {notes:?}");
        assert!(notes.iter().all(|id| id.starts_with("Customers/")));
        assert_eq!(tasks.len(), 1);
        assert!(tasks.contains(&hidden_task));
        assert!(n.ids_in_books(&[]).0.is_empty(), "nothing is hidden when nothing is chosen");
    }

    #[test]
    fn two_devices_that_made_the_same_folder_and_tag_end_up_with_one_of_each() {
        let (pa, pb) = (temp_db("syncA"), temp_db("syncB"));
        let (mut a, mut b) = (open_test(&pa), open_test(&pb));
        for n in [&mut a, &mut b] {
            n.create_book("Projects", None).unwrap();
            n.create_tag("work").unwrap();
            let (book, tag) = (n.sidebar().books[0].id.clone(), n.sidebar().tags[0].id.clone());
            let mut t = task("A task");
            t.book = Some(book);
            t.tags = vec![tag];
            n.create_task(t).unwrap();
        }
        for _ in 0..2 {
            let ((ea, la), (eb, lb)) = (a.sync_changes_since(0), b.sync_changes_since(0));
            a.sync_apply("b", eb, lb).unwrap();
            b.sync_apply("a", ea, la).unwrap();
        }
        for n in [&a, &b] {
            let side = n.sidebar();
            assert_eq!(side.books.len(), 1, "one folder");
            assert_eq!(side.tags.len(), 1, "one tag");
            let tasks = n.list_tasks();
            assert_eq!(tasks.len(), 2);
            assert!(tasks.iter().all(|t| t.book.as_deref() == Some(side.books[0].id.as_str()) && t.tags == [side.tags[0].id.clone()]));
        }
        assert_eq!(a.sidebar().books[0].id, b.sidebar().books[0].id, "both devices keep the same one");
        assert_eq!(a.sidebar().tags[0].id, b.sidebar().tags[0].id);
    }

    // ---- encrypted vault ---------------------------------------------------------------------------------

    fn disk_text(root: &std::path::Path) -> String {
        fn walk(d: &std::path::Path, out: &mut String) {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() { walk(&p, out) } else { out.push_str(&String::from_utf8_lossy(&std::fs::read(&p).unwrap())) }
            }
        }
        let mut out = String::new();
        walk(root, &mut out);
        out
    }

    #[test]
    fn an_encrypted_vault_keeps_working_and_holds_no_readable_text() {
        let dir = std::env::temp_dir().join(format!("nf-encvault-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (db, vault) = (dir.join("notes.db"), dir.join("vault"));
        let keys = std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
        let access = crate::vaultcrypt::tests::memory_access(keys.clone());
        let mut n = Notes::open_with_vault_keyed(&db, &vault, None, access.clone()).unwrap();
        let note = n.create_note_in("Work", "Salary talk", "Acme pays 5000 #private", &[]).unwrap();
        let recovery = n.encrypt_vault().unwrap();
        assert!(n.vault_encrypted());
        assert!(!disk_text(&vault).contains("Acme"), "no note text on disk");
        // everything still works while encrypted
        assert!(n.get(&note.id).unwrap().body.contains("Acme"));
        n.update(&note.id, "Salary talk", "Acme pays 6000", false).unwrap();
        let fresh = n.create_note_in("Work", "New one", "written while encrypted", &[]).unwrap();
        let png = n.add_image("p.png", "AQID").unwrap();
        assert!(!disk_text(&vault).contains("written while encrypted") && !disk_text(&vault).contains("6000"));
        assert_eq!(n.attachment(&png).unwrap().1, vec![1u8, 2, 3], "attachments are decrypted for display");
        assert!(n.list(&Filter { kind: "all".into(), id: None }, Some("6000")).iter().any(|x| x.id == note.id), "search works");
        drop(n);
        // reopen with the key from the keychain
        let mut n = Notes::open_with_vault_keyed(&db, &vault, None, access.clone()).unwrap();
        assert!(n.get(&fresh.id).unwrap().body.contains("written while encrypted"));
        drop(n);
        // a computer without the key is told what to do, and nothing is shown as garbage
        let empty = crate::vaultcrypt::tests::memory_access(Default::default());
        let err = Notes::open_with_vault_keyed(&db, &vault, None, empty.clone()).err().unwrap();
        assert!(err.starts_with(crate::vaultcrypt::KEY_MISSING), "{err}");
        let with_recovery = empty.with_recovery(Some(recovery));
        let mut n = Notes::open_with_vault_keyed(&db, &vault, None, with_recovery).unwrap();
        assert!(n.get(&note.id).unwrap().body.contains("6000"));
        // turning it off gives plain Markdown files again
        n.decrypt_vault().unwrap();
        assert!(!n.vault_encrypted());
        assert!(std::fs::read_to_string(vault.join("Work/Salary talk.md")).unwrap().contains("Acme pays 6000"));
        assert!(!crate::vaultcrypt::is_encrypted(&vault));
        let _ = std::fs::remove_dir_all(&dir);
    }

}
