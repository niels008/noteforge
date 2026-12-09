//! Compact binary encoding of a document [`Body`].
//!
//! Layout: a header, one kind byte, then length-prefixed (u32 little-endian) UTF-8 strings. Optional
//! strings carry a presence byte; sets carry an element count. Decoding never trusts lengths: every
//! read is bounds-checked and nothing is pre-allocated from an untrusted count.
//!
//! # Versions
//!
//! - **v1 (legacy, no header):** the payload starts directly with the kind byte (1, 2 or 3). Still
//!   decoded so data written before versioning keeps working. Never written any more.
//! - **v2+:** the payload starts with [`MARKER`] (`0`, which was never a valid kind), then a version
//!   byte, then the kind byte and fields.
//!
//! To change the layout: bump [`FORMAT_VERSION`], keep decoding every older version, and add a test
//! that decodes golden bytes of the old version. An unknown (newer) version is rejected with
//! [`CodecError::UnsupportedVersion`] rather than guessed at.

use std::collections::BTreeSet;
use std::fmt;

use crate::model::{Body, Book, Note, Tag};

/// First byte of every payload written by this version of the codec (legacy payloads start with a kind).
const MARKER: u8 = 0;
/// Layout version written by [`encode_body`].
pub const FORMAT_VERSION: u8 = 2;

const KIND_NOTE: u8 = 1;
const KIND_BOOK: u8 = 2;
const KIND_TAG: u8 = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodecError {
    Truncated,
    BadUtf8,
    BadKind(u8),
    /// Written by a newer version of the app than this one understands.
    UnsupportedVersion(u8),
    TrailingBytes,
}

impl fmt::Display for CodecError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CodecError::Truncated => write!(f, "payload ended unexpectedly"),
            CodecError::BadUtf8 => write!(f, "payload contains invalid UTF-8"),
            CodecError::BadKind(k) => write!(f, "unknown document kind {k}"),
            CodecError::UnsupportedVersion(v) => {
                write!(f, "document format version {v} is newer than this app supports")
            }
            CodecError::TrailingBytes => write!(f, "unexpected bytes after document"),
        }
    }
}

impl std::error::Error for CodecError {}

struct Writer(Vec<u8>);

impl Writer {
    fn u8(&mut self, v: u8) {
        self.0.push(v);
    }

    fn len(&mut self, n: usize) {
        let n = u32::try_from(n).expect("field longer than 4 GiB");
        self.0.extend_from_slice(&n.to_le_bytes());
    }

    fn str(&mut self, s: &str) {
        self.len(s.len());
        self.0.extend_from_slice(s.as_bytes());
    }

    fn opt(&mut self, s: &Option<String>) {
        match s {
            Some(v) => {
                self.u8(1);
                self.str(v);
            }
            None => self.u8(0),
        }
    }

    fn set(&mut self, s: &BTreeSet<String>) {
        self.len(s.len());
        for item in s {
            self.str(item);
        }
    }
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], CodecError> {
        let end = self.pos.checked_add(n).ok_or(CodecError::Truncated)?;
        let slice = self.buf.get(self.pos..end).ok_or(CodecError::Truncated)?;
        self.pos = end;
        Ok(slice)
    }

    fn u8(&mut self) -> Result<u8, CodecError> {
        Ok(self.take(1)?[0])
    }

    fn len(&mut self) -> Result<usize, CodecError> {
        let bytes: [u8; 4] = self
            .take(4)?
            .try_into()
            .map_err(|_| CodecError::Truncated)?;
        Ok(u32::from_le_bytes(bytes) as usize)
    }

    fn str(&mut self) -> Result<String, CodecError> {
        let n = self.len()?;
        let bytes = self.take(n)?;
        String::from_utf8(bytes.to_vec()).map_err(|_| CodecError::BadUtf8)
    }

    fn opt(&mut self) -> Result<Option<String>, CodecError> {
        match self.u8()? {
            0 => Ok(None),
            _ => Ok(Some(self.str()?)),
        }
    }

    fn set(&mut self) -> Result<BTreeSet<String>, CodecError> {
        let count = self.len()?;
        let mut out = BTreeSet::new();
        for _ in 0..count {
            out.insert(self.str()?);
        }
        Ok(out)
    }
}

pub fn encode_body(body: &Body) -> Vec<u8> {
    let mut w = Writer(Vec::new());
    w.u8(MARKER);
    w.u8(FORMAT_VERSION);
    match body {
        Body::Note(n) => {
            w.u8(KIND_NOTE);
            w.opt(&n.book);
            w.str(&n.title);
            w.str(&n.body);
            w.set(&n.tags);
            w.u8(n.pinned as u8);
        }
        Body::Book(b) => {
            w.u8(KIND_BOOK);
            w.str(&b.name);
            w.opt(&b.parent);
        }
        Body::Tag(t) => {
            w.u8(KIND_TAG);
            w.str(&t.name);
            w.opt(&t.color);
        }
    }
    w.0
}

pub fn decode_body(bytes: &[u8]) -> Result<Body, CodecError> {
    let mut r = Reader { buf: bytes, pos: 0 };
    let kind = match r.u8()? {
        MARKER => match r.u8()? {
            FORMAT_VERSION => r.u8()?,
            other => return Err(CodecError::UnsupportedVersion(other)),
        },
        legacy_kind => legacy_kind, // v1: no header, the first byte is the kind
    };
    let body = match kind {
        KIND_NOTE => Body::Note(Note {
            book: r.opt()?,
            title: r.str()?,
            body: r.str()?,
            tags: r.set()?,
            pinned: r.u8()? != 0,
        }),
        KIND_BOOK => Body::Book(Book {
            name: r.str()?,
            parent: r.opt()?,
        }),
        KIND_TAG => Body::Tag(Tag {
            name: r.str()?,
            color: r.opt()?,
        }),
        other => return Err(CodecError::BadKind(other)),
    };
    if r.pos != bytes.len() {
        return Err(CodecError::TrailingBytes);
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_note() -> Body {
        Body::Note(Note {
            book: Some("book:laptop-1".into()),
            title: "Rust ideas \u{1F980}".into(),
            body: "# Heading\n\n- [ ] ship it\n".into(),
            tags: ["tag:a".to_string(), "tag:b".to_string()]
                .into_iter()
                .collect(),
            pinned: true,
        })
    }

    #[test]
    fn roundtrips_every_kind() {
        let bodies = [
            sample_note(),
            Body::Note(Note::default()),
            Body::Book(Book {
                name: "Work".into(),
                parent: Some("book:x".into()),
            }),
            Body::Tag(Tag {
                name: "urgent".into(),
                color: None,
            }),
        ];
        for body in bodies {
            assert_eq!(decode_body(&encode_body(&body)).unwrap(), body);
        }
    }

    #[test]
    fn new_payloads_carry_a_version_header() {
        let bytes = encode_body(&Body::Tag(Tag::default()));
        assert_eq!(&bytes[..3], &[MARKER, FORMAT_VERSION, KIND_TAG]);
    }

    #[test]
    fn legacy_v1_payloads_still_decode() {
        // Golden bytes from before versioning: kind, then fields, no header.
        let tag = [KIND_TAG, 2, 0, 0, 0, b'h', b'i', 0];
        assert_eq!(
            decode_body(&tag).unwrap(),
            Body::Tag(Tag { name: "hi".into(), color: None })
        );
        let note = [
            KIND_NOTE, 0, // no book
            1, 0, 0, 0, b'T', // title "T"
            1, 0, 0, 0, b'B', // body "B"
            0, 0, 0, 0, // no tags
            1, // pinned
        ];
        assert_eq!(
            decode_body(&note).unwrap(),
            Body::Note(Note {
                book: None,
                title: "T".into(),
                body: "B".into(),
                tags: BTreeSet::new(),
                pinned: true,
            })
        );
    }

    #[test]
    fn newer_versions_are_rejected_explicitly() {
        let future = [MARKER, FORMAT_VERSION + 1, KIND_TAG, 0, 0, 0, 0, 0];
        assert_eq!(
            decode_body(&future),
            Err(CodecError::UnsupportedVersion(FORMAT_VERSION + 1))
        );
        // Version 0 and 1 never existed with a header.
        assert_eq!(decode_body(&[MARKER, 0]), Err(CodecError::UnsupportedVersion(0)));
        assert_eq!(decode_body(&[MARKER, 1]), Err(CodecError::UnsupportedVersion(1)));
    }

    #[test]
    fn every_truncation_is_rejected_not_panicked() {
        let bytes = encode_body(&sample_note());
        for cut in 0..bytes.len() {
            assert!(decode_body(&bytes[..cut]).is_err(), "cut at {cut} decoded");
        }
    }

    #[test]
    fn rejects_unknown_kind_trailing_bytes_and_bad_utf8() {
        assert_eq!(decode_body(&[9]), Err(CodecError::BadKind(9)));
        let mut bytes = encode_body(&Body::Tag(Tag::default()));
        bytes.push(0);
        assert_eq!(decode_body(&bytes), Err(CodecError::TrailingBytes));
        let bad = [KIND_TAG, 1, 0, 0, 0, 0xFF, 0];
        assert_eq!(decode_body(&bad), Err(CodecError::BadUtf8));
    }

    #[test]
    fn huge_declared_lengths_do_not_allocate_or_panic() {
        let evil = [KIND_NOTE, 0, 0xFF, 0xFF, 0xFF, 0xFF];
        assert_eq!(decode_body(&evil), Err(CodecError::Truncated));
        let evil_set = [KIND_NOTE, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF];
        assert!(decode_body(&evil_set).is_err());
    }
}
