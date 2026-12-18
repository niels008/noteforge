//! The messages two paired devices exchange once the encrypted channel is up.
//! A message is `[u32 header length][JSON header][raw body]`; only file contents use the body.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use noteforge_core::{Envelope, Stamp, VersionVector};
use serde::{Deserialize, Serialize};

pub const PROTOCOL: u32 = 1;
const MAX_HEADER: usize = 16 << 20;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct FileEntry {
    pub path: String,
    /// Lower-case hex SHA-256 of the content.
    pub hash: String,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct WireEnvelope {
    pub id: String,
    pub vv: Vec<(String, u64)>,
    pub wall_ms: u64,
    pub counter: u32,
    pub device: String,
    pub deleted: bool,
    pub payload: String,
}

impl From<&Envelope> for WireEnvelope {
    fn from(e: &Envelope) -> Self {
        Self {
            id: e.id.clone(),
            vv: e.vv.iter().map(|(d, n)| (d.to_string(), n)).collect(),
            wall_ms: e.stamp.wall_ms,
            counter: e.stamp.counter,
            device: e.stamp.device.clone(),
            deleted: e.deleted,
            payload: B64.encode(&e.payload),
        }
    }
}

impl TryFrom<WireEnvelope> for Envelope {
    type Error = String;
    fn try_from(w: WireEnvelope) -> Result<Self, String> {
        Ok(Envelope {
            id: w.id,
            vv: VersionVector::from_entries(w.vv),
            stamp: Stamp { wall_ms: w.wall_ms, counter: w.counter, device: w.device },
            deleted: w.deleted,
            payload: B64.decode(w.payload).map_err(|e| format!("bad payload: {e}"))?,
        })
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "t")]
pub enum Msg {
    /// First message on a new session: who is speaking.
    Hello { device: String, name: String, port: u16, v: u32 },
    /// The sender's change-feed position and its current files.
    State { seq: u64, files: Vec<FileEntry> },
    /// Asks for planner changes (tasks, events, folders, tags) after the sender's position `since`.
    Pull { since: u64 },
    Changes { last_seq: u64, envelopes: Vec<WireEnvelope> },
    Get { path: String },
    /// A file's content follows in the body.
    File { path: String, hash: String },
    Missing { path: String },
    /// Keeps an idle session alive and lets a dead peer be noticed.
    Ping,
}

pub fn encode(msg: &Msg, body: &[u8]) -> Vec<u8> {
    let header = serde_json::to_vec(msg).expect("messages always serialise");
    let mut out = Vec::with_capacity(4 + header.len() + body.len());
    out.extend_from_slice(&(header.len() as u32).to_be_bytes());
    out.extend_from_slice(&header);
    out.extend_from_slice(body);
    out
}

pub fn decode(bytes: &[u8]) -> Result<(Msg, &[u8]), String> {
    let len = bytes.get(..4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or("short message")?;
    if len > MAX_HEADER || bytes.len() < 4 + len {
        return Err("malformed message".into());
    }
    let msg = serde_json::from_slice(&bytes[4..4 + len]).map_err(|e| format!("unreadable message: {e}"))?;
    Ok((msg, &bytes[4 + len..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_round_trip_with_a_body() {
        let m = Msg::File { path: "a.md".into(), hash: "ab".into() };
        let bytes = encode(&m, b"hello");
        let (back, body) = decode(&bytes).unwrap();
        assert_eq!(back, m);
        assert_eq!(body, b"hello");
    }

    #[test]
    fn garbage_is_an_error_not_a_panic() {
        for bad in [&b""[..], &b"\0\0\0\xff{"[..], &b"\0\0\0\x02{}"[..], &[255, 255, 255, 255, 1]] {
            assert!(decode(bad).is_err());
        }
    }

    #[test]
    fn envelopes_survive_the_wire() {
        let e = Envelope { id: "task:d-1".into(), vv: VersionVector::from_entries([("d".to_string(), 3)]), stamp: Stamp { wall_ms: 9, counter: 2, device: "d".into() }, deleted: false, payload: vec![0, 1, 2, 255] };
        let back: Envelope = WireEnvelope::from(&e).try_into().unwrap();
        assert_eq!(back, e);
    }
}
