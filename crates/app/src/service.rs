//! The app's note operations, independent of Tauri so they can be tested directly.

use std::path::Path;

use noteforge_core::{Replica, SystemTimeSource};
use noteforge_store::Store;
use serde::Serialize;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub preview: String,
    pub updated_ms: u64,
    pub pinned: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NoteView {
    pub id: String,
    pub title: String,
    pub body: String,
    pub pinned: bool,
}

pub struct Notes {
    replica: Replica,
    store: Store,
}

impl Notes {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let mut store = Store::open(path).map_err(|e| e.to_string())?;
        let replica = store
            .open_replica(Box::new(SystemTimeSource))
            .map_err(|e| e.to_string())?;
        Ok(Self { replica, store })
    }

    /// Live notes, pinned first and then most recently edited. A non-blank query filters them.
    pub fn list(&self, query: Option<&str>) -> Vec<NoteSummary> {
        let query = query.map(str::trim).filter(|q| !q.is_empty());
        let found = match query {
            Some(q) => self.replica.search(q),
            None => self.replica.notes(),
        };
        let mut out: Vec<NoteSummary> = found
            .into_iter()
            .map(|(id, note)| NoteSummary {
                id: id.to_string(),
                title: note.title.clone(),
                preview: preview(&note.body),
                updated_ms: self.replica.get(id).map(|d| d.stamp.wall_ms).unwrap_or(0),
                pinned: note.pinned,
            })
            .collect();
        out.sort_by_key(|n| !n.pinned); // stable: keeps recency order within each group
        out
    }

    pub fn get(&self, id: &str) -> Result<NoteView, String> {
        let note = self.replica.note(id).ok_or_else(|| format!("note {id} not found"))?;
        Ok(NoteView {
            id: id.to_string(),
            title: note.title.clone(),
            body: note.body.clone(),
            pinned: note.pinned,
        })
    }

    pub fn create(&mut self) -> Result<NoteView, String> {
        let id = self.replica.create_note("", "");
        self.persist()?;
        self.get(&id)
    }

    /// Save an edit. Writing identical content is a no-op so autosave does not churn version vectors.
    pub fn update(&mut self, id: &str, title: &str, body: &str, pinned: bool) -> Result<(), String> {
        let current = self.replica.note(id).ok_or_else(|| format!("note {id} not found"))?;
        if current.title == title && current.body == body && current.pinned == pinned {
            return Ok(());
        }
        self.replica
            .update_note(id, |n| {
                n.title = title.to_string();
                n.body = body.to_string();
                n.pinned = pinned;
            })
            .map_err(|e| e.to_string())?;
        self.persist()
    }

    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        self.replica.delete(id).map_err(|e| e.to_string())?;
        self.persist()
    }

    fn persist(&mut self) -> Result<(), String> {
        self.store.save(&self.replica).map_err(|e| e.to_string())
    }
}

/// First non-empty line of the body, trimmed and capped, for the list view.
fn preview(body: &str) -> String {
    let line = body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    line.chars().take(120).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("noteforge-app-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("notes.db")
    }

    #[test]
    fn create_edit_list_delete() {
        let mut n = Notes::open(temp_db("crud")).unwrap();
        let a = n.create().unwrap().id;
        n.update(&a, "Shopping", "milk\neggs", false).unwrap();
        let b = n.create().unwrap().id;
        n.update(&b, "Ideas", "\n\n  build a notes app", true).unwrap();

        let list = n.list(None);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].title, "Ideas", "pinned note sorts first");
        assert_eq!(list[0].preview, "build a notes app");
        assert_eq!(list[1].preview, "milk");

        assert_eq!(n.list(Some("EGGS")).len(), 1, "search is case-insensitive");
        assert_eq!(n.list(Some("   ")).len(), 2, "blank query lists everything");

        n.delete(&a).unwrap();
        assert_eq!(n.list(None).len(), 1);
        assert!(n.get(&a).is_err());
        assert!(n.delete(&a).is_err(), "deleting twice reports an error");
    }

    #[test]
    fn saving_unchanged_content_does_not_write() {
        let mut n = Notes::open(temp_db("noop")).unwrap();
        let id = n.create().unwrap().id;
        n.update(&id, "t", "b", false).unwrap();
        let seq = n.replica.seq();
        n.update(&id, "t", "b", false).unwrap();
        assert_eq!(n.replica.seq(), seq);
    }

    #[test]
    fn everything_survives_a_restart() {
        let path = temp_db("restart");
        let id = {
            let mut n = Notes::open(&path).unwrap();
            let id = n.create().unwrap().id;
            n.update(&id, "Keep me", "- [ ] one", true).unwrap();
            id
        };
        let n = Notes::open(&path).unwrap();
        let note = n.get(&id).unwrap();
        assert_eq!((note.title.as_str(), note.body.as_str(), note.pinned), ("Keep me", "- [ ] one", true));
    }

    #[test]
    fn preview_is_capped_by_characters_not_bytes() {
        let long = "é".repeat(300);
        assert_eq!(preview(&long).chars().count(), 120);
    }
}
