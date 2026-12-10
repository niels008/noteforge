//! A replica is one device's copy of the note database.
//!
//! Sync is pull-based and idempotent: a replica asks a [`Peer`] for everything that changed after a
//! checkpoint and folds each [`Envelope`] in with [`Replica::apply_remote`]. Two edits that did not
//! see each other (concurrent version vectors) are resolved deterministically: the edit with the
//! larger [`Stamp`] wins, and for notes the losing text is preserved as a separate "conflict" note.
//! Because the winner and the conflict copy's id depend only on the two inputs, every replica makes
//! the same choice and they converge without coordination.

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::ops::Bound::{Excluded, Unbounded};

use crate::clock::{Clock, TimeSource};
use crate::codec::CodecError;
use crate::model::{Body, Book, Doc, DocId, Envelope, Event, Note, Tag, Task};
use crate::version::Causality;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    NotFound(DocId),
    WrongKind(DocId),
    Codec(CodecError),
    /// Persisted state is inconsistent (duplicate feed positions, positions beyond `seq`, ...).
    CorruptState(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::NotFound(id) => write!(f, "no live document {id}"),
            Error::WrongKind(id) => write!(f, "document {id} is not a note"),
            Error::Codec(e) => write!(f, "bad payload: {e}"),
            Error::CorruptState(why) => write!(f, "corrupt stored state: {why}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<CodecError> for Error {
    fn from(e: CodecError) -> Self {
        Error::Codec(e)
    }
}

/// Changes a peer returns, plus the sequence number to resume from next time.
#[derive(Debug, Clone)]
pub struct ChangeBatch {
    pub envelopes: Vec<Envelope>,
    pub last_seq: u64,
}

/// Anything a replica can pull from: another in-process replica today, an HTTP client tomorrow.
/// `peer_id` must be unique and stable; it keys the pull checkpoint.
pub trait Peer {
    fn peer_id(&self) -> &str;
    fn changes_since(&self, since: u64) -> ChangeBatch;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApplyOutcome {
    /// The remote version was newer (or new) and replaced ours.
    Applied,
    /// We already had this version or a newer one.
    Ignored,
    /// Concurrent edits were merged; `copy` is the id of the preserved losing text, if any.
    Conflict { copy: Option<DocId> },
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncReport {
    pub received: usize,
    /// Documents that changed locally (includes resolved conflicts).
    pub applied: usize,
    pub ignored: usize,
    /// `(document, conflict copy)` for each conflict resolved during this pull.
    pub conflicts: Vec<(DocId, Option<DocId>)>,
}

pub struct Replica {
    device: String,
    clock: Clock,
    docs: BTreeMap<DocId, Doc>,
    /// Monotonic count of local writes (own edits and applied remote changes).
    seq: u64,
    /// Change feed: seq -> doc. Each doc appears once, at its latest seq.
    feed: BTreeMap<u64, DocId>,
    feed_pos: HashMap<DocId, u64>,
    /// Last peer seq we have fully pulled, per peer.
    checkpoints: HashMap<String, u64>,
    next_id: u64,
}

impl Replica {
    pub fn new(device: impl Into<String>, time: Box<dyn TimeSource>) -> Self {
        let device = device.into();
        Self {
            clock: Clock::new(device.clone(), time),
            device,
            docs: BTreeMap::new(),
            seq: 0,
            feed: BTreeMap::new(),
            feed_pos: HashMap::new(),
            checkpoints: HashMap::new(),
            next_id: 0,
        }
    }

    pub fn device(&self) -> &str {
        &self.device
    }

    pub fn seq(&self) -> u64 {
        self.seq
    }

    // ---- persistence seams --------------------------------------------------------------------

    /// Next number used in generated ids. Persist it so ids are never reused after a restart.
    pub fn next_id(&self) -> u64 {
        self.next_id
    }

    /// Last fully pulled sequence number per peer. Persist it so sync resumes instead of restarting.
    pub fn checkpoints(&self) -> &HashMap<String, u64> {
        &self.checkpoints
    }

    /// Documents written after local sequence `since`, with the sequence each was written at.
    /// A store calls this with the last sequence it saved to persist only what changed.
    pub fn changed_since(&self, since: u64) -> Vec<(u64, Envelope)> {
        self.feed
            .range((Excluded(since), Unbounded))
            .filter_map(|(seq, id)| self.docs.get(id).map(|d| (*seq, d.seal())))
            .collect()
    }

    /// Rebuild a replica from persisted state. Rejects state that cannot have come from this type.
    pub fn restore(
        device: impl Into<String>,
        time: Box<dyn TimeSource>,
        seq: u64,
        next_id: u64,
        checkpoints: HashMap<String, u64>,
        docs: Vec<(u64, Envelope)>,
    ) -> Result<Self, Error> {
        let mut replica = Replica::new(device, time);
        replica.seq = seq;
        replica.next_id = next_id;
        replica.checkpoints = checkpoints;
        for (at, envelope) in docs {
            if at == 0 || at > seq {
                return Err(Error::CorruptState(format!(
                    "{} has feed position {at}, outside 1..={seq}",
                    envelope.id
                )));
            }
            let doc = Doc::open(envelope)?;
            if replica.feed.insert(at, doc.id.clone()).is_some() {
                return Err(Error::CorruptState(format!("feed position {at} used twice")));
            }
            if replica.feed_pos.insert(doc.id.clone(), at).is_some() {
                return Err(Error::CorruptState(format!("{} stored twice", doc.id)));
            }
            // Never issue a stamp that sorts before one already written.
            replica.clock.observe(&doc.stamp);
            replica.docs.insert(doc.id.clone(), doc);
        }
        Ok(replica)
    }

    // ---- local writes -------------------------------------------------------------------------

    pub fn create_note(&mut self, title: &str, body: &str) -> DocId {
        let id = self.fresh_id("note");
        let note = Note {
            title: title.to_string(),
            body: body.to_string(),
            ..Note::default()
        };
        self.write_local(id.clone(), Body::Note(note), false);
        id
    }

    pub fn create_book(&mut self, name: &str, parent: Option<&str>) -> DocId {
        let id = self.fresh_id("book");
        let book = Book {
            name: name.to_string(),
            parent: parent.map(str::to_string),
        };
        self.write_local(id.clone(), Body::Book(book), false);
        id
    }

    pub fn create_tag(&mut self, name: &str) -> DocId {
        let id = self.fresh_id("tag");
        let tag = Tag {
            name: name.to_string(),
            color: None,
        };
        self.write_local(id.clone(), Body::Tag(tag), false);
        id
    }

    pub fn update_note(&mut self, id: &str, edit: impl FnOnce(&mut Note)) -> Result<(), Error> {
        let mut note = match &self.live(id)?.body {
            Body::Note(n) => n.clone(),
            _ => return Err(Error::WrongKind(id.to_string())),
        };
        edit(&mut note);
        self.write_local(id.to_string(), Body::Note(note), false);
        Ok(())
    }

    pub fn update_book(&mut self, id: &str, edit: impl FnOnce(&mut Book)) -> Result<(), Error> {
        let mut book = match &self.live(id)?.body {
            Body::Book(b) => b.clone(),
            _ => return Err(Error::WrongKind(id.to_string())),
        };
        edit(&mut book);
        self.write_local(id.to_string(), Body::Book(book), false);
        Ok(())
    }

    pub fn update_tag(&mut self, id: &str, edit: impl FnOnce(&mut Tag)) -> Result<(), Error> {
        let mut tag = match &self.live(id)?.body {
            Body::Tag(t) => t.clone(),
            _ => return Err(Error::WrongKind(id.to_string())),
        };
        edit(&mut tag);
        self.write_local(id.to_string(), Body::Tag(tag), false);
        Ok(())
    }

    pub fn create_task(&mut self, task: Task) -> DocId {
        let id = self.fresh_id("task");
        self.write_local(id.clone(), Body::Task(task), false);
        id
    }

    pub fn create_event(&mut self, event: Event) -> DocId {
        let id = self.fresh_id("event");
        self.write_local(id.clone(), Body::Event(event), false);
        id
    }

    pub fn update_task(&mut self, id: &str, edit: impl FnOnce(&mut Task)) -> Result<(), Error> {
        let mut task = match &self.live(id)?.body {
            Body::Task(t) => t.clone(),
            _ => return Err(Error::WrongKind(id.to_string())),
        };
        edit(&mut task);
        self.write_local(id.to_string(), Body::Task(task), false);
        Ok(())
    }

    pub fn update_event(&mut self, id: &str, edit: impl FnOnce(&mut Event)) -> Result<(), Error> {
        let mut event = match &self.live(id)?.body {
            Body::Event(e) => e.clone(),
            _ => return Err(Error::WrongKind(id.to_string())),
        };
        edit(&mut event);
        self.write_local(id.to_string(), Body::Event(event), false);
        Ok(())
    }

    /// Delete any document. Leaves a tombstone with its content blanked so the deletion syncs.
    pub fn delete(&mut self, id: &str) -> Result<(), Error> {
        let blank = self.live(id)?.body.blanked();
        self.write_local(id.to_string(), blank, true);
        Ok(())
    }

    // ---- reads --------------------------------------------------------------------------------

    /// Any document, including tombstones.
    pub fn get(&self, id: &str) -> Option<&Doc> {
        self.docs.get(id)
    }

    pub fn note(&self, id: &str) -> Option<&Note> {
        match self.docs.get(id) {
            Some(Doc {
                deleted: false,
                body: Body::Note(n),
                ..
            }) => Some(n),
            _ => None,
        }
    }

    /// Live notes, most recently edited first.
    pub fn notes(&self) -> Vec<(&str, &Note)> {
        let mut live: Vec<(&Doc, &Note)> = self
            .docs
            .values()
            .filter_map(|d| match (&d.body, d.deleted) {
                (Body::Note(n), false) => Some((d, n)),
                _ => None,
            })
            .collect();
        live.sort_by(|a, b| b.0.stamp.cmp(&a.0.stamp));
        live.into_iter().map(|(d, n)| (d.id.as_str(), n)).collect()
    }

    /// Live tasks, in no particular order.
    pub fn tasks(&self) -> Vec<(&str, &Task)> {
        self.docs
            .values()
            .filter_map(|d| match (&d.body, d.deleted) {
                (Body::Task(t), false) => Some((d.id.as_str(), t)),
                _ => None,
            })
            .collect()
    }

    /// Live events, in no particular order.
    pub fn events(&self) -> Vec<(&str, &Event)> {
        self.docs
            .values()
            .filter_map(|d| match (&d.body, d.deleted) {
                (Body::Event(e), false) => Some((d.id.as_str(), e)),
                _ => None,
            })
            .collect()
    }

    /// Live notebooks, in no particular order.
    pub fn books(&self) -> Vec<(&str, &Book)> {
        self.docs
            .values()
            .filter_map(|d| match (&d.body, d.deleted) {
                (Body::Book(b), false) => Some((d.id.as_str(), b)),
                _ => None,
            })
            .collect()
    }

    /// Live tags, in no particular order.
    pub fn tags(&self) -> Vec<(&str, &Tag)> {
        self.docs
            .values()
            .filter_map(|d| match (&d.body, d.deleted) {
                (Body::Tag(t), false) => Some((d.id.as_str(), t)),
                _ => None,
            })
            .collect()
    }

    /// Case-insensitive substring search over titles and bodies.
    pub fn search(&self, query: &str) -> Vec<(&str, &Note)> {
        let needle = query.to_lowercase();
        self.notes()
            .into_iter()
            .filter(|(_, n)| {
                n.title.to_lowercase().contains(&needle) || n.body.to_lowercase().contains(&needle)
            })
            .collect()
    }

    pub fn docs(&self) -> impl Iterator<Item = &Doc> {
        self.docs.values()
    }

    // ---- sync ---------------------------------------------------------------------------------

    /// Fold one remote document version into this replica.
    pub fn apply_remote(&mut self, envelope: Envelope) -> Result<ApplyOutcome, Error> {
        let remote = Doc::open(envelope)?;
        self.clock.observe(&remote.stamp);
        let Some(local) = self.docs.get(&remote.id).cloned() else {
            self.commit(remote);
            return Ok(ApplyOutcome::Applied);
        };
        match local.vv.compare(&remote.vv) {
            Causality::Equal | Causality::After => Ok(ApplyOutcome::Ignored),
            Causality::Before => {
                self.commit(remote);
                Ok(ApplyOutcome::Applied)
            }
            Causality::Concurrent => Ok(self.resolve(local, remote)),
        }
    }

    /// Pull everything `peer` changed since our last checkpoint for it.
    pub fn pull_from(&mut self, peer: &impl Peer) -> Result<SyncReport, Error> {
        let since = self.checkpoints.get(peer.peer_id()).copied().unwrap_or(0);
        let batch = peer.changes_since(since);
        let mut report = SyncReport::default();
        for envelope in batch.envelopes {
            report.received += 1;
            let id = envelope.id.clone();
            match self.apply_remote(envelope)? {
                ApplyOutcome::Applied => report.applied += 1,
                ApplyOutcome::Ignored => report.ignored += 1,
                ApplyOutcome::Conflict { copy } => {
                    report.applied += 1;
                    report.conflicts.push((id, copy));
                }
            }
        }
        self.checkpoints
            .insert(peer.peer_id().to_string(), batch.last_seq);
        Ok(report)
    }

    // ---- internals ----------------------------------------------------------------------------

    fn live(&self, id: &str) -> Result<&Doc, Error> {
        match self.docs.get(id) {
            Some(doc) if !doc.deleted => Ok(doc),
            _ => Err(Error::NotFound(id.to_string())),
        }
    }

    fn fresh_id(&mut self, kind: &str) -> DocId {
        self.next_id += 1;
        format!("{kind}:{}-{}", self.device, self.next_id)
    }

    fn write_local(&mut self, id: DocId, body: Body, deleted: bool) {
        let stamp = self.clock.tick();
        let mut vv = self.docs.get(&id).map(|d| d.vv.clone()).unwrap_or_default();
        vv.bump(&self.device);
        self.commit(Doc {
            id,
            vv,
            stamp,
            deleted,
            body,
        });
    }

    fn commit(&mut self, doc: Doc) {
        self.seq += 1;
        if let Some(old) = self.feed_pos.insert(doc.id.clone(), self.seq) {
            self.feed.remove(&old);
        }
        self.feed.insert(self.seq, doc.id.clone());
        self.docs.insert(doc.id.clone(), doc);
    }

    fn resolve(&mut self, local: Doc, remote: Doc) -> ApplyOutcome {
        let merged = local.vv.join(&remote.vv);
        // Larger stamp wins; on an exact tie keep local (both sides are the same device then).
        let (winner, loser) = if remote.stamp > local.stamp {
            (remote, local)
        } else {
            (local, remote)
        };
        let copy = conflict_copy(&winner, &loser);
        let mut resolved = winner;
        resolved.vv = merged;
        self.commit(resolved);
        let copy_id = copy.as_ref().map(|c| c.id.clone());
        if let Some(copy) = copy {
            if !self.docs.contains_key(&copy.id) {
                self.commit(copy);
            }
        }
        ApplyOutcome::Conflict { copy: copy_id }
    }
}

/// Preserve the losing edit of a note as its own note. The id and contents are derived only from the
/// loser, so every replica that resolves this conflict creates the identical copy.
fn conflict_copy(winner: &Doc, loser: &Doc) -> Option<Doc> {
    if loser.deleted {
        return None;
    }
    let Body::Note(lost) = &loser.body else {
        return None;
    };
    if let (false, Body::Note(won)) = (winner.deleted, &winner.body) {
        if won.title == lost.title && won.body == lost.body {
            return None;
        }
    }
    let mut note = lost.clone();
    note.title = format!("{} (conflict from {})", lost.title, loser.stamp.device);
    Some(Doc {
        id: format!(
            "{}~c{}.{}.{}",
            loser.id, loser.stamp.wall_ms, loser.stamp.counter, loser.stamp.device
        ),
        vv: loser.vv.clone(),
        stamp: loser.stamp.clone(),
        deleted: false,
        body: Body::Note(note),
    })
}

impl Peer for Replica {
    fn peer_id(&self) -> &str {
        &self.device
    }

    fn changes_since(&self, since: u64) -> ChangeBatch {
        let envelopes = self
            .feed
            .range((Excluded(since), Unbounded))
            .filter_map(|(_, id)| self.docs.get(id))
            .map(Doc::seal)
            .collect();
        ChangeBatch {
            envelopes,
            last_seq: self.seq,
        }
    }
}

/// Two-way sync between two replicas in the same process.
pub fn sync(a: &mut Replica, b: &mut Replica) -> Result<(SyncReport, SyncReport), Error> {
    let a_pulled = a.pull_from(&*b)?;
    let b_pulled = b.pull_from(&*a)?;
    Ok((a_pulled, b_pulled))
}
