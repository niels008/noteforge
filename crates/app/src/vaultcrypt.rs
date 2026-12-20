//! Optional encryption of the notes vault: the content of every note and attachment (also in `.trash`) is encrypted
//! with AES-256-GCM, so a copy of the vault folder is unreadable without the key.
//!
//! - **Opt-in.** A vault is encrypted only when the person turns it on in Settings. The marker file
//!   `.noteforge-encrypted` in the vault folder says so (it holds a random vault id and a check value, no key).
//! - **The key** is random, kept only in the system's secure store (one entry per vault id) and shown once as a
//!   *recovery key* when encryption is turned on. With the recovery key the vault can be opened on a computer (or after a
//!   keychain reset) that does not have the key. Without the key *and* the recovery key the content is gone.
//! - **What stays readable:** file and folder names (so note titles) and the sizes and dates of files. Contents, tags and
//!   links inside notes are encrypted. Other programs (Obsidian, an editor, a Dropbox preview) cannot read the files.
//! - **Format:** the 7 bytes `NFVLT1\\n`, a 12-byte nonce, then the encrypted bytes. Files that are still plain (a program
//!   outside Noteforge wrote them) are read as they are and encrypted the next time Noteforge saves them.
//! - Converting changes every file atomically (temporary file, check, rename) and keeps each file's modification time.
//!   It can be repeated safely, and turning encryption off converts everything back.
//! - Sync sends plain content inside its own encrypted connection and each computer stores it the way its vault is set up.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::{Deserialize, Serialize};

use crate::secrets::{hex, random, unhex, KeyStore, OsKeyStore};

pub const MARKER: &str = ".noteforge-encrypted";
/// Starts the error when the vault is encrypted and its key is not on this computer; the lock page asks for the recovery key.
pub const KEY_MISSING: &str = "vault-key-missing";
const MAGIC: &[u8] = b"NFVLT1\n";
const AAD: &[u8] = b"noteforge-vault-v1";
const CHECK_TEXT: &[u8] = b"noteforge";

pub fn is_sealed(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

pub struct Cipher {
    key: [u8; 32],
}

impl Cipher {
    fn from_hex(h: &str) -> Option<Cipher> {
        let b = unhex(h).filter(|b| b.len() == 32)?;
        let mut key = [0u8; 32];
        key.copy_from_slice(&b);
        Some(Cipher { key })
    }

    pub fn seal(&self, plain: &[u8]) -> Result<Vec<u8>, String> {
        let nonce: [u8; 12] = random()?;
        let data = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key))
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad: AAD })
            .map_err(|_| "could not encrypt".to_string())?;
        let mut out = MAGIC.to_vec();
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&data);
        Ok(out)
    }

    /// Decrypts a sealed file; bytes that are not sealed are returned as they are.
    pub fn open(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        let Some(body) = bytes.strip_prefix(MAGIC) else { return Ok(bytes.to_vec()) };
        if body.len() < 12 + 16 {
            return Err("an encrypted file is damaged".into());
        }
        let (nonce, data) = body.split_at(12);
        Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key))
            .decrypt(Nonce::from_slice(nonce), Payload { msg: data, aad: AAD })
            .map_err(|_| "an encrypted file cannot be opened with this key (it was changed, or the key is wrong)".to_string())
    }
}

/// Opens bytes read from the vault: with the cipher when there is one, plain otherwise. An encrypted file without a
/// cipher is an error (never shown as garbage).
pub fn open_bytes(cipher: Option<&Cipher>, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    match cipher {
        Some(c) => c.open(&bytes),
        None if is_sealed(&bytes) => Err("this file is encrypted and the vault key is not available".into()),
        None => Ok(bytes),
    }
}

pub fn seal_bytes(cipher: Option<&Cipher>, bytes: &[u8]) -> Result<Vec<u8>, String> {
    match cipher {
        Some(c) if !is_sealed(bytes) => c.seal(bytes),
        _ => Ok(bytes.to_vec()),
    }
}

// ---- key handling ---------------------------------------------------------------------------------------------

pub type KeyFactory = Arc<dyn Fn(&str) -> Box<dyn KeyStore> + Send + Sync>;

/// Where vault keys come from, and an optional recovery key the person typed.
#[derive(Clone, Default)]
pub struct Access {
    pub keys: Option<KeyFactory>,
    pub recovery: Option<String>,
}

impl Access {
    /// The system's secure store, one entry per vault.
    pub fn os() -> Access {
        Access { keys: Some(Arc::new(|id| Box::new(OsKeyStore::with_account(&format!("vault-{id}"))))), recovery: None }
    }
    pub fn with_recovery(mut self, key: Option<String>) -> Access {
        self.recovery = key.filter(|k| !k.trim().is_empty());
        self
    }
}

/// `xxxxxxxx-xxxxxxxx-…` (8 groups of 8 hex digits), easy to write down and read back.
pub fn format_recovery(key_hex: &str) -> String {
    key_hex.as_bytes().chunks(8).map(|c| String::from_utf8_lossy(c).to_string()).collect::<Vec<_>>().join("-")
}

pub fn parse_recovery(text: &str) -> Option<String> {
    let h: String = text.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_lowercase();
    (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).then_some(h)
}

#[derive(Serialize, Deserialize)]
struct Marker {
    v: u32,
    id: String,
    /// "noteforge", sealed with the key: tells a right key from a wrong one without opening a note.
    check: String,
}

pub fn marker_path(root: &Path) -> PathBuf {
    root.join(MARKER)
}

pub fn is_encrypted(root: &Path) -> bool {
    marker_path(root).is_file()
}

fn read_marker(root: &Path) -> Result<Marker, String> {
    serde_json::from_slice(&fs::read(marker_path(root)).map_err(|e| e.to_string())?).map_err(|_| "the vault's encryption marker is damaged".to_string())
}

fn key_fits(marker: &Marker, c: &Cipher) -> bool {
    unhex(&marker.check).and_then(|b| c.open(&b).ok()).as_deref() == Some(CHECK_TEXT)
}

/// The cipher of the vault at `root`: `None` for a plain vault. For an encrypted one the key comes from the secure store,
/// or from the recovery key in `access` (which is then saved to the secure store).
pub fn load(root: &Path, access: &Access) -> Result<Option<Arc<Cipher>>, String> {
    if !is_encrypted(root) {
        return Ok(None);
    }
    let marker = read_marker(root)?;
    let factory = access.keys.as_ref().ok_or_else(|| format!("{KEY_MISSING}: this vault is encrypted and no key store is available"))?;
    let store = factory(&marker.id);
    let stored = store.get().ok().flatten().and_then(|h| Cipher::from_hex(&h)).filter(|c| key_fits(&marker, c));
    if let Some(c) = stored {
        return Ok(Some(Arc::new(c)));
    }
    let Some(typed) = access.recovery.as_deref() else {
        return Err(format!("{KEY_MISSING}: this vault is encrypted and its key is not in this computer's keychain. Enter the recovery key that was shown when encryption was turned on."));
    };
    let h = parse_recovery(typed).ok_or("that is not a recovery key (it has 64 letters and digits, in groups of 8)")?;
    let c = Cipher::from_hex(&h).filter(|c| key_fits(&marker, c)).ok_or_else(|| format!("{KEY_MISSING}: that recovery key does not open this vault"))?;
    let _ = store.set(&h); // best effort: next time the keychain has it
    Ok(Some(Arc::new(c)))
}

// ---- converting ----------------------------------------------------------------------------------------------------

/// Every file that belongs to the vault: not hidden folders (`.obsidian`, `.git`) except `.trash`, not symlinks, not
/// temporary files, not the marker.
fn vault_files(root: &Path) -> Vec<PathBuf> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.filter_map(Result::ok) {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() || name.ends_with(".noteforge-tmp") || (name.starts_with('.') && !(dir == root && name == ".trash")) {
                continue;
            }
            if ft.is_dir() {
                walk(root, &e.path(), out);
            } else if ft.is_file() {
                out.push(e.path());
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

/// Rewrites each file with `change` (None = leave it), atomically and keeping the modification time. Returns how many changed.
fn convert(root: &Path, change: &dyn Fn(&[u8]) -> Result<Option<Vec<u8>>, String>) -> Result<usize, String> {
    let mut n = 0;
    for p in vault_files(root) {
        let bytes = fs::read(&p).map_err(|e| format!("could not read {}: {e}", p.display()))?;
        let Some(new) = change(&bytes)? else { continue };
        let modified = fs::metadata(&p).and_then(|m| m.modified()).ok();
        let tmp = p.with_file_name(format!("{}.noteforge-tmp", p.file_name().and_then(|s| s.to_str()).unwrap_or("file")));
        fs::write(&tmp, &new).map_err(|e| format!("could not write {}: {e}", tmp.display()))?;
        if let Some(m) = modified {
            if let Ok(f) = fs::OpenOptions::new().write(true).open(&tmp) {
                let _ = f.set_modified(m);
            }
        }
        fs::rename(&tmp, &p).map_err(|e| format!("could not replace {}: {e}", p.display()))?;
        n += 1;
    }
    Ok(n)
}

/// Turns encryption on for the vault at `root`: creates the key (saved in the secure store), writes the marker, encrypts
/// every file. Returns the cipher and the recovery key, to be shown once. On failure everything is put back.
pub fn encrypt_vault(root: &Path, access: &Access) -> Result<(Arc<Cipher>, String), String> {
    if is_encrypted(root) {
        return Err("this vault is already encrypted".into());
    }
    let factory = access.keys.as_ref().ok_or("no key store is available")?;
    let id = hex(&random::<8>()?);
    let key: [u8; 32] = random()?;
    let key_hex = hex(&key);
    let store = factory(&id);
    store.set(&key_hex).map_err(|e| format!("the key could not be saved in the system keychain, so nothing was encrypted: {e}"))?;
    if store.get().ok().flatten().as_deref() != Some(key_hex.as_str()) {
        return Err("the system keychain did not keep the key, so nothing was encrypted".into());
    }
    let cipher = Cipher::from_hex(&key_hex).ok_or("internal error")?;
    let marker = Marker { v: 1, id, check: hex(&cipher.seal(CHECK_TEXT)?) };
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    fs::write(marker_path(root), serde_json::to_vec(&marker).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let done = convert(root, &|b| if is_sealed(b) { Ok(None) } else { cipher.seal(b).map(Some) });
    if let Err(e) = done {
        // put back what was converted, then forget the marker
        let undone = convert(root, &|b| if is_sealed(b) { cipher.open(b).map(Some) } else { Ok(None) });
        if undone.is_ok() {
            let _ = fs::remove_file(marker_path(root));
            return Err(format!("{e}. Nothing was changed."));
        }
        return Err(format!("{e}. Some files are encrypted; press the button again to finish, or turn encryption off."));
    }
    Ok((Arc::new(cipher), format_recovery(&key_hex)))
}

/// Turns encryption off: every file is written back as plain content and the marker is removed.
pub fn decrypt_vault(root: &Path, cipher: &Cipher) -> Result<usize, String> {
    let n = convert(root, &|b| if is_sealed(b) { cipher.open(b).map(Some) } else { Ok(None) })?;
    fs::remove_file(marker_path(root)).map_err(|e| e.to_string())?;
    Ok(n)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    /// Key stores kept in memory, one per vault id, shared so a second `Access` sees the same keychain.
    pub fn memory_access(shared: Arc<Mutex<HashMap<String, String>>>) -> Access {
        struct Mem(Arc<Mutex<HashMap<String, String>>>, String);
        impl KeyStore for Mem {
            fn get(&self) -> Result<Option<String>, String> { Ok(self.0.lock().unwrap().get(&self.1).cloned()) }
            fn set(&self, h: &str) -> Result<(), String> { self.0.lock().unwrap().insert(self.1.clone(), h.into()); Ok(()) }
        }
        Access { keys: Some(Arc::new(move |id| Box::new(Mem(shared.clone(), id.to_string())))), recovery: None }
    }

    fn mtime_ms(p: &Path) -> u64 {
        fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
    }

    pub fn vault(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nf-vc-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("Work")).unwrap();
        fs::create_dir_all(d.join(".trash")).unwrap();
        fs::create_dir_all(d.join(".obsidian")).unwrap();
        fs::write(d.join("Work/Salary talk.md"), "Acme pays 5000 #private").unwrap();
        fs::write(d.join(".trash/Old.md"), "old secret").unwrap();
        fs::write(d.join("pic.png"), [137u8, 80, 78, 71, 1, 2, 3]).unwrap();
        fs::write(d.join(".obsidian/app.json"), "{}").unwrap();
        d
    }

    fn all_text(root: &Path) -> String {
        vault_files(root).iter().map(|p| String::from_utf8_lossy(&fs::read(p).unwrap()).to_string()).collect()
    }

    #[test]
    fn cipher_round_trips_and_rejects_a_changed_file_or_wrong_key() {
        let c = Cipher::from_hex(&"11".repeat(32)).unwrap();
        let s = c.seal(b"hello").unwrap();
        assert!(is_sealed(&s) && !s.windows(5).any(|w| w == b"hello"));
        assert_eq!(c.open(&s).unwrap(), b"hello");
        assert_eq!(c.open(b"plain stays").unwrap(), b"plain stays", "a plain file passes through");
        let mut bad = s.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(c.open(&bad).is_err());
        assert!(Cipher::from_hex(&"22".repeat(32)).unwrap().open(&s).is_err());
        assert!(open_bytes(None, s).is_err(), "an encrypted file without a key is an error, never garbage");
    }

    #[test]
    fn encrypting_covers_notes_attachments_and_trash_and_keeps_names_and_times() {
        let root = vault("enc");
        let before = mtime_ms(&root.join("Work/Salary talk.md"));
        std::thread::sleep(std::time::Duration::from_millis(20));
        let keys = Arc::new(Mutex::new(HashMap::new()));
        let (cipher, recovery) = encrypt_vault(&root, &memory_access(keys.clone())).unwrap();
        assert!(!all_text(&root).contains("Acme"), "no note text left in the vault");
        assert!(!all_text(&root).contains("old secret"), "the trash too");
        assert!(root.join("Work/Salary talk.md").exists(), "names are unchanged");
        assert_eq!(fs::read_to_string(root.join(".obsidian/app.json")).unwrap(), "{}", "hidden program folders are left alone");
        assert_eq!(mtime_ms(&root.join("Work/Salary talk.md")), before, "modification time is kept");
        assert!(is_encrypted(&root));
        assert_eq!(cipher.open(&fs::read(root.join("pic.png")).unwrap()).unwrap(), [137u8, 80, 78, 71, 1, 2, 3]);
        assert_eq!(recovery.len(), 71);
        assert_eq!(parse_recovery(&recovery).unwrap().len(), 64);
        assert!(encrypt_vault(&root, &memory_access(keys)).is_err(), "not twice");
    }

    #[test]
    fn the_key_comes_from_the_keychain_or_the_recovery_key_and_never_from_a_wrong_one() {
        let root = vault("load");
        let keys = Arc::new(Mutex::new(HashMap::new()));
        let (_, recovery) = encrypt_vault(&root, &memory_access(keys.clone())).unwrap();
        assert!(load(&root, &memory_access(keys.clone())).unwrap().is_some(), "from the keychain");
        // a computer without the key
        let empty = Arc::new(Mutex::new(HashMap::new()));
        let err = load(&root, &memory_access(empty.clone())).err().unwrap();
        assert!(err.starts_with(KEY_MISSING), "{err}");
        let wrong = memory_access(empty.clone()).with_recovery(Some("ab".repeat(32)));
        assert!(load(&root, &wrong).err().unwrap().starts_with(KEY_MISSING), "a wrong recovery key is refused");
        assert!(load(&root, &memory_access(empty.clone()).with_recovery(Some("nonsense".into()))).is_err());
        let right = memory_access(empty.clone()).with_recovery(Some(recovery.to_uppercase().replace('-', " ")));
        assert!(load(&root, &right).unwrap().is_some(), "the recovery key works, typed any way");
        assert!(load(&root, &memory_access(empty)).unwrap().is_some(), "and is saved in the keychain for next time");
        assert!(load(&vault("plain"), &Access::default()).unwrap().is_none(), "a plain vault needs no key");
    }

    #[test]
    fn turning_encryption_off_restores_the_files_exactly() {
        let root = vault("off");
        let original: Vec<(PathBuf, Vec<u8>)> = vault_files(&root).into_iter().map(|p| { let b = fs::read(&p).unwrap(); (p, b) }).collect();
        let (cipher, _) = encrypt_vault(&root, &memory_access(Default::default())).unwrap();
        // a file added by another program while encrypted stays readable and is converted back unchanged
        fs::write(root.join("Outside.md"), "plain from outside").unwrap();
        decrypt_vault(&root, &cipher).unwrap();
        assert!(!is_encrypted(&root));
        for (p, b) in original {
            assert_eq!(fs::read(&p).unwrap(), b, "{}", p.display());
        }
        assert_eq!(fs::read_to_string(root.join("Outside.md")).unwrap(), "plain from outside");
    }

    #[test]
    fn converting_twice_changes_nothing_more() {
        let root = vault("twice");
        let (cipher, _) = encrypt_vault(&root, &memory_access(Default::default())).unwrap();
        let first: Vec<Vec<u8>> = vault_files(&root).iter().map(|p| fs::read(p).unwrap()).collect();
        assert_eq!(convert(&root, &|b| if is_sealed(b) { Ok(None) } else { cipher.seal(b).map(Some) }).unwrap(), 0);
        let second: Vec<Vec<u8>> = vault_files(&root).iter().map(|p| fs::read(p).unwrap()).collect();
        assert_eq!(first, second);
    }
}
