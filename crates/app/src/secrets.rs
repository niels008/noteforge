//! A place for passwords, API keys, tokens, SSH keys and other development secrets.
//!
//! How it is protected (the same on macOS, Windows and Linux):
//! - All secrets, including their names, are encrypted with AES-256-GCM into one file, `secrets.vault`.
//!   Nothing is ever written in plain text: not the value, the username, the notes, nor the label.
//! - The 256-bit key is created at random and kept only in the system's secure store (macOS Keychain,
//!   Windows Credential Manager, or a Linux Secret Service such as GNOME Keyring or KWallet). If no secure
//!   store is available, saving is refused: there is no plain-file fallback.
//! - Nothing here is reachable from the MCP server: it only gets the notes service and has no secrets tool.
//! - Values never go into error messages, and the types that hold them print as `[hidden]`.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use crate::keybundle;

pub const SERVICE: &str = "app.noteforge.desktop.secrets";
pub const KEY_ACCOUNT: &str = "master-key";
const FILE: &str = "secrets.vault";
const AAD: &[u8] = b"noteforge-secrets-v1";
const MAX_NAME: usize = 120;
const MAX_SECRET: usize = 100_000; // room for long private keys
const MAX_FIELD: usize = 2_000;
const MAX_NOTES: usize = 20_000;
pub const KINDS: [&str; 7] = ["Password", "API key", "Token", "SSH key", "Certificate or key", "Environment variable", "Other"];

/// Where the encryption key is kept. Real use is the system's secure store; tests use memory.
pub trait KeyStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, hex: &str) -> Result<(), String>;
}

pub struct OsKeyStore {
    account: String,
}

impl OsKeyStore {
    pub fn new() -> Self { OsKeyStore { account: KEY_ACCOUNT.into() } }
    pub fn with_account(account: &str) -> Self { OsKeyStore { account: account.into() } }
}

fn store_error(e: keyring::Error) -> String {
    match e {
        keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            "the system's secure store is not available (on Linux, a Secret Service such as GNOME Keyring or KWallet must be running and unlocked)".into()
        }
        other => format!("the system's secure store refused: {other}"),
    }
}

/// One keychain item per account, straight from the system's secure store.
struct KeyringRaw;

impl keybundle::Raw for KeyringRaw {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match keyring::Entry::new(SERVICE, account).map_err(store_error)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(store_error(e)),
        }
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        keyring::Entry::new(SERVICE, account).map_err(store_error)?.set_password(value).map_err(store_error)
    }
    fn delete(&self, account: &str) {
        if let Ok(e) = keyring::Entry::new(SERVICE, account) { let _ = e.delete_credential(); }
    }
}

/// On macOS every keychain item asks for permission on its own, so all keys share one item (see `keybundle`).
/// Windows and Linux keep one item per key (Windows limits the size of an item).
#[cfg(target_os = "macos")]
fn bundle() -> &'static keybundle::Bundle<KeyringRaw> {
    static B: std::sync::OnceLock<keybundle::Bundle<KeyringRaw>> = std::sync::OnceLock::new();
    B.get_or_init(|| keybundle::Bundle::new(KeyringRaw))
}

impl KeyStore for OsKeyStore {
    fn get(&self) -> Result<Option<String>, String> {
        #[cfg(target_os = "macos")]
        { return bundle().get(&self.account); }
        #[cfg(not(target_os = "macos"))]
        { keybundle::Raw::get(&KeyringRaw, &self.account) }
    }
    fn set(&self, hex: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        { return bundle().set(&self.account, hex); }
        #[cfg(not(target_os = "macos"))]
        { keybundle::Raw::set(&KeyringRaw, &self.account, hex) }
    }
}

/// What the list shows: no secret parts.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[derive(ts_rs::TS)]
#[ts(export, rename = "SecretItem")]
pub struct Item {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[ts(type = "number")]
    pub updated_ms: u64,
}

/// What the form sends. `id: None` creates a new secret.
#[derive(Deserialize)]
#[derive(ts_rs::TS)]
#[ts(export, rename = "SecretInput")]
pub struct Input {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub username: String,
    pub secret: String,
    pub url: String,
    pub notes: String,
}

/// Everything about one secret. Sent to the window only when it is opened.
#[derive(Serialize, Deserialize, Clone)]
#[derive(ts_rs::TS)]
#[ts(export, rename = "SecretFull")]
pub struct Full {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub username: String,
    pub secret: String,
    pub url: String,
    pub notes: String,
    #[ts(type = "number")]
    pub updated_ms: u64,
}

impl fmt::Debug for Full {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Full {{ id: {}, .. [hidden] }}", self.id)
    }
}

#[derive(Serialize, Deserialize)]
struct Plain {
    items: Vec<Full>,
}

#[derive(Serialize, Deserialize)]
struct Sealed {
    v: u32,
    nonce: String,
    data: String,
}

pub struct Secrets {
    file: PathBuf,
    keys: Box<dyn KeyStore>,
    key: Mutex<Option<[u8; 32]>>, // kept in memory after the first use, so the system store is asked once
    busy: Mutex<()>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub(crate) fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|e| format!("no secure random numbers available: {e}"))?;
    Ok(b)
}

pub(crate) fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

pub(crate) fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || !s.is_ascii() { return None; }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

impl Secrets {
    pub fn open(dir: &Path, keys: Box<dyn KeyStore>) -> Self {
        Secrets { file: dir.join(FILE), keys, key: Mutex::new(None), busy: Mutex::new(()) }
    }

    /// The encryption key. `create` is only true when saving into a vault that does not exist yet: an
    /// existing vault whose key has gone is an error, never a reason to make a new key.
    fn key(&self, create: bool) -> Result<[u8; 32], String> {
        let mut cached = self.key.lock().map_err(|_| "internal state is unavailable")?;
        if let Some(k) = *cached { return Ok(k); }
        let k = match self.keys.get()? {
            Some(h) => {
                let b = unhex(&h).filter(|b| b.len() == 32).ok_or("the encryption key in the system's secure store is damaged")?;
                let mut k = [0u8; 32];
                k.copy_from_slice(&b);
                k
            }
            None if create => {
                let k: [u8; 32] = random()?;
                self.keys.set(&hex(&k))?;
                k
            }
            None => return Err("the encryption key is missing from the system's secure store, so the saved secrets cannot be opened".into()),
        };
        *cached = Some(k);
        Ok(k)
    }

    fn load(&self) -> Result<Vec<Full>, String> {
        let text = match fs::read_to_string(&self.file) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()), // nothing stored: no key needed
            Err(e) => return Err(format!("could not read the secrets file: {e}")),
        };
        let sealed: Sealed = serde_json::from_str(&text).map_err(|_| "the secrets file is damaged".to_string())?;
        let (nonce, data) = (unhex(&sealed.nonce).filter(|n| n.len() == 12), unhex(&sealed.data));
        let (Some(nonce), Some(data)) = (nonce, data) else { return Err("the secrets file is damaged".into()) };
        let key = self.key(false)?;
        let plain = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key))
            .decrypt(Nonce::from_slice(&nonce), Payload { msg: &data, aad: AAD })
            .map_err(|_| "could not decrypt the secrets (wrong key or a damaged file)".to_string())?;
        Ok(serde_json::from_slice::<Plain>(&plain).map_err(|_| "the secrets file is damaged".to_string())?.items)
    }

    fn store(&self, items: Vec<Full>) -> Result<(), String> {
        let key = self.key(!self.file.exists())?;
        let plain = serde_json::to_vec(&Plain { items }).map_err(|e| e.to_string())?;
        let nonce: [u8; 12] = random()?; // a fresh nonce for every write
        let data = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key))
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: &plain, aad: AAD })
            .map_err(|_| "encryption failed".to_string())?;
        let out = serde_json::to_vec(&Sealed { v: 1, nonce: hex(&nonce), data: hex(&data) }).map_err(|e| e.to_string())?;
        let tmp = self.file.with_extension("vault.tmp");
        fs::write(&tmp, out).map_err(|e| format!("could not save the secrets: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        fs::rename(&tmp, &self.file).map_err(|e| format!("could not save the secrets: {e}"))
    }

    pub fn list(&self) -> Result<Vec<Item>, String> {
        let _g = self.busy.lock().map_err(|_| "internal state is unavailable")?;
        let mut v: Vec<Item> = self.load()?.into_iter().map(|f| Item { id: f.id, name: f.name, kind: f.kind, updated_ms: f.updated_ms }).collect();
        v.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(v)
    }

    pub fn get(&self, id: &str) -> Result<Full, String> {
        let _g = self.busy.lock().map_err(|_| "internal state is unavailable")?;
        self.load()?.into_iter().find(|f| f.id == id).ok_or_else(|| "that secret does not exist".to_string())
    }

    /// Creates or updates a secret and returns its list entry.
    pub fn save(&self, input: Input) -> Result<Item, String> {
        let name = input.name.trim().to_string();
        if name.is_empty() { return Err("give it a name".into()); }
        if name.chars().count() > MAX_NAME { return Err(format!("the name can be at most {MAX_NAME} characters")); }
        if input.secret.is_empty() { return Err("the secret itself is empty".into()); }
        if input.secret.chars().count() > MAX_SECRET { return Err("the secret is too long".into()); }
        if input.username.chars().count() > MAX_FIELD || input.url.chars().count() > MAX_FIELD { return Err("a field is too long".into()); }
        if input.notes.chars().count() > MAX_NOTES { return Err("the notes are too long".into()); }
        let kind = if KINDS.contains(&input.kind.as_str()) { input.kind.clone() } else { "Other".to_string() };

        let _g = self.busy.lock().map_err(|_| "internal state is unavailable")?;
        let mut items = self.load()?;
        let id = match &input.id {
            Some(id) if items.iter().any(|i| &i.id == id) => id.clone(),
            Some(_) => return Err("that secret does not exist".into()),
            None => format!("sec_{}", hex(&random::<8>()?)),
        };
        let full = Full { id: id.clone(), name, kind, username: input.username, secret: input.secret, url: input.url.trim().to_string(), notes: input.notes, updated_ms: now_ms() };
        match items.iter_mut().find(|i| i.id == id) {
            Some(slot) => *slot = full.clone(),
            None => items.push(full.clone()),
        }
        self.store(items)?;
        Ok(Item { id: full.id, name: full.name, kind: full.kind, updated_ms: full.updated_ms })
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _g = self.busy.lock().map_err(|_| "internal state is unavailable")?;
        let mut items = self.load()?;
        let before = items.len();
        items.retain(|i| i.id != id);
        if items.len() == before { return Err("that secret does not exist".into()); }
        self.store(items)
    }
}

#[cfg(test)]
use std::sync::Arc;

/// In-memory key store for tests; clones share the same key, like one system store would.
#[cfg(test)]
#[derive(Clone, Default)]
pub struct MemKey(pub Arc<Mutex<Option<String>>>);

#[cfg(test)]
impl KeyStore for MemKey {
    fn get(&self) -> Result<Option<String>, String> { Ok(self.0.lock().unwrap().clone()) }
    fn set(&self, h: &str) -> Result<(), String> { *self.0.lock().unwrap() = Some(h.into()); Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("noteforge-secrets-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }
    fn input(name: &str, secret: &str) -> Input {
        Input { id: None, name: name.into(), kind: "Password".into(), username: "someone".into(), secret: secret.into(), url: "https://example.test".into(), notes: "a note".into() }
    }
    const SECRET: &str = "s3cr3t-VALUE-never-on-disk";

    #[test]
    fn nothing_readable_is_written_to_disk() {
        let dir = tmp("noplain");
        let s = Secrets::open(&dir, Box::new(MemKey::default()));
        let item = s.save(input("Visible label", SECRET)).unwrap();
        let on_disk = fs::read_to_string(dir.join(FILE)).unwrap();
        for needle in [SECRET, "someone", "example.test", "a note", "Visible label", "Password"] {
            assert!(!on_disk.contains(needle), "{needle} is readable on disk");
        }
        assert!(!format!("{:?}", s.list().unwrap()).contains(SECRET));
        let full = s.get(&item.id).unwrap();
        assert_eq!(full.secret, SECRET);
        assert!(!format!("{full:?}").contains(SECRET), "Debug output hides the value");
        for e in fs::read_dir(&dir).unwrap() {
            assert!(!fs::read_to_string(e.unwrap().path()).unwrap_or_default().contains(SECRET));
        }
    }

    #[test]
    fn create_update_list_delete_and_survive_a_restart() {
        let dir = tmp("crud");
        let key = MemKey::default();
        let s = Secrets::open(&dir, Box::new(key.clone()));
        assert!(s.list().unwrap().is_empty());
        assert!(key.get().unwrap().is_none(), "looking at an empty vault does not create a key");
        let a = s.save(input("beta", "one")).unwrap();
        s.save(input("Alpha", "two")).unwrap();
        assert_eq!(s.list().unwrap().iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["Alpha", "beta"]);
        let mut edit = input("beta renamed", "three");
        edit.id = Some(a.id.clone());
        edit.kind = "nonsense".into();
        assert_eq!(s.save(edit).unwrap().kind, "Other");
        assert_eq!(s.get(&a.id).unwrap().secret, "three");
        assert_eq!(s.list().unwrap().len(), 2);
        // a new instance with the same system key reads the same data
        let again = Secrets::open(&dir, Box::new(key));
        assert_eq!(again.get(&a.id).unwrap().secret, "three");
        again.delete(&a.id).unwrap();
        assert!(again.get(&a.id).is_err() && again.delete(&a.id).is_err());
        assert_eq!(again.list().unwrap().len(), 1);
    }

    #[test]
    fn long_multi_line_keys_fit() {
        let dir = tmp("long");
        let s = Secrets::open(&dir, Box::new(MemKey::default()));
        let key = format!("-----BEGIN OPENSSH PRIVATE KEY-----\n{}\n-----END OPENSSH PRIVATE KEY-----\n", "QUJD".repeat(2500));
        let it = s.save(input("deploy key", &key)).unwrap();
        assert_eq!(s.get(&it.id).unwrap().secret, key);
    }

    #[test]
    fn tampering_a_wrong_key_and_a_lost_key_are_all_detected_without_losing_data() {
        let dir = tmp("tamper");
        let key = MemKey::default();
        let s = Secrets::open(&dir, Box::new(key.clone()));
        let it = s.save(input("x", SECRET)).unwrap();
        let path = dir.join(FILE);
        let good = fs::read_to_string(&path).unwrap();

        // flipped data
        let mut v: serde_json::Value = serde_json::from_str(&good).unwrap();
        let d = v["data"].as_str().unwrap().to_string();
        v["data"] = (if d.starts_with('0') { format!("1{}", &d[1..]) } else { format!("0{}", &d[1..]) }).into();
        fs::write(&path, v.to_string()).unwrap();
        assert!(Secrets::open(&dir, Box::new(key.clone())).get(&it.id).unwrap_err().contains("decrypt"));
        fs::write(&path, &good).unwrap();

        // a different key
        let other = MemKey::default();
        other.set(&hex(&[7u8; 32])).unwrap();
        assert!(Secrets::open(&dir, Box::new(other)).get(&it.id).unwrap_err().contains("decrypt"));

        // the key is gone: refuse, and never invent a new key or touch the file
        let lost = MemKey::default();
        let s3 = Secrets::open(&dir, Box::new(lost.clone()));
        assert!(s3.get(&it.id).unwrap_err().contains("missing"));
        assert!(s3.save(input("y", "z")).is_err());
        assert!(lost.get().unwrap().is_none());
        assert_eq!(fs::read_to_string(&path).unwrap(), good);
    }

    #[test]
    fn bad_input_is_refused_and_errors_do_not_leak_values() {
        let dir = tmp("bad");
        let s = Secrets::open(&dir, Box::new(MemKey::default()));
        assert!(s.save(input("  ", "x")).is_err());
        assert!(s.save(input("n", "")).is_err());
        assert!(s.save(input(&"n".repeat(121), "x")).is_err());
        let mut unknown = input("n", SECRET);
        unknown.id = Some("sec_doesnotexist".into());
        assert!(!s.save(unknown).unwrap_err().contains(SECRET));
        assert!(s.list().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp("perm");
        Secrets::open(&dir, Box::new(MemKey::default())).save(input("x", "y")).unwrap();
        assert_eq!(fs::metadata(dir.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn hex_round_trips() {
        assert_eq!(unhex(&hex(&[0, 1, 254, 255])).unwrap(), vec![0, 1, 254, 255]);
        assert!(unhex("abc").is_none() && unhex("zz").is_none());
    }

    /// Talks to the real secure store of this system (Keychain, Credential Manager or Secret Service)
    /// with a throwaway account. Run by hand: `cargo test -p noteforge-app real_key_store -- --ignored`.
    #[test]
    #[ignore]
    fn real_key_store_round_trip() {
        let k = OsKeyStore::with_account(&format!("selftest-{}", std::process::id()));
        assert_eq!(k.get().unwrap(), None);
        k.set("first").unwrap();
        k.set("second").unwrap();
        assert_eq!(k.get().unwrap().as_deref(), Some("second"));
        // (the throwaway account stays in the key bundle: it holds a few bytes and is harmless)
    }
}
