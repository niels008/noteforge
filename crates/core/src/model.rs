//! Documents: notes, notebooks and tags, plus the envelope peers exchange.

use std::collections::BTreeSet;

use crate::clock::Stamp;
use crate::codec::{self, CodecError};
use crate::version::VersionVector;

/// Document ids are prefixed by kind, e.g. `note:laptop-3`.
pub type DocId = String;

/// Where a note sits on the planning board. `None` means the note is not on the board.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Status {
    #[default]
    None,
    Backlog,
    Todo,
    Doing,
    Done,
}

impl Status {
    pub fn to_u8(self) -> u8 {
        self as u8
    }

    pub fn from_u8(v: u8) -> Option<Status> {
        Some(match v {
            0 => Status::None,
            1 => Status::Backlog,
            2 => Status::Todo,
            3 => Status::Doing,
            4 => Status::Done,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Note {
    pub book: Option<DocId>,
    pub title: String,
    /// Markdown source.
    pub body: String,
    pub tags: BTreeSet<DocId>,
    pub pinned: bool,
    pub status: Status,
    /// In the trash: hidden everywhere until restored or deleted for good.
    pub trashed: bool,
}

/// Where a task is in its life. `Done` is the checked state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TaskStatus {
    #[default]
    Todo,
    Doing,
    Waiting,
    Done,
}

impl TaskStatus {
    pub fn to_u8(self) -> u8 {
        self as u8
    }

    pub fn from_u8(v: u8) -> Option<TaskStatus> {
        Some(match v {
            0 => TaskStatus::Todo,
            1 => TaskStatus::Doing,
            2 => TaskStatus::Waiting,
            3 => TaskStatus::Done,
            _ => return None,
        })
    }
}

/// A to-do. Dates are calendar dates (`YYYY-MM-DD`) and times are wall-clock (`HH:MM`) with no time
/// zone, so a task due "Friday 9:00" stays that on every device. Format is checked by the app layer.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Task {
    pub title: String,
    /// Markdown description.
    pub notes: String,
    pub status: TaskStatus,
    /// 0 none, 1 low, 2 medium, 3 high.
    pub priority: u8,
    pub due: Option<String>,
    pub time: Option<String>,
    /// Set for a subtask.
    pub parent: Option<DocId>,
    pub book: Option<DocId>,
    pub tags: BTreeSet<DocId>,
}

/// A calendar event. Without `start` it lasts all day.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Event {
    pub title: String,
    pub notes: String,
    pub date: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub book: Option<DocId>,
    pub tags: BTreeSet<DocId>,
    /// Ticked off by the user (an event that has happened and is dealt with).
    pub done: bool,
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
    Task(Task),
    Event(Event),
}

impl Body {
    /// Same kind with all user content removed. Used for tombstones so deleted text does not linger.
    pub fn blanked(&self) -> Body {
        match self {
            Body::Note(_) => Body::Note(Note::default()),
            Body::Book(_) => Body::Book(Book::default()),
            Body::Tag(_) => Body::Tag(Tag::default()),
            Body::Task(_) => Body::Task(Task::default()),
            Body::Event(_) => Body::Event(Event::default()),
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
