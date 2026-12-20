//! Encrypted backups: the vault, the planner (tasks, events, folders, tags) and the data files in one `.nfbackup` file.
//!
//! The file is encrypted with AES-256-GCM in 64 KiB chunks under a random backup key. The key is kept in the
//! system's secure store and shown once, as a recovery key, when the first backup is made; with it a backup can
//! be restored on any computer. Every chunk is authenticated and the last one is marked, so a wrong key, a
//! changed byte and a cut-off file are all noticed. Nothing is written in plain text: notes inside the archive
//! are plain only after decryption, so a backup of an encrypted vault restores into any vault.
//!
//! Restoring never overwrites: a note that exists and differs is saved next to it as "<name> (from backup)",
//! planner data is merged the way sync merges it, and data files that already exist are kept.
//! The secrets file (Claude, Jira and Google tokens) is not part of a backup: those are entered again on a new computer.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use noteforge_sync::proto::WireEnvelope;
use noteforge_sync::Host;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use ts_rs::TS;

use crate::secrets::{hex, random, unhex, KeyStore, OsKeyStore};
use crate::service::Notes;
use crate::syncapp::AppHost;

const MAGIC: &[u8] = b"NFBAK1\n";
const CHUNK: usize = 64 * 1024;
const KEY_ACCOUNT: &str = "backup-key";
const EXT: &str = "nfbackup";
/// Largest single record accepted when reading (matches the sync file cap, with some room).
const MAX_RECORD: u64 = 128 << 20;

const KIND_VAULT: u8 = 1;
const KIND_PLANNER: u8 = 2;
const KIND_DATA: u8 = 3;
const KIND_INFO: u8 = 4;
const KIND_SETTING: u8 = 5;

/// Settings files: preferences only (no tokens, those are in the keychain and the secrets vault). The MCP server's
/// file is left out because it holds the hash of a token that is not part of a backup.
const SETTINGS: [&str; 6] = ["claude.json", "confluence.json", "gcal.json", "jira.json", "meet.json", "brief.json"];

pub struct Record {
    pub kind: u8,
    pub path: String,
    pub data: Vec<u8>,
}

fn nonce(prefix: &[u8; 8], counter: u32) -> [u8; 12] {
    let mut n = [0u8; 12];
    n[..8].copy_from_slice(prefix);
    n[8..].copy_from_slice(&counter.to_be_bytes());
    n
}

fn aad(last: bool) -> [u8; 8] {
    let mut a = [0u8; 8];
    a[..7].copy_from_slice(MAGIC);
    a[7] = last as u8;
    a
}

pub struct ArchiveWriter<W: Write> {
    out: W,
    cipher: Aes256Gcm,
    prefix: [u8; 8],
    counter: u32,
    buf: Vec<u8>,
}

impl<W: Write> ArchiveWriter<W> {
    pub fn new(mut out: W, key: &[u8; 32]) -> Result<Self, String> {
        let prefix = random::<8>()?;
        out.write_all(MAGIC).and_then(|_| out.write_all(&prefix)).map_err(|e| e.to_string())?;
        Ok(Self { out, cipher: Aes256Gcm::new(key.into()), prefix, counter: 0, buf: Vec::with_capacity(CHUNK) })
    }

    fn flush_chunk(&mut self, last: bool) -> Result<(), String> {
        let n = nonce(&self.prefix, self.counter);
        let sealed = self.cipher.encrypt(Nonce::from_slice(&n), Payload { msg: &self.buf, aad: &aad(last) }).map_err(|_| "could not encrypt the backup".to_string())?;
        self.out.write_all(&(sealed.len() as u32).to_be_bytes()).and_then(|_| self.out.write_all(&sealed)).map_err(|e| format!("could not write the backup: {e}"))?;
        self.counter = self.counter.checked_add(1).ok_or("the backup is too large")?;
        self.buf.clear();
        Ok(())
    }

    fn put(&mut self, mut bytes: &[u8]) -> Result<(), String> {
        while !bytes.is_empty() {
            let room = CHUNK - self.buf.len();
            let take = room.min(bytes.len());
            self.buf.extend_from_slice(&bytes[..take]);
            bytes = &bytes[take..];
            if self.buf.len() == CHUNK {
                self.flush_chunk(false)?;
            }
        }
        Ok(())
    }

    pub fn record(&mut self, kind: u8, path: &str, data: &[u8]) -> Result<(), String> {
        let p = path.as_bytes();
        if p.len() > u16::MAX as usize {
            return Err("a file name is too long".into());
        }
        self.put(&[kind])?;
        self.put(&(p.len() as u16).to_be_bytes())?;
        self.put(p)?;
        self.put(&(data.len() as u64).to_be_bytes())?;
        self.put(data)
    }

    pub fn finish(mut self) -> Result<W, String> {
        self.flush_chunk(true)?;
        self.out.flush().map_err(|e| e.to_string())?;
        Ok(self.out)
    }
}

pub struct ArchiveReader<R: Read> {
    input: R,
    cipher: Aes256Gcm,
    prefix: [u8; 8],
    counter: u32,
    buf: Vec<u8>,
    pos: usize,
    done: bool,
}

const WRONG: &str = "this is not a Noteforge backup, or the recovery key is wrong";

impl<R: Read> ArchiveReader<R> {
    pub fn open(mut input: R, key: &[u8; 32]) -> Result<Self, String> {
        let mut head = [0u8; 15];
        input.read_exact(&mut head).map_err(|_| WRONG.to_string())?;
        if &head[..7] != MAGIC {
            return Err(WRONG.into());
        }
        let mut prefix = [0u8; 8];
        prefix.copy_from_slice(&head[7..]);
        let mut r = Self { input, cipher: Aes256Gcm::new(key.into()), prefix, counter: 0, buf: Vec::new(), pos: 0, done: false };
        // Reading the first chunk now tells a wrong key from a good one before anything is restored.
        r.next_chunk(true)?;
        Ok(r)
    }

    fn next_chunk(&mut self, first: bool) -> Result<(), String> {
        let mut len = [0u8; 4];
        self.input.read_exact(&mut len).map_err(|_| if first { WRONG.to_string() } else { "the backup is cut off: it is incomplete".to_string() })?;
        let len = u32::from_be_bytes(len) as usize;
        if len > CHUNK + 64 {
            return Err(if first { WRONG.into() } else { "the backup is damaged".into() });
        }
        let mut sealed = vec![0u8; len];
        self.input.read_exact(&mut sealed).map_err(|_| "the backup is cut off: it is incomplete".to_string())?;
        let n = nonce(&self.prefix, self.counter);
        let attempt = |last: bool| self.cipher.decrypt(Nonce::from_slice(&n), Payload { msg: &sealed, aad: &aad(last) }).ok().map(|p| (p, last));
        let (plain, last) = attempt(false).or_else(|| attempt(true)).ok_or_else(|| if first { WRONG.to_string() } else { "the backup is damaged (a part does not match)".to_string() })?;
        self.counter += 1;
        self.buf.drain(..self.pos);
        self.pos = 0;
        self.buf.extend_from_slice(&plain);
        self.done = last;
        Ok(())
    }

    fn take(&mut self, n: usize) -> Result<Vec<u8>, String> {
        while self.buf.len() - self.pos < n {
            if self.done {
                return Err("the backup is damaged (a record is cut off)".into());
            }
            self.next_chunk(false)?;
        }
        let out = self.buf[self.pos..self.pos + n].to_vec();
        self.pos += n;
        Ok(out)
    }

    pub fn next_record(&mut self) -> Result<Option<Record>, String> {
        if self.buf.len() == self.pos && self.done {
            return Ok(None);
        }
        // a record may start at the very end of the data read so far
        while self.buf.len() == self.pos && !self.done {
            self.next_chunk(false)?;
        }
        if self.buf.len() == self.pos && self.done {
            return Ok(None);
        }
        let kind = self.take(1)?[0];
        let plen = u16::from_be_bytes(self.take(2)?.try_into().expect("2 bytes")) as usize;
        let path = String::from_utf8(self.take(plen)?).map_err(|_| "the backup is damaged (a name is unreadable)".to_string())?;
        let dlen = u64::from_be_bytes(self.take(8)?.try_into().expect("8 bytes"));
        if dlen > MAX_RECORD {
            return Err("the backup is damaged (a file is too large)".into());
        }
        let data = self.take(dlen as usize)?;
        Ok(Some(Record { kind, path, data }))
    }
}

// ---------- what goes in ----------

/// Data files (by name) that belong in a backup. Settings and tokens are not included.
fn is_data_file(name: &str) -> bool {
    matches!(name, "customers.json" | "products.json" | "po-weights.json" | "po-told.json" | "po-product.json")
        || (name.starts_with("po-") && name.ends_with(".json"))
}

fn data_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<PathBuf> = rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_file() && p.file_name().and_then(|n| n.to_str()).is_some_and(is_data_file)).collect();
    v.sort();
    v
}

#[derive(Serialize, Deserialize, Default)]
struct Info {
    app_version: String,
    created_ms: u64,
    notes: usize,
    data_files: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone, TS)]
#[ts(export)]
pub struct BackupItem {
    pub name: String,
    pub path: String,
    #[ts(type = "number")]
    pub size: u64,
    #[ts(type = "number")]
    pub modified_ms: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, TS)]
#[ts(export)]
pub struct BackupStatus {
    pub folder: String,
    /// Whether this computer holds the backup key (so restoring here needs no recovery key).
    pub has_key: bool,
    pub backups: Vec<BackupItem>,
}

#[derive(Serialize, Deserialize, Debug, Clone, TS)]
#[ts(export)]
pub struct BackupCreated {
    pub path: String,
    pub notes: usize,
    pub data_files: usize,
    /// The recovery key, only the first time (when the key is made). Shown once and not kept anywhere else.
    pub recovery_key: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq, TS)]
#[ts(export)]
pub struct RestoreReport {
    pub notes_added: usize,
    /// Notes that exist here with other content: the backup's version was saved next to it.
    pub notes_as_copy: usize,
    pub notes_unchanged: usize,
    pub planner_merged: bool,
    pub data_added: usize,
    pub data_kept: usize,
    /// Settings files taken from the backup; the file they replaced is kept as `<name>.before-restore`.
    pub settings_restored: usize,
}

fn key_store() -> OsKeyStore {
    OsKeyStore::with_account(KEY_ACCOUNT)
}

fn key_from(keys: &dyn KeyStore, create: bool) -> Result<(Option<[u8; 32]>, bool), String> {
    if let Some(h) = keys.get()? {
        let b = unhex(&h).filter(|b| b.len() == 32).ok_or("the backup key in the secure store is damaged")?;
        let mut k = [0u8; 32];
        k.copy_from_slice(&b);
        return Ok((Some(k), false));
    }
    if !create {
        return Ok((None, false));
    }
    let k = random::<32>()?;
    keys.set(&hex(&k))?;
    Ok((Some(k), true))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Writes a backup of the vault, the planner and the data files to `target` (through a temporary file, so a failed
/// backup never leaves a broken file under the final name).
pub fn create_archive(host: &mut AppHost, data_dir: &Path, key: &[u8; 32], target: &Path) -> Result<(usize, usize), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("could not create the backup folder: {e}"))?;
    }
    let tmp = target.with_extension("nfbackup-tmp");
    let result = (|| {
        let file = fs::File::create(&tmp).map_err(|e| format!("could not create the backup file: {e}"))?;
        let mut w = ArchiveWriter::new(std::io::BufWriter::new(file), key)?;
        let manifest = host.manifest()?;
        let mut notes = 0;
        for f in &manifest {
            if let Some(bytes) = host.read_file(&f.path)? {
                w.record(KIND_VAULT, &f.path, &bytes)?;
                notes += 1;
            }
        }
        let (envelopes, _) = host.changes_since(0);
        let wire: Vec<WireEnvelope> = envelopes.iter().map(WireEnvelope::from).collect();
        w.record(KIND_PLANNER, "planner", &serde_json::to_vec(&wire).map_err(|e| e.to_string())?)?;
        let mut data = 0;
        for p in data_files(data_dir) {
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else { continue };
            if let Some(bytes) = crate::sealed::read(&p) {
                w.record(KIND_DATA, name, &bytes)?;
                data += 1;
            }
        }
        for name in SETTINGS {
            if let Ok(bytes) = fs::read(data_dir.join(name)) {
                w.record(KIND_SETTING, name, &bytes)?;
            }
        }
        let info = Info { app_version: env!("CARGO_PKG_VERSION").into(), created_ms: now_ms(), notes, data_files: data };
        w.record(KIND_INFO, "info", &serde_json::to_vec(&info).map_err(|e| e.to_string())?)?;
        let mut out = w.finish()?;
        out.flush().map_err(|e| e.to_string())?;
        out.into_inner().map_err(|e| e.to_string())?.sync_all().map_err(|e| e.to_string())?;
        fs::rename(&tmp, target).map_err(|e| format!("could not save the backup: {e}"))?;
        Ok((notes, data))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn copy_name(path: &str, taken: &dyn Fn(&str) -> bool) -> String {
    let (stem, ext) = match path.rsplit_once('.') {
        Some((s, e)) if !e.contains('/') && !s.is_empty() && !s.ends_with('/') => (s.to_string(), format!(".{e}")),
        _ => (path.to_string(), String::new()),
    };
    let first = format!("{stem} (from backup){ext}");
    if !taken(&first) {
        return first;
    }
    (2..).map(|n| format!("{stem} (from backup {n}){ext}")).find(|c| !taken(c)).expect("endless range")
}

/// Restores `source` without overwriting anything that is here.
pub fn restore_archive(host: &mut AppHost, data_dir: &Path, key: &[u8; 32], source: &Path) -> Result<RestoreReport, String> {
    let file = fs::File::open(source).map_err(|e| format!("could not open the backup: {e}"))?;
    let mut r = ArchiveReader::open(std::io::BufReader::new(file), key)?;
    let mut report = RestoreReport::default();
    // Read everything first, so a damaged or cut-off backup changes nothing.
    let mut records = Vec::new();
    while let Some(rec) = r.next_record()? {
        records.push(rec);
    }
    if !records.iter().any(|r| r.kind == KIND_INFO) {
        return Err("the backup is incomplete (it has no end marker)".into());
    }
    for rec in records {
        match rec.kind {
            KIND_VAULT => match host.read_file(&rec.path)? {
                None => {
                    host.write_file(&rec.path, &rec.data)?;
                    report.notes_added += 1;
                }
                Some(have) if have == rec.data => report.notes_unchanged += 1,
                Some(_) => {
                    // save it next to the note, unless an earlier restore already left exactly this copy
                    let mut taken = std::collections::HashSet::new();
                    loop {
                        let cand = copy_name(&rec.path, &|c| taken.contains(c));
                        match host.read_file(&cand)? {
                            None => {
                                host.write_file(&cand, &rec.data)?;
                                report.notes_as_copy += 1;
                                break;
                            }
                            Some(b) if b == rec.data => {
                                report.notes_unchanged += 1;
                                break;
                            }
                            Some(_) => { taken.insert(cand); }
                        }
                    }
                }
            },
            KIND_PLANNER => {
                let wire: Vec<WireEnvelope> = serde_json::from_slice(&rec.data).map_err(|_| "the backup's planner data is unreadable".to_string())?;
                let envelopes = wire.into_iter().map(noteforge_core::Envelope::try_from).collect::<Result<Vec<_>, _>>()?;
                // last_seq 0: a restore is not a paired device, it must not move any sync position
                host.apply("backup", envelopes, 0)?;
                report.planner_merged = true;
            }
            KIND_DATA if is_data_file(&rec.path) => {
                let p = data_dir.join(&rec.path);
                if p.exists() {
                    report.data_kept += 1;
                } else {
                    crate::sealed::write(&p, &rec.data)?;
                    report.data_added += 1;
                }
            }
            KIND_SETTING if SETTINGS.contains(&rec.path.as_str()) => {
                let p = data_dir.join(&rec.path);
                match fs::read(&p) {
                    Ok(have) if have == rec.data => {}
                    have => {
                        if let Ok(old) = have {
                            fs::write(data_dir.join(format!("{}.before-restore", rec.path)), old).map_err(|e| e.to_string())?;
                        }
                        fs::write(&p, &rec.data).map_err(|e| format!("could not restore a setting: {e}"))?;
                        report.settings_restored += 1;
                    }
                }
            }
            _ => {}
        }
    }
    Ok(report)
}

// ---------- commands ----------

type Shared<'a> = tauri::State<'a, Arc<Mutex<Notes>>>;

fn backup_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(docs.join("Noteforge Backups"))
}

fn list(folder: &Path) -> Vec<BackupItem> {
    let Ok(rd) = fs::read_dir(folder) else { return Vec::new() };
    let mut v: Vec<BackupItem> = rd
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some(EXT))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified_ms = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
            Some(BackupItem { name: e.file_name().to_string_lossy().to_string(), path: e.path().to_string_lossy().to_string(), size: m.len(), modified_ms })
        })
        .collect();
    v.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
    v
}

#[tauri::command]
pub fn backup_status(app: tauri::AppHandle) -> Result<BackupStatus, String> {
    let folder = backup_folder(&app)?;
    let has_key = key_from(&key_store(), false).map(|(k, _)| k.is_some()).unwrap_or(false);
    Ok(BackupStatus { folder: folder.to_string_lossy().to_string(), has_key, backups: list(&folder) })
}

/// Shows the backup folder in the file manager. The path is always the fixed backup folder, never a caller's.
#[tauri::command]
pub fn backup_open_folder(app: tauri::AppHandle) -> Result<(), String> {
    let folder = backup_folder(&app)?;
    fs::create_dir_all(&folder).map_err(|e| format!("could not create the backup folder: {e}"))?;
    let opener = if cfg!(target_os = "macos") { "open" } else if cfg!(target_os = "windows") { "explorer" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&folder).spawn().map(|_| ()).map_err(|e| format!("could not open the folder: {e}"))
}

#[tauri::command]
pub async fn backup_create(app: tauri::AppHandle, state: Shared<'_>) -> Result<BackupCreated, String> {
    let notes = state.inner().clone();
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let folder = backup_folder(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (key, created) = key_from(&key_store(), true)?;
        let key = key.ok_or("no backup key")?;
        let stamp = chrono::Local::now().format("%Y-%m-%d %H%M%S");
        let target = folder.join(format!("Noteforge {stamp}.{EXT}"));
        let (n, d) = create_archive(&mut AppHost::new(notes), &dir, &key, &target)?;
        Ok(BackupCreated { path: target.to_string_lossy().to_string(), notes: n, data_files: d, recovery_key: created.then(|| crate::vaultcrypt::format_recovery(&hex(&key))) })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `recovery_key` is only needed when this computer does not hold the key (a new computer).
#[tauri::command]
pub async fn backup_restore(app: tauri::AppHandle, state: Shared<'_>, path: String, recovery_key: Option<String>) -> Result<RestoreReport, String> {
    let notes = state.inner().clone();
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = match recovery_key.filter(|k| !k.trim().is_empty()) {
            Some(text) => {
                let h = crate::vaultcrypt::parse_recovery(&text).ok_or("that is not a recovery key (it is 8 groups of 8 letters and digits)")?;
                let mut k = [0u8; 32];
                k.copy_from_slice(&unhex(&h).ok_or("that is not a recovery key")?);
                k
            }
            None => key_from(&key_store(), false)?.0.ok_or("this computer does not have the backup key: enter the recovery key")?,
        };
        let report = restore_archive(&mut AppHost::new(notes.clone()), &dir, &key, Path::new(&path))?;
        let _ = notes.lock().map_err(|_| "notes are unavailable")?.refresh();
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> [u8; 32] {
        [7u8; 32]
    }

    fn archive(records: &[(u8, &str, Vec<u8>)]) -> Vec<u8> {
        let mut w = ArchiveWriter::new(Vec::new(), &key()).unwrap();
        for (k, p, d) in records {
            w.record(*k, p, d).unwrap();
        }
        w.finish().unwrap()
    }

    fn read_all(bytes: &[u8], k: &[u8; 32]) -> Result<Vec<(u8, String, Vec<u8>)>, String> {
        let mut r = ArchiveReader::open(bytes, k)?;
        let mut out = Vec::new();
        while let Some(rec) = r.next_record()? {
            out.push((rec.kind, rec.path, rec.data));
        }
        Ok(out)
    }

    #[test]
    fn records_round_trip_including_ones_larger_than_a_chunk() {
        let big: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let recs = vec![(KIND_VAULT, "a.md", b"hello".to_vec()), (KIND_VAULT, "Work/big.bin", big), (KIND_DATA, "customers.json", Vec::new())];
        let bytes = archive(&recs);
        let want: Vec<(u8, String, Vec<u8>)> = recs.iter().map(|(k, p, d)| (*k, p.to_string(), d.clone())).collect();
        assert_eq!(read_all(&bytes, &key()).unwrap(), want);
        assert!(!bytes.windows(5).any(|w| w == b"hello"), "nothing is readable in the file");
    }

    #[test]
    fn a_wrong_key_is_refused_before_anything_is_read() {
        let bytes = archive(&[(KIND_VAULT, "a.md", b"x".to_vec())]);
        assert!(read_all(&bytes, &[8u8; 32]).unwrap_err().contains("recovery key is wrong"));
        assert!(read_all(b"not a backup at all", &key()).is_err());
    }

    #[test]
    fn a_cut_off_or_changed_backup_is_noticed() {
        let big = vec![1u8; 200_000];
        let bytes = archive(&[(KIND_VAULT, "a.md", big)]);
        // cut at a chunk boundary: the whole chunks are fine, the final one is missing
        let first_chunk_end = 15 + 4 + u32::from_be_bytes(bytes[15..19].try_into().unwrap()) as usize;
        assert!(read_all(&bytes[..first_chunk_end], &key()).is_err(), "truncation at a boundary");
        assert!(read_all(&bytes[..bytes.len() - 10], &key()).is_err(), "truncation inside a chunk");
        let mut flipped = bytes.clone();
        let mid = bytes.len() / 2;
        flipped[mid] ^= 1;
        assert!(read_all(&flipped, &key()).is_err(), "a changed byte");
    }

    #[test]
    fn an_empty_backup_reads_as_empty() {
        assert!(read_all(&archive(&[]), &key()).unwrap().is_empty());
    }

    #[test]
    fn copies_get_a_free_name() {
        assert_eq!(copy_name("Work/a.md", &|_| false), "Work/a (from backup).md");
        assert_eq!(copy_name("Work/a.md", &|c| c == "Work/a (from backup).md"), "Work/a (from backup 2).md");
        assert_eq!(copy_name("noext", &|_| false), "noext (from backup)");
    }

    #[test]
    fn data_files_are_chosen_by_name() {
        assert!(!is_data_file("brief.json"), "settings are a separate kind");
        assert!(is_data_file("customers.json") && is_data_file("po-ideas-abc.json") && is_data_file("products.json"));
        assert!(!is_data_file("secrets.vault") && !is_data_file("claude.json") && !is_data_file("meet.json") && !is_data_file("notes.db"));
    }

    struct Mem(Mutex<Option<String>>);
    impl KeyStore for Mem {
        fn get(&self) -> Result<Option<String>, String> { Ok(self.0.lock().unwrap().clone()) }
        fn set(&self, h: &str) -> Result<(), String> { *self.0.lock().unwrap() = Some(h.into()); Ok(()) }
    }

    #[test]
    fn the_key_is_made_once_and_then_reused() {
        let m = Mem(Mutex::new(None));
        assert_eq!(key_from(&m, false).unwrap(), (None, false));
        let (k1, made) = key_from(&m, true).unwrap();
        assert!(made);
        let (k2, made2) = key_from(&m, true).unwrap();
        assert!(!made2 && k1 == k2);
    }

    #[test]
    fn a_vault_backs_up_and_restores_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("nf-backup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("data")).unwrap();
        let access = crate::vaultcrypt::tests::memory_access(Default::default());
        let mut n = Notes::open_with_vault_keyed(dir.join("a.db"), &dir.join("va"), None, access).unwrap();
        n.create_note_in("", "Plan", "first words", &[]).unwrap();
        n.create_note_in("", "Other", "second words", &[]).unwrap();
        n.encrypt_vault().unwrap(); // a backup of an encrypted vault holds the plain notes, inside the archive
        let notes = Arc::new(Mutex::new(n));
        fs::write(dir.join("data/customers.json"), b"[1]").unwrap();
        fs::write(dir.join("data/claude.json"), b"{\"model\":\"a\"}").unwrap();
        fs::write(dir.join("data/mcp.json"), b"{\"token_hash\":\"x\"}").unwrap();

        let target = dir.join("out/b.nfbackup");
        let (count, data) = create_archive(&mut AppHost::new(notes.clone()), &dir.join("data"), &key(), &target).unwrap();
        assert_eq!((count, data), (2, 1), "two notes and one data file");
        assert!(!fs::read(&target).unwrap().windows(11).any(|w| w == b"first words"));
        assert!(!dir.join("out/b.nfbackup-tmp").exists());

        // change one note, delete the other, drop the data file
        let mut host = AppHost::new(notes.clone());
        host.write_file("Plan.md", b"edited since").unwrap();
        host.delete_file("Other.md").unwrap();
        fs::remove_file(dir.join("data/customers.json")).unwrap();
        fs::write(dir.join("data/claude.json"), b"{\"model\":\"b\"}").unwrap();
        fs::remove_file(dir.join("data/mcp.json")).unwrap();

        let report = restore_archive(&mut host, &dir.join("data"), &key(), &target).unwrap();
        assert_eq!((report.notes_added, report.notes_as_copy, report.notes_unchanged), (1, 1, 0));
        assert!(report.planner_merged);
        assert_eq!((report.data_added, report.data_kept), (1, 0));
        assert_eq!(host.read_file("Plan.md").unwrap().unwrap(), b"edited since", "the edit is not overwritten");
        assert_eq!(host.read_file("Plan (from backup).md").unwrap().unwrap(), b"first words");
        assert_eq!(host.read_file("Other.md").unwrap().unwrap(), b"second words");
        assert_eq!(fs::read(dir.join("data/customers.json")).unwrap(), b"[1]");
        assert_eq!(report.settings_restored, 1);
        assert_eq!(fs::read(dir.join("data/claude.json")).unwrap(), b"{\"model\":\"a\"}");
        assert_eq!(fs::read(dir.join("data/claude.json.before-restore")).unwrap(), b"{\"model\":\"b\"}", "the replaced setting is kept");
        assert!(!dir.join("data/mcp.json").exists(), "the MCP file (token hash) is not in a backup");

        // restoring again changes nothing and adds no further copies of what is the same
        let again = restore_archive(&mut host, &dir.join("data"), &key(), &target).unwrap();
        assert_eq!((again.notes_added, again.notes_as_copy, again.notes_unchanged, again.data_kept), (0, 0, 2, 1));
        assert!(restore_archive(&mut host, &dir.join("data"), &[9u8; 32], &target).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
