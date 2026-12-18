//! The encrypted channel between two paired devices.
//!
//! Noise_XX (X25519, ChaCha20-Poly1305, BLAKE2s): both sides prove possession of their static key, the
//! session keys are fresh every time (forward secrecy) and everything after the handshake is encrypted
//! and authenticated. While pairing, the XXpsk3 variant mixes in a secret derived from the one-time code,
//! so only someone who knows the code can complete it.

use std::io::{self, Read, Write};
use std::sync::{Arc, Mutex};

use snow::{Builder, TransportState};

const PATTERN: &str = "Noise_XX_25519_ChaChaPoly_BLAKE2s";
const PATTERN_PSK: &str = "Noise_XXpsk3_25519_ChaChaPoly_BLAKE2s";
/// Largest application message accepted (a big picture plus framing).
pub const MAX_MESSAGE: usize = 48 << 20;
const CHUNK: usize = 60_000;

/// A device's long-term key pair. The private half must be kept in the system's secure store.
#[derive(Clone)]
pub struct Keys {
    pub private: [u8; 32],
    pub public: [u8; 32],
}

pub fn generate_keys() -> Result<Keys, String> {
    let kp = Builder::new(PATTERN.parse().map_err(|e: snow::Error| e.to_string())?).generate_keypair().map_err(|e| e.to_string())?;
    Ok(Keys { private: kp.private.try_into().map_err(|_| "bad key length")?, public: kp.public.try_into().map_err(|_| "bad key length")? })
}

fn io_err(e: impl std::fmt::Display) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, e.to_string())
}

fn write_frame(w: &mut impl Write, data: &[u8]) -> io::Result<()> {
    let len = u16::try_from(data.len()).map_err(|_| io_err("frame too large"))?;
    w.write_all(&len.to_be_bytes())?;
    w.write_all(data)
}

fn read_frame(r: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut len = [0u8; 2];
    r.read_exact(&mut len)?;
    let mut buf = vec![0u8; u16::from_be_bytes(len) as usize];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

/// The outcome of a completed handshake.
pub struct Established {
    pub transport: TransportState,
    /// The other device's public key, authenticated by the handshake.
    pub remote: [u8; 32],
}

/// Runs the three-message handshake over `stream`. `psk` is only given while pairing.
pub fn handshake(stream: &mut (impl Read + Write), initiator: bool, keys: &Keys, psk: Option<&[u8; 32]>) -> io::Result<Established> {
    let pattern = if psk.is_some() { PATTERN_PSK } else { PATTERN };
    let mut b = Builder::new(pattern.parse().map_err(|e: snow::Error| io_err(e))?).local_private_key(&keys.private).map_err(io_err)?;
    if let Some(p) = psk {
        b = b.psk(3, p).map_err(io_err)?;
    }
    let mut hs = if initiator { b.build_initiator() } else { b.build_responder() }.map_err(io_err)?;
    let mut buf = vec![0u8; 1024];
    let mut my_turn = initiator;
    while !hs.is_handshake_finished() {
        if my_turn {
            let n = hs.write_message(&[], &mut buf).map_err(io_err)?;
            write_frame(stream, &buf[..n])?;
        } else {
            let msg = read_frame(stream)?;
            hs.read_message(&msg, &mut buf).map_err(io_err)?;
        }
        my_turn = !my_turn;
    }
    stream.flush()?;
    let remote: [u8; 32] = hs.get_remote_static().ok_or_else(|| io_err("no remote key"))?.try_into().map_err(|_| io_err("bad remote key"))?;
    Ok(Established { transport: hs.into_transport_mode().map_err(io_err)?, remote })
}

/// Both halves share one cipher state; the lock is only held while encrypting or decrypting, never while
/// waiting on the network.
type Shared = Arc<Mutex<TransportState>>;

pub struct Sender<W> {
    out: W,
    tp: Shared,
}
pub struct Receiver<R> {
    inp: R,
    tp: Shared,
}

pub fn split<R: Read, W: Write>(transport: TransportState, inp: R, out: W) -> (Sender<W>, Receiver<R>) {
    let tp = Arc::new(Mutex::new(transport));
    (Sender { out, tp: tp.clone() }, Receiver { inp, tp })
}

impl<W: Write> Sender<W> {
    /// Sends one message (any size up to MAX_MESSAGE), split into encrypted frames.
    pub fn send(&mut self, data: &[u8]) -> io::Result<()> {
        if data.len() > MAX_MESSAGE {
            return Err(io_err("message too large"));
        }
        let mut plain = Vec::with_capacity(4 + data.len());
        plain.extend_from_slice(&(data.len() as u32).to_be_bytes());
        plain.extend_from_slice(data);
        let mut frames = Vec::new();
        {
            let mut tp = self.tp.lock().map_err(|_| io_err("poisoned"))?;
            for chunk in plain.chunks(CHUNK) {
                let mut buf = vec![0u8; chunk.len() + 16];
                let n = tp.write_message(chunk, &mut buf).map_err(io_err)?;
                buf.truncate(n);
                frames.push(buf);
            }
        }
        for f in &frames {
            write_frame(&mut self.out, f)?;
        }
        self.out.flush()
    }
}

impl<R: Read> Receiver<R> {
    /// Blocks until one whole message has arrived. Any tampering, truncation or oversize makes this fail.
    pub fn recv(&mut self) -> io::Result<Vec<u8>> {
        let mut plain: Vec<u8> = Vec::new();
        let mut want: Option<usize> = None;
        loop {
            let frame = read_frame(&mut self.inp)?;
            let mut buf = vec![0u8; frame.len()];
            let n = self.tp.lock().map_err(|_| io_err("poisoned"))?.read_message(&frame, &mut buf).map_err(io_err)?;
            plain.extend_from_slice(&buf[..n]);
            if want.is_none() && plain.len() >= 4 {
                let len = u32::from_be_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
                if len > MAX_MESSAGE {
                    return Err(io_err("message too large"));
                }
                want = Some(len);
            }
            if let Some(len) = want {
                if plain.len() > 4 + len {
                    return Err(io_err("malformed message"));
                }
                if plain.len() == 4 + len {
                    return Ok(plain.split_off(4));
                }
            }
        }
    }
}
