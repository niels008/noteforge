//! Connects the sync engine to the app: the vault's files and the planner data, the device key in the
//! system's secure store, and the saved sync settings. The secrets vault and the assistant (MCP) settings
//! are never part of what is shared.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use noteforge_core::Envelope;
use noteforge_sync::engine::sha256_hex;
use noteforge_sync::proto::FileEntry;
use noteforge_sync::{Config, Host, Keys};

use crate::secrets::{KeyStore, OsKeyStore};
use crate::service::Notes;
use crate::vault::safe_join;

const MAX_FILE: u64 = 64 << 20;
pub const DEFAULT_PORT: u16 = 47900;

/// The device key lives in the system's secure store (Keychain, Credential Manager, Secret Service), never in a file.
pub fn load_keys() -> Result<Keys, String> {
    let store = OsKeyStore::with_account("sync-device-key");
    if let Some(hex) = store.get()? {
        if let Some(k) = decode_keys(&hex) {
            return Ok(k);
        }
    }
    let keys = noteforge_sync::generate_keys()?;
    store.set(&encode_keys(&keys))?;
    Ok(keys)
}

fn encode_keys(k: &Keys) -> String {
    format!("{}{}", noteforge_sync::engine::hex(&k.private), noteforge_sync::engine::hex(&k.public))
}

fn decode_keys(s: &str) -> Option<Keys> {
    if s.len() != 128 || !s.is_ascii() {
        return None;
    }
    let byte = |i: usize| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok();
    let mut private = [0u8; 32];
    let mut public = [0u8; 32];
    for i in 0..32 {
        private[i] = byte(i)?;
        public[i] = byte(32 + i)?;
    }
    Some(Keys { private, public })
}

pub fn config_path(dir: &Path) -> PathBuf {
    dir.join("sync.json")
}

pub fn state_path(dir: &Path) -> PathBuf {
    dir.join("sync-state.json")
}

/// Sync is off until the person turns it on.
pub fn load_config(dir: &Path) -> Config {
    let mut c: Config = fs::read(config_path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if c.port == 0 {
        c.port = DEFAULT_PORT;
    }
    if c.name.trim().is_empty() {
        c.name = default_name();
    }
    c
}

pub fn save_config(dir: &Path, c: &Config) {
    if let Ok(bytes) = serde_json::to_vec_pretty(c) {
        let tmp = config_path(dir).with_extension("tmp");
        if fs::write(&tmp, bytes).is_ok() {
            let _ = fs::rename(tmp, config_path(dir));
        }
    }
}

fn default_name() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).ok().filter(|s| !s.is_empty())
        .or_else(|| std::process::Command::new("hostname").output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
        .unwrap_or_else(|| "This device".into())
}

/// The engine's view of the app.
pub struct AppHost {
    notes: Arc<Mutex<Notes>>,
    /// path -> (modified ms, size, hash): a file is only hashed again when it changed.
    cache: HashMap<String, (u64, u64, String)>,
}

impl AppHost {
    pub fn new(notes: Arc<Mutex<Notes>>) -> Self {
        Self { notes, cache: HashMap::new() }
    }

    fn root(&self) -> Result<PathBuf, String> {
        Ok(self.notes.lock().map_err(|_| "notes are unavailable")?.vault_root())
    }

    /// The cipher of an encrypted vault: files are decrypted before they are sent and encrypted when they arrive.
    fn cipher(&self) -> Option<std::sync::Arc<crate::vaultcrypt::Cipher>> {
        self.with_notes(|n| n.vault_cipher()).ok().flatten()
    }

    fn with_notes<T>(&self, f: impl FnOnce(&mut Notes) -> T) -> Result<T, String> {
        Ok(f(&mut *self.notes.lock().map_err(|_| "notes are unavailable")?))
    }
}

/// Everything that can be synced: all vault files, including `.trash`, but no other hidden folder
/// (.obsidian, .git…), no symlinks, no temporary files.
fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, u64, u64)>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        let ft = entry.file_type()?;
        if ft.is_symlink() || name.ends_with(".noteforge-tmp") || (name.starts_with('.') && !(dir == root && name == ".trash")) {
            continue;
        }
        if ft.is_dir() {
            walk(root, &entry.path(), out)?;
        } else if ft.is_file() {
            let meta = entry.metadata()?;
            if meta.len() > MAX_FILE {
                continue;
            }
            let modified = meta.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            let rel = entry.path().strip_prefix(root).map_err(std::io::Error::other)?.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
            out.push((rel, modified, meta.len()));
        }
    }
    Ok(())
}

impl Host for AppHost {
    fn seq(&self) -> u64 {
        self.with_notes(|n| n.sync_seq()).unwrap_or(0)
    }

    fn checkpoint(&self, peer: &str) -> u64 {
        self.with_notes(|n| n.sync_checkpoint(peer)).unwrap_or(0)
    }

    fn changes_since(&self, since: u64) -> (Vec<Envelope>, u64) {
        self.with_notes(|n| n.sync_changes_since(since)).unwrap_or_default()
    }

    fn apply(&mut self, peer: &str, envelopes: Vec<Envelope>, last_seq: u64) -> Result<bool, String> {
        self.with_notes(|n| n.sync_apply(peer, envelopes, last_seq))?
    }

    fn manifest(&mut self) -> Result<Vec<FileEntry>, String> {
        let root = self.with_notes(|n| {
            let _ = n.refresh(); // pick up what other programs changed, and keep folders and tags in step
            n.vault_root()
        })?;
        let mut files = Vec::new();
        if root.is_dir() {
            walk(&root, &root, &mut files).map_err(|e| e.to_string())?;
        }
        let cipher = self.cipher();
        let mut out = Vec::with_capacity(files.len());
        let mut next = HashMap::with_capacity(files.len());
        for (rel, modified, size) in files {
            let hash = match self.cache.get(&rel) {
                Some((m, s, h)) if *m == modified && *s == size => h.clone(),
                // the hash is of the plain content, so an encrypted vault and a plain one agree
                _ => match fs::read(root.join(&rel)).map_err(|e| e.to_string()).and_then(|b| crate::vaultcrypt::open_bytes(cipher.as_deref(), b)) {
                    Ok(bytes) => sha256_hex(&bytes),
                    Err(_) => continue, // vanished while scanning, or cannot be opened
                },
            };
            next.insert(rel.clone(), (modified, size, hash.clone()));
            out.push(FileEntry { path: rel, hash, size });
        }
        self.cache = next;
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }

    fn read_file(&mut self, path: &str) -> Result<Option<Vec<u8>>, String> {
        let p = safe_join(&self.root()?, path).map_err(|e| e.to_string())?;
        let cipher = self.cipher();
        match fs::read(p) {
            Ok(b) => crate::vaultcrypt::open_bytes(cipher.as_deref(), b).map(Some),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn file_hash(&mut self, path: &str) -> Result<Option<String>, String> {
        Ok(self.read_file(path)?.map(|b| sha256_hex(&b)))
    }

    fn write_file(&mut self, path: &str, data: &[u8]) -> Result<(), String> {
        let root = self.root()?;
        let p = safe_join(&root, path).map_err(|e| e.to_string())?;
        if p.is_dir() {
            return Err("a folder is in the way".into());
        }
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp = p.with_file_name(format!("{}.noteforge-tmp", p.file_name().and_then(|n| n.to_str()).unwrap_or("file")));
        let cipher = self.cipher();
        fs::write(&tmp, crate::vaultcrypt::seal_bytes(cipher.as_deref(), data)?).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
        self.cache.remove(path);
        Ok(())
    }

    fn delete_file(&mut self, path: &str) -> Result<(), String> {
        let p = safe_join(&self.root()?, path).map_err(|e| e.to_string())?;
        match fs::remove_file(p) {
            Ok(()) => { self.cache.remove(path); Ok(()) }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), String> {
        let root = self.root()?;
        let (a, b) = (safe_join(&root, from).map_err(|e| e.to_string())?, safe_join(&root, to).map_err(|e| e.to_string())?);
        if let Some(parent) = b.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(a, b).map(|_| ()).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_keys_round_trip_through_their_text_form() {
        let k = noteforge_sync::generate_keys().unwrap();
        let back = decode_keys(&encode_keys(&k)).unwrap();
        assert_eq!((back.private, back.public), (k.private, k.public));
        assert!(decode_keys("nonsense").is_none());
    }

    #[test]
    fn the_walk_includes_trash_but_not_other_hidden_folders_or_temp_files() {
        let root = std::env::temp_dir().join(format!("nf-walk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for (p, c) in [("a.md", "x"), ("Work/b.md", "y"), (".trash/old.md", "z"), (".obsidian/app.json", "{}"), ("c.md.noteforge-tmp", "t"), ("img/p.png", "1")] {
            let f = root.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, c).unwrap();
        }
        let mut out = Vec::new();
        walk(&root, &root, &mut out).unwrap();
        let mut names: Vec<String> = out.into_iter().map(|(p, _, _)| p).collect();
        names.sort();
        assert_eq!(names, [".trash/old.md", "Work/b.md", "a.md", "img/p.png"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn an_encrypted_vault_sends_plain_content_and_stores_what_arrives_encrypted() {
        let dir = std::env::temp_dir().join(format!("nf-syncenc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let access = crate::vaultcrypt::tests::memory_access(Default::default());
        let mut n = Notes::open_with_vault_keyed(dir.join("a.db"), &dir.join("va"), None, access).unwrap();
        n.create_note_in("", "Secret", "plain words", &[]).unwrap();
        n.encrypt_vault().unwrap();
        let on_disk = fs::read(dir.join("va/Secret.md")).unwrap();
        assert!(crate::vaultcrypt::is_sealed(&on_disk));
        let mut host = AppHost::new(Arc::new(Mutex::new(n)));
        let manifest = host.manifest().unwrap();
        let entry = manifest.iter().find(|f| f.path == "Secret.md").unwrap();
        assert_eq!(entry.hash, sha256_hex(b"plain words"), "the hash is of the plain content, so a plain vault agrees");
        assert_eq!(host.read_file("Secret.md").unwrap().unwrap(), b"plain words", "what is sent is plain (inside the encrypted connection)");
        host.write_file("From other.md", b"arrived").unwrap();
        let stored = fs::read(dir.join("va/From other.md")).unwrap();
        assert!(crate::vaultcrypt::is_sealed(&stored) && !String::from_utf8_lossy(&stored).contains("arrived"), "stored encrypted");
        assert_eq!(host.read_file("From other.md").unwrap().unwrap(), b"arrived");
        let _ = fs::remove_dir_all(&dir);
    }

}
