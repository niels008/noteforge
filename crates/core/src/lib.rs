//! noteforge-core: the storage-agnostic heart of a local-first Markdown note app.
//!
//! Layers, bottom to top:
//! - [`version`]: version vectors (causal ordering of document edits)
//! - [`clock`]: hybrid logical clock stamps (deterministic last-writer-wins tie-break)
//! - [`model`]: notes, notebooks, tags, and the [`model::Envelope`] that peers exchange
//! - [`codec`]: binary encoding of a document body (the future encryption boundary)
//! - [`replica`]: one device's database, its change feed, pull sync and conflict handling

pub mod clock;
pub mod codec;
pub mod model;
pub mod replica;
pub mod version;

pub use clock::{Clock, ManualTime, Stamp, SystemTimeSource, TimeSource};
pub use model::{Body, Book, Doc, DocId, Envelope, Event, Note, Status, Tag, Task, TaskStatus};
pub use replica::{sync, ApplyOutcome, ChangeBatch, Error, Peer, Replica, SyncReport};
pub use version::{Causality, VersionVector};
