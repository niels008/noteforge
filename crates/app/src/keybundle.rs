//! One keychain item for all of Noteforge's keys and tokens (macOS).
//!
//! macOS asks for permission once per keychain item, and Noteforge keeps about ten (the keys that encrypt the
//! secrets, the data, the database and the vault, the sync key, and the Claude, Jira and Google tokens). That
//! meant ten prompts at every start. Here they live together as one JSON object in a single item, read once
//! and kept in memory, so there is one prompt. Items from earlier versions are moved in the first time they
//! are asked for, and removed from the keychain once the bundle holds them.

use std::collections::BTreeMap;
use std::sync::Mutex;

/// The raw secure store: one value per account.
pub trait Raw: Send + Sync {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn set(&self, account: &str, value: &str) -> Result<(), String>;
    fn delete(&self, account: &str);
}

pub const BUNDLE_ACCOUNT: &str = "bundle";

pub struct Bundle<R: Raw> {
    raw: R,
    cache: Mutex<Option<BTreeMap<String, String>>>,
}

impl<R: Raw> Bundle<R> {
    pub fn new(raw: R) -> Self { Bundle { raw, cache: Mutex::new(None) } }

    fn load(&self, cache: &mut Option<BTreeMap<String, String>>) -> Result<(), String> {
        if cache.is_none() {
            let map = match self.raw.get(BUNDLE_ACCOUNT)? {
                Some(json) => serde_json::from_str(&json).map_err(|_| "the key bundle in the system's secure store cannot be read".to_string())?,
                None => BTreeMap::new(),
            };
            *cache = Some(map);
        }
        Ok(())
    }

    fn save(&self, map: &BTreeMap<String, String>) -> Result<(), String> {
        self.raw.set(BUNDLE_ACCOUNT, &serde_json::to_string(map).map_err(|e| e.to_string())?)
    }

    pub fn get(&self, account: &str) -> Result<Option<String>, String> {
        let mut guard = self.cache.lock().map_err(|_| "keys are unavailable".to_string())?;
        self.load(&mut guard)?;
        let map = guard.as_mut().expect("loaded");
        if let Some(v) = map.get(account) { return Ok(Some(v.clone())); }
        // An item from an earlier version: move it into the bundle, and remove the old one only once that is saved.
        if let Some(v) = self.raw.get(account)? {
            map.insert(account.to_string(), v.clone());
            if self.save(map).is_ok() { self.raw.delete(account); } else { map.remove(account); }
            return Ok(Some(v));
        }
        Ok(None)
    }

    pub fn set(&self, account: &str, value: &str) -> Result<(), String> {
        let mut guard = self.cache.lock().map_err(|_| "keys are unavailable".to_string())?;
        self.load(&mut guard)?;
        let map = guard.as_mut().expect("loaded");
        let before = map.insert(account.to_string(), value.to_string());
        if let Err(e) = self.save(map) {
            match before { Some(b) => { map.insert(account.to_string(), b); } None => { map.remove(account); } }
            return Err(e);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;

    #[derive(Default)]
    struct Fake { items: Mutex<HashMap<String, String>>, reads: Mutex<Vec<String>> }
    impl Raw for Arc<Fake> {
        fn get(&self, a: &str) -> Result<Option<String>, String> { self.reads.lock().unwrap().push(a.into()); Ok(self.items.lock().unwrap().get(a).cloned()) }
        fn set(&self, a: &str, v: &str) -> Result<(), String> { self.items.lock().unwrap().insert(a.into(), v.into()); Ok(()) }
        fn delete(&self, a: &str) { self.items.lock().unwrap().remove(a); }
    }

    #[test]
    fn keys_are_stored_together_and_read_from_one_item() {
        let f = Arc::new(Fake::default());
        let b = Bundle::new(f.clone());
        b.set("data-key", "aa").unwrap();
        b.set("db-key", "bb").unwrap();
        assert_eq!(f.items.lock().unwrap().len(), 1, "one keychain item");
        let again = Bundle::new(f.clone());
        f.reads.lock().unwrap().clear();
        assert_eq!(again.get("data-key").unwrap().as_deref(), Some("aa"));
        assert_eq!(again.get("db-key").unwrap().as_deref(), Some("bb"));
        assert_eq!(f.reads.lock().unwrap().as_slice(), &["bundle".to_string()], "only the bundle is read, once");
    }

    #[test]
    fn old_separate_items_are_moved_in_and_removed() {
        let f = Arc::new(Fake::default());
        f.items.lock().unwrap().insert("jira-api".into(), "token".into());
        let b = Bundle::new(f.clone());
        assert_eq!(b.get("jira-api").unwrap().as_deref(), Some("token"));
        assert!(!f.items.lock().unwrap().contains_key("jira-api"), "the old item is gone");
        let again = Bundle::new(f.clone());
        assert_eq!(again.get("jira-api").unwrap().as_deref(), Some("token"), "now read from the bundle");
        assert_eq!(b.get("missing").unwrap(), None);
    }
}
