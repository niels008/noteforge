//! Encrypts the app's files that hold personal data (the customer list, product ideas with their quotes,
//! customer weights, the "told" log) so a copy of the app-data folder is not readable on its own.
//!
//! - AES-256-GCM, a fresh random nonce per write. The 256-bit key is created at random and kept only in the
//!   system's secure store (macOS Keychain, Windows Credential Manager, Linux Secret Service), like `secrets.vault`.
//! - File format: the 7 bytes `NFENC1\n`, the 12-byte nonce, then the encrypted JSON.
//! - Files from earlier versions (plain JSON) are still read. `migrate` then replaces them with sealed files, after
//!   checking that the sealed copy reads back identically. If the secure store is not available nothing is changed and
//!   files stay as they are: losing someone's customer list is worse than leaving it unsealed, and `status` says so.
//! - A write goes to a temporary file first and is renamed, so a crash never leaves half a file.
//! - If the key is gone (for example the keychain was reset), sealed files cannot be opened. They are kept as they are
//!   (copied to `*.unreadable`) and the app starts with empty lists instead of failing.
//!
//! The task and event database `notes.db` is encrypted too (SQLCipher, see `noteforge_store`), with its own key
//! (`database_key`) from the same secure store.
//!
//! Not covered: the notes themselves (Markdown files in the vault) and the search index. Use full-disk
//! encryption for those.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::{Deserialize, Serialize};

use crate::secrets::{hex, random, unhex, KeyStore, OsKeyStore};

const MAGIC: &[u8] = b"NFENC1\n";
const AAD: &[u8] = b"noteforge-data-v1";
/// Files (by name) that are sealed. `po-ideas*.json` is matched by prefix.
const FILES: [&str; 3] = ["customers.json", "po-weights.json", "po-told.json"];
const KEY_ACCOUNT: &str = "data-key";

pub struct Sealer {
    keys: Box<dyn KeyStore>,
    key: Mutex<Option<[u8; 32]>>,
}

fn sealed_name(name: &str) -> bool {
    FILES.contains(&name) || (name.starts_with("po-ideas") && name.ends_with(".json"))
}

pub fn is_sealed(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

impl Sealer {
    pub fn new(keys: Box<dyn KeyStore>) -> Sealer {
        Sealer { keys, key: Mutex::new(None) }
    }

    fn key(&self, create: bool) -> Result<[u8; 32], String> {
        let mut cached = self.key.lock().map_err(|_| "internal state is unavailable")?;
        if let Some(k) = *cached {
            return Ok(k);
        }
        let k = match self.keys.get()? {
            Some(h) => {
                let b = unhex(&h).filter(|b| b.len() == 32).ok_or("the data key in the system's secure store is damaged")?;
                let mut k = [0u8; 32];
                k.copy_from_slice(&b);
                k
            }
            None if create => {
                let k: [u8; 32] = random()?;
                self.keys.set(&hex(&k))?;
                k
            }
            None => return Err("the data key is missing from the system's secure store".into()),
        };
        *cached = Some(k);
        Ok(k)
    }

    pub fn seal(&self, plain: &[u8]) -> Result<Vec<u8>, String> {
        let key = self.key(true)?;
        let nonce: [u8; 12] = random()?;
        let data = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key))
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad: AAD })
            .map_err(|_| "could not encrypt".to_string())?;
        let mut out = MAGIC.to_vec();
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&data);
        Ok(out)
    }

    pub fn open(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        let body = bytes.strip_prefix(MAGIC).ok_or("not a sealed file")?;
        if body.len() < 12 + 16 {
            return Err("the sealed file is damaged".into());
        }
        let key = self.key(false)?;
        let (nonce, data) = body.split_at(12);
        Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key))
            .decrypt(Nonce::from_slice(nonce), Payload { msg: data, aad: AAD })
            .map_err(|_| "the sealed file cannot be opened with this key (it was changed, or the key is not the one it was made with)".to_string())
    }
}

// ---- the process-wide sealer ----------------------------------------------------------------------------------

static SEALER: OnceLock<Arc<Sealer>> = OnceLock::new();

/// Switches sealing on for this run, with the system's secure store. Until this is called (and in tests) files are
/// read and written as plain JSON.
pub fn init() {
    let _ = SEALER.set(Arc::new(Sealer::new(Box::new(OsKeyStore::with_account(KEY_ACCOUNT)))));
}

fn sealer() -> Option<&'static Arc<Sealer>> {
    SEALER.get()
}

/// Reads a data file: sealed or plain (older versions). `None` when it is missing or cannot be read.
pub fn read(path: &Path) -> Option<Vec<u8>> {
    read_with(sealer().map(|s| s.as_ref()), path)
}

fn read_with(sealer: Option<&Sealer>, path: &Path) -> Option<Vec<u8>> {
    let bytes = fs::read(path).ok()?;
    if is_sealed(&bytes) {
        sealer?.open(&bytes).ok()
    } else {
        Some(bytes)
    }
}

pub fn read_json<T: for<'a> Deserialize<'a>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&read(path)?).ok()
}

/// Writes a data file, sealed when sealing is on and the secure store works, otherwise as plain JSON as before.
pub fn write(path: &Path, plain: &[u8]) -> Result<(), String> {
    write_with(sealer().map(|s| s.as_ref()), path, plain)
}

fn write_with(sealer: Option<&Sealer>, path: &Path, plain: &[u8]) -> Result<(), String> {
    let bytes = match sealer.filter(|_| path.file_name().and_then(|n| n.to_str()).is_some_and(sealed_name)) {
        Some(s) => s.seal(plain).unwrap_or_else(|_| plain.to_vec()),
        None => plain.to_vec(),
    };
    replace(path, &bytes)
}

pub fn write_json<T: Serialize>(path: &Path, v: &T) -> Result<(), String> {
    write(path, &serde_json::to_vec(v).map_err(|e| e.to_string())?)
}

fn replace(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("could not save: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("could not save: {e}"))
}

// ---- the key of the notes database -------------------------------------------------------------------------------

const DB_KEY_ACCOUNT: &str = "db-key";

/// The 256-bit key (64 hex digits) of `notes.db`: read from the system's secure store, created on first use.
/// `None` when the store is not available, in which case the database stays as it is (see `Notes::open_keyed`).
pub fn database_key() -> Option<String> {
    database_key_in(&OsKeyStore::with_account(DB_KEY_ACCOUNT))
}

fn database_key_in(keys: &dyn KeyStore) -> Option<String> {
    match keys.get() {
        Ok(Some(h)) => unhex(&h).filter(|b| b.len() == 32).map(|_| h),
        Ok(None) => {
            let k: [u8; 32] = random().ok()?;
            let h = hex(&k);
            keys.set(&h).ok()?;
            // read it back, so a store that silently drops the value never leaves a database encrypted with a lost key
            keys.get().ok().flatten().filter(|got| *got == h)
        }
        Err(_) => None,
    }
}

// ---- migration and status ----------------------------------------------------------------------------------------

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
pub struct SealedStatus {
    /// The secure store works and new data is sealed.
    pub active: bool,
    pub sealed_files: usize,
    pub plain_files: usize,
    /// Sealed files that cannot be opened (the key is gone); they are kept as they are.
    pub unreadable_files: usize,
    /// The task and event database: "encrypted", "plain" or "missing".
    pub database: String,
}

/// Whether `notes.db` is a plain SQLite file (they start with a fixed text) or encrypted.
fn database_state(dir: &Path) -> String {
    use std::io::Read;
    let mut head = [0u8; 16];
    match fs::File::open(dir.join("notes.db")).and_then(|mut f| f.read_exact(&mut head)) {
        Ok(()) if head.starts_with(b"SQLite format 3") => "plain".into(),
        Ok(()) => "encrypted".into(),
        Err(_) => "missing".into(),
    }
}

fn data_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<PathBuf> = rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_file() && p.file_name().and_then(|n| n.to_str()).is_some_and(sealed_name)).collect();
    v.sort();
    v
}

/// Seals the plain data files left by earlier versions. Safe to run on every start.
pub fn migrate(dir: &Path) -> SealedStatus {
    migrate_with(sealer().map(|s| s.as_ref()), dir)
}

fn migrate_with(sealer: Option<&Sealer>, dir: &Path) -> SealedStatus {
    let mut st = SealedStatus::default();
    let Some(sealer) = sealer else {
        for p in data_files(dir) {
            match fs::read(&p) {
                Ok(b) if is_sealed(&b) => st.unreadable_files += 1,
                Ok(_) => st.plain_files += 1,
                Err(_) => {}
            }
        }
        return st;
    };
    st.active = sealer.key(true).is_ok();
    for p in data_files(dir) {
        let Ok(bytes) = fs::read(&p) else { continue };
        if is_sealed(&bytes) {
            if sealer.open(&bytes).is_ok() {
                st.sealed_files += 1;
            } else {
                st.unreadable_files += 1;
                let keep = p.with_extension("unreadable");
                if !keep.exists() {
                    let _ = fs::copy(&p, keep);
                }
            }
            continue;
        }
        if !st.active {
            st.plain_files += 1;
            continue;
        }
        // seal, check that it reads back identically, and only then replace the plain file
        let done = sealer.seal(&bytes).ok().filter(|s| sealer.open(s).ok().as_deref() == Some(&bytes[..])).is_some_and(|s| replace(&p, &s).is_ok());
        if done {
            st.sealed_files += 1;
        } else {
            st.plain_files += 1;
        }
    }
    st
}

/// What the Settings page shows.
pub fn status(dir: &Path) -> SealedStatus {
    let mut st = SealedStatus { active: sealer().is_some_and(|s| s.key(false).is_ok()), database: database_state(dir), ..Default::default() };
    for p in data_files(dir) {
        match fs::read(&p) {
            Ok(b) if is_sealed(&b) => match sealer().map(|s| s.open(&b)) {
                Some(Ok(_)) => st.sealed_files += 1,
                _ => st.unreadable_files += 1,
            },
            Ok(_) => st.plain_files += 1,
            Err(_) => {}
        }
    }
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Mem(Mutex<Option<String>>);
    impl KeyStore for Mem {
        fn get(&self) -> Result<Option<String>, String> { Ok(self.0.lock().unwrap().clone()) }
        fn set(&self, h: &str) -> Result<(), String> { *self.0.lock().unwrap() = Some(h.into()); Ok(()) }
    }
    struct Broken;
    impl KeyStore for Broken {
        fn get(&self) -> Result<Option<String>, String> { Err("no secure store".into()) }
        fn set(&self, _: &str) -> Result<(), String> { Err("no secure store".into()) }
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nf-sealed-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn sealed_data_is_unreadable_without_the_key_and_round_trips_with_it() {
        let s = Sealer::new(Box::new(Mem(Mutex::new(None))));
        let sealed = s.seal(br#"{"name":"Acme"}"#).unwrap();
        assert!(is_sealed(&sealed));
        assert!(!String::from_utf8_lossy(&sealed).contains("Acme"), "no plain text in the file");
        assert_eq!(s.open(&sealed).unwrap(), br#"{"name":"Acme"}"#);
        assert_ne!(s.seal(b"x").unwrap(), s.seal(b"x").unwrap(), "a fresh nonce every time");
        let other = Sealer::new(Box::new(Mem(Mutex::new(None))));
        assert!(other.open(&sealed).is_err(), "another key cannot open it");
        let mut broken = sealed.clone();
        *broken.last_mut().unwrap() ^= 1;
        assert!(s.open(&broken).is_err(), "a changed file is detected");
        assert!(s.open(&sealed[..10]).is_err());
    }

    #[test]
    fn plain_files_are_sealed_once_and_still_read_the_same() {
        let d = dir("migrate");
        fs::write(d.join("customers.json"), br#"[{"name":"Acme"}]"#).unwrap();
        fs::write(d.join("po-ideas-p1.json"), br#"{"ideas":[]}"#).unwrap();
        fs::write(d.join("mcp.json"), br#"{"enabled":false}"#).unwrap();
        let s = Sealer::new(Box::new(Mem(Mutex::new(None))));
        let st = migrate_with(Some(&s), &d);
        assert_eq!((st.active, st.sealed_files, st.plain_files), (true, 2, 0));
        let raw = fs::read(d.join("customers.json")).unwrap();
        assert!(is_sealed(&raw) && !String::from_utf8_lossy(&raw).contains("Acme"));
        assert_eq!(s.open(&raw).unwrap(), br#"[{"name":"Acme"}]"#);
        assert_eq!(fs::read(d.join("mcp.json")).unwrap(), br#"{"enabled":false}"#, "other files are left alone");
        let again = migrate_with(Some(&s), &d);
        assert_eq!((again.sealed_files, again.plain_files), (2, 0), "running again changes nothing");
        assert!(!d.join("customers.tmp").exists(), "no temporary file is left");
    }

    #[test]
    fn without_a_working_secure_store_nothing_is_changed() {
        let d = dir("broken");
        fs::write(d.join("customers.json"), br#"[{"name":"Acme"}]"#).unwrap();
        let s = Sealer::new(Box::new(Broken));
        let st = migrate_with(Some(&s), &d);
        assert_eq!((st.active, st.sealed_files, st.plain_files), (false, 0, 1));
        assert_eq!(fs::read(d.join("customers.json")).unwrap(), br#"[{"name":"Acme"}]"#);
        assert!(s.seal(b"x").is_err());
    }

    #[test]
    fn a_lost_key_keeps_the_file_and_reports_it() {
        let d = dir("lost");
        let s = Sealer::new(Box::new(Mem(Mutex::new(None))));
        fs::write(d.join("customers.json"), s.seal(b"[]").unwrap()).unwrap();
        let after_reset = Sealer::new(Box::new(Mem(Mutex::new(None))));
        let st = migrate_with(Some(&after_reset), &d);
        assert_eq!(st.unreadable_files, 1);
        assert!(d.join("customers.unreadable").exists(), "a copy is kept");
        assert!(is_sealed(&fs::read(d.join("customers.json")).unwrap()));
    }

    #[test]
    fn saving_seals_known_files_only_and_reading_accepts_both_formats() {
        let d = dir("rw");
        let s = Sealer::new(Box::new(Mem(Mutex::new(None))));
        write_with(Some(&s), &d.join("customers.json"), br#"[{"name":"Acme"}]"#).unwrap();
        write_with(Some(&s), &d.join("po-ideas-p2.json"), br#"{"quote":"secret"}"#).unwrap();
        write_with(Some(&s), &d.join("meet.json"), br#"{"model":"x"}"#).unwrap();
        for f in ["customers.json", "po-ideas-p2.json"] {
            assert!(is_sealed(&fs::read(d.join(f)).unwrap()), "{f} is sealed");
        }
        assert_eq!(fs::read(d.join("meet.json")).unwrap(), br#"{"model":"x"}"#, "settings stay readable");
        assert_eq!(read_with(Some(&s), &d.join("customers.json")).unwrap(), br#"[{"name":"Acme"}]"#);
        fs::write(d.join("po-told.json"), b"{}").unwrap();
        assert_eq!(read_with(Some(&s), &d.join("po-told.json")).unwrap(), b"{}", "an older plain file is still read");
        assert!(read_with(None, &d.join("customers.json")).is_none(), "sealed data is not readable without the sealer");
        // a copy under another name (the app copies po-ideas.json for the first product) still opens
        fs::copy(d.join("po-ideas-p2.json"), d.join("po-ideas-p3.json")).unwrap();
        assert!(read_with(Some(&s), &d.join("po-ideas-p3.json")).is_some());
    }

    #[test]
    fn the_database_key_is_created_once_and_kept() {
        let store = Mem(Mutex::new(None));
        let k = database_key_in(&store).unwrap();
        assert_eq!(k.len(), 64);
        assert_eq!(database_key_in(&store).unwrap(), k, "the same key every time");
        assert!(database_key_in(&Broken).is_none(), "no secure store, no key");
        let bad = Mem(Mutex::new(Some("nonsense".into())));
        assert!(database_key_in(&bad).is_none(), "a damaged key is never replaced");
    }

    #[test]
    fn without_a_sealer_files_are_plain_as_before() {
        let d = dir("plain");
        write(&d.join("customers.json"), b"[]").unwrap();
        assert_eq!(fs::read(d.join("customers.json")).unwrap(), b"[]");
        assert_eq!(read(&d.join("customers.json")).unwrap(), b"[]");
        assert!(read(&d.join("missing.json")).is_none());
    }
}
