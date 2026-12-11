//! SQLite persistence for a [`Replica`].
//!
//! The replica stays the source of truth in memory. The store keeps one row per document (the sealed
//! envelope, so the on-disk format is the sync format), the version vector entries, the pull
//! checkpoints and a few counters. [`Store::save`] writes only documents whose change-feed position is
//! newer than the last save, in a single transaction, so a crash leaves either the old or the new state.
//!
//! Note: payloads are stored unencrypted for now. Sealing them with an AEAD is the end-to-end
//! encryption milestone; until then rely on full-disk encryption (FileVault, BitLocker, LUKS).

use std::collections::HashMap;
use std::fmt;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use noteforge_core::{Envelope, Replica, Stamp, TimeSource, VersionVector};
use rusqlite::{params, Connection, OptionalExtension};

const SCHEMA_VERSION: i64 = 1;

#[derive(Debug)]
pub enum Error {
    Sql(rusqlite::Error),
    Core(noteforge_core::Error),
    /// The database was written by a newer version of the app.
    NewerSchema(i64),
    /// Another Noteforge window or program saved to this database after it was loaded here.
    ChangedElsewhere,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Sql(e) => write!(f, "database error: {e}"),
            Error::Core(e) => write!(f, "{e}"),
            Error::NewerSchema(v) => write!(f, "database schema {v} is newer than this app supports"),
            Error::ChangedElsewhere => write!(f, "the data was changed by another Noteforge window or program since it was loaded; nothing was saved. Close the other one and reopen Noteforge"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Sql(e)
    }
}

impl From<noteforge_core::Error> for Error {
    fn from(e: noteforge_core::Error) -> Self {
        Error::Core(e)
    }
}

pub struct Store {
    conn: Connection,
    /// Highest replica sequence number already on disk.
    saved_seq: u64,
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, Error> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self, Error> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, Error> {
        // WAL keeps readers unblocked and makes each commit a single append.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(Error::NewerSchema(version));
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (
                 key   TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS docs (
                 id      TEXT PRIMARY KEY,
                 seq     INTEGER NOT NULL UNIQUE,
                 wall_ms INTEGER NOT NULL,
                 counter INTEGER NOT NULL,
                 device  TEXT NOT NULL,
                 deleted INTEGER NOT NULL,
                 payload BLOB NOT NULL
             );
             CREATE TABLE IF NOT EXISTS doc_vv (
                 doc_id  TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
                 device  TEXT NOT NULL,
                 counter INTEGER NOT NULL,
                 PRIMARY KEY (doc_id, device)
             );
             CREATE TABLE IF NOT EXISTS checkpoints (
                 peer TEXT PRIMARY KEY,
                 seq  INTEGER NOT NULL
             );",
        )?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        Ok(Self { conn, saved_seq: 0 })
    }

    /// Load this device's replica, or create an empty one the first time. The device id is generated
    /// once and kept in the database; it must never change, because ids and version vectors embed it.
    pub fn open_replica(&mut self, time: Box<dyn TimeSource>) -> Result<Replica, Error> {
        let device = match self.meta("device")? {
            Some(d) => d,
            None => {
                let d = new_device_id();
                self.set_meta("device", &d)?;
                d
            }
        };
        // The counter must never be behind the positions already stored. (An older version could let two
        // running copies of the app write to one database and leave it that way.)
        let newest: i64 = self.conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM docs", [], |r| r.get(0))?;
        let seq = self.meta_u64("seq")?.unwrap_or(0).max(newest as u64);
        let next_id = self.meta_u64("next_id")?.unwrap_or(0);

        let mut checkpoints = HashMap::new();
        let mut stmt = self.conn.prepare("SELECT peer, seq FROM checkpoints")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
            let (peer, at) = row?;
            checkpoints.insert(peer, at as u64);
        }
        drop(stmt);

        let mut vvs: HashMap<String, Vec<(String, u64)>> = HashMap::new();
        let mut stmt = self.conn.prepare("SELECT doc_id, device, counter FROM doc_vv")?;
        for row in stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
        })? {
            let (doc, dev, n) = row?;
            vvs.entry(doc).or_default().push((dev, n as u64));
        }
        drop(stmt);

        let mut docs = Vec::new();
        let mut stmt = self
            .conn
            .prepare("SELECT id, seq, wall_ms, counter, device, deleted, payload FROM docs")?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, bool>(5)?,
                r.get::<_, Vec<u8>>(6)?,
            ))
        })? {
            let (id, at, wall_ms, counter, dev, deleted, payload) = row?;
            let vv = VersionVector::from_entries(vvs.remove(&id).unwrap_or_default());
            docs.push((
                at as u64,
                Envelope {
                    id,
                    vv,
                    stamp: Stamp { wall_ms: wall_ms as u64, counter: counter as u32, device: dev },
                    deleted,
                    payload,
                },
            ));
        }
        drop(stmt);

        let replica = Replica::restore(device, time, seq, next_id, checkpoints, docs)?;
        self.saved_seq = replica.seq();
        Ok(replica)
    }

    /// Persist everything that changed since the last save. Cheap to call after every edit.
    pub fn save(&mut self, replica: &Replica) -> Result<(), Error> {
        let changed = replica.changed_since(self.saved_seq);
        // Immediate: take the write lock now, so the check below and the writes cannot interleave with another process.
        let tx = self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let on_disk: Option<String> = tx.query_row("SELECT value FROM meta WHERE key = 'seq'", [], |r| r.get(0)).optional()?;
        if on_disk.and_then(|v| v.parse::<u64>().ok()).unwrap_or(0) > self.saved_seq {
            return Err(Error::ChangedElsewhere); // dropping `tx` rolls back; we never overwrite what the other copy saved
        }
        for (seq, env) in &changed {
            tx.execute(
                "INSERT INTO docs (id, seq, wall_ms, counter, device, deleted, payload)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                     seq = excluded.seq, wall_ms = excluded.wall_ms, counter = excluded.counter,
                     device = excluded.device, deleted = excluded.deleted, payload = excluded.payload",
                params![
                    env.id,
                    *seq as i64,
                    env.stamp.wall_ms as i64,
                    env.stamp.counter as i64,
                    env.stamp.device,
                    env.deleted,
                    env.payload
                ],
            )?;
            tx.execute("DELETE FROM doc_vv WHERE doc_id = ?1", [&env.id])?;
            for (device, n) in env.vv.iter() {
                tx.execute(
                    "INSERT INTO doc_vv (doc_id, device, counter) VALUES (?1, ?2, ?3)",
                    params![env.id, device, n as i64],
                )?;
            }
        }
        for (peer, at) in replica.checkpoints() {
            tx.execute(
                "INSERT INTO checkpoints (peer, seq) VALUES (?1, ?2)
                 ON CONFLICT(peer) DO UPDATE SET seq = excluded.seq",
                params![peer, *at as i64],
            )?;
        }
        for (key, value) in [("seq", replica.seq()), ("next_id", replica.next_id())] {
            tx.execute(
                "INSERT INTO meta (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value.to_string()],
            )?;
        }
        tx.commit()?;
        self.saved_seq = replica.seq();
        Ok(())
    }

    fn meta(&self, key: &str) -> Result<Option<String>, Error> {
        Ok(self
            .conn
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    fn meta_u64(&self, key: &str) -> Result<Option<u64>, Error> {
        Ok(self.meta(key)?.and_then(|v| v.parse().ok()))
    }

    fn set_meta(&self, key: &str, value: &str) -> Result<(), Error> {
        self.conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }
}

/// A short random-looking id, unique per installation. Not a secret.
fn new_device_id() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut h = RandomState::new().build_hasher();
    h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.write_u32(std::process::id());
    format!("dev-{:08x}", h.finish() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use noteforge_core::{sync, ManualTime, SystemTimeSource};

    fn temp_db(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("noteforge-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("notes.db")
    }

    #[test]
    fn notes_survive_closing_and_reopening() {
        let path = temp_db("reopen");
        let id;
        let device;
        {
            let mut store = Store::open(&path).unwrap();
            let mut r = store.open_replica(Box::new(SystemTimeSource)).unwrap();
            id = r.create_note("Trip", "flights");
            r.update_note(&id, |n| n.body = "flights, hotel".into()).unwrap();
            let gone = r.create_note("Old", "x");
            r.delete(&gone).unwrap();
            store.save(&r).unwrap();
            device = r.device().to_string();
        }
        let mut store = Store::open(&path).unwrap();
        let r = store.open_replica(Box::new(SystemTimeSource)).unwrap();
        assert_eq!(r.device(), device);
        assert_eq!(r.note(&id).unwrap().body, "flights, hotel");
        assert_eq!(r.notes().len(), 1);
        assert_eq!(r.docs().filter(|d| d.deleted).count(), 1);
    }

    #[test]
    fn incremental_saves_and_checkpoints_persist() {
        let path = temp_db("incremental");
        let time = ManualTime::new(1_000);
        let mut phone = Replica::new("phone", Box::new(time.clone()));
        let mut store = Store::open(&path).unwrap();
        let mut r = store.open_replica(Box::new(time.clone())).unwrap();

        let a = r.create_note("a", "1");
        store.save(&r).unwrap();
        let b = r.create_note("b", "2");
        r.update_note(&a, |n| n.body = "1!".into()).unwrap();
        store.save(&r).unwrap();
        phone.create_note("from phone", "");
        sync(&mut r, &mut phone).unwrap();
        store.save(&r).unwrap();
        drop(store);

        let mut store = Store::open(&path).unwrap();
        let mut r = store.open_replica(Box::new(time)).unwrap();
        assert_eq!(r.note(&a).unwrap().body, "1!");
        assert_eq!(r.note(&b).unwrap().body, "2");
        assert_eq!(r.notes().len(), 3);
        // Checkpoint came back: syncing again applies nothing.
        let (report, _) = sync(&mut r, &mut phone).unwrap();
        assert_eq!(report.applied, 0);
        // And ids continue instead of colliding.
        let c = r.create_note("c", "");
        assert!(r.notes().iter().filter(|(id, _)| *id == c).count() == 1);
    }

    #[test]
    fn a_counter_left_behind_by_two_running_copies_is_repaired_on_open() {
        let path = temp_db("heal");
        {
            let mut store = Store::open(&path).unwrap();
            let mut r = store.open_replica(Box::new(SystemTimeSource)).unwrap();
            for i in 0..4 { r.create_note(&format!("n{i}"), ""); }
            store.save(&r).unwrap();
        }
        Connection::open(&path).unwrap().execute("UPDATE meta SET value = '1' WHERE key = 'seq'", []).unwrap();
        let mut store = Store::open(&path).unwrap();
        let mut r = store.open_replica(Box::new(SystemTimeSource)).unwrap();
        assert_eq!(r.notes().len(), 4);
        r.create_note("after", "");
        store.save(&r).unwrap(); // used to fail with "UNIQUE constraint failed: docs.seq"
    }

    #[test]
    fn a_second_copy_cannot_overwrite_what_the_first_saved() {
        let path = temp_db("two-copies");
        let mut a = Store::open(&path).unwrap();
        let mut b = Store::open(&path).unwrap();
        let mut ra = a.open_replica(Box::new(SystemTimeSource)).unwrap();
        let mut rb = b.open_replica(Box::new(SystemTimeSource)).unwrap();
        ra.create_note("from a", "");
        a.save(&ra).unwrap();
        rb.create_note("from b", "");
        assert!(matches!(b.save(&rb), Err(Error::ChangedElsewhere)));
        // What a saved is intact.
        let mut c = Store::open(&path).unwrap();
        assert_eq!(c.open_replica(Box::new(SystemTimeSource)).unwrap().notes().len(), 1);
    }

    #[test]
    fn refuses_a_database_from_a_newer_app() {
        let path = temp_db("newer");
        {
            let conn = Connection::open(&path).unwrap();
            conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1).unwrap();
        }
        assert!(matches!(Store::open(&path), Err(Error::NewerSchema(_))));
    }
}
