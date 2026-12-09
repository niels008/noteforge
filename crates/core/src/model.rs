//! Documents: notes, notebooks and tags, plus the envelope peers exchange.

use std::collections::BTreeSet;

use crate::clock::Stamp;
use crate::codec::{self, CodecError};
use crate::version::VersionVector;

/// Document ids are prefixed by kind, e.g. `note:laptop-3`.
pub type DocId = String;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Note {
    pub book: Option<DocId>,
    pub title: String,
    /// Markdown source.
    pub body: String,
    pub tags: BTreeSet<DocId>,
    pub pinned: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Book {
    pub name: String,
    pub parent: Option<DocId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Tag {
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    Note(Note),
    Book(Book),
    Tag(Tag),
}

impl Body {
    /// Same kind with all user content removed. Used for tombstones so deleted text does not linger.
    pub fn blanked(&self) -> Body {
        match self {
            Body::Note(_) => Body::Note(Note::default()),
            Body::Book(_) => Body::Book(Book::default()),
            Body::Tag(_) => Body::Tag(Tag::default()),
        }
    }
}

/// One document as a replica stores it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Doc {
    pub id: DocId,
    pub vv: VersionVector,
    pub stamp: Stamp,
    pub deleted: bool,
    pub body: Body,
}

/// What travels between peers: sync metadata in the clear, content as opaque bytes.
///
/// The payload is the only part a server never needs to read. Replacing `codec::encode_body` with
/// "encode, then AEAD-encrypt" is how end-to-end encryption plugs in without touching sync logic.
/// The header (id, version vector, stamp, deleted flag) stays readable so a server can order and
/// relay changes; that is metadata leakage a real design must document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub id: DocId,
    pub vv: VersionVector,
    pub stamp: Stamp,
    pub deleted: bool,
    pub payload: Vec<u8>,
}

impl Doc {
    pub fn seal(&self) -> Envelope {
        Envelope {
            id: self.id.clone(),
            vv: self.vv.clone(),
            stamp: self.stamp.clone(),
            deleted: self.deleted,
            payload: codec::encode_body(&self.body),
        }
    }

    pub fn open(envelope: Envelope) -> Result<Doc, CodecError> {
        let body = codec::decode_body(&envelope.payload)?;
        Ok(Doc {
            id: envelope.id,
            vv: envelope.vv,
            stamp: envelope.stamp,
            deleted: envelope.deleted,
            body,
        })
    }
}
