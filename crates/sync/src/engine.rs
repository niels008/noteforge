//! The sync engine: listens for and dials paired devices, keeps one encrypted session per device and
//! keeps both sides' planner data (through the replica) and vault files (through `plan`) converged.
//!
//! Trust model: a device is trusted only after pairing, and only by its public key. Pairing needs a
//! one-time code shown on the other device (80 random bits, single use, a few minutes, three tries).
//! A connection from any other key is closed straight after the handshake and nothing is sent to it.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use noteforge_core::Envelope;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::frame::{self, Keys, Receiver, Sender};
use crate::pairing;
use crate::plan::{self, Action, Hashes};
use crate::proto::{self, FileEntry, Msg, PROTOCOL};

/// UDP port used while a code is on screen, so the other computer can find this one from the code alone.
pub const DISCOVERY_PORT: u16 = 47901;
const PAIRING_WINDOW: Duration = Duration::from_secs(300);
const MAX_PAIRING_FAILURES: u8 = 3;
const MAX_FILE: u64 = 64 << 20;
const MAX_FILES: usize = 200_000;
const MAX_CONNECTIONS: usize = 16;
/// Connections that have not finished their handshake yet; more are refused so a flood cannot exhaust threads.
const MAX_HANDSHAKES: usize = 32;
const PING_EVERY: Duration = Duration::from_secs(20);
const SILENCE_LIMIT: Duration = Duration::from_secs(75);

/// What the engine needs from the app: the planner data and the vault files. Every method is short; the
/// engine never holds its own locks while calling one.
pub trait Host: Send {
    fn seq(&self) -> u64;
    fn checkpoint(&self, peer: &str) -> u64;
    fn changes_since(&self, since: u64) -> (Vec<Envelope>, u64);
    /// Merges the peer's changes; returns whether anything here changed.
    fn apply(&mut self, peer: &str, envelopes: Vec<Envelope>, last_seq: u64) -> Result<bool, String>;
    /// Rescans the vault and lists its files.
    fn manifest(&mut self) -> Result<Vec<FileEntry>, String>;
    fn read_file(&mut self, path: &str) -> Result<Option<Vec<u8>>, String>;
    fn file_hash(&mut self, path: &str) -> Result<Option<String>, String>;
    fn write_file(&mut self, path: &str, data: &[u8]) -> Result<(), String>;
    fn delete_file(&mut self, path: &str) -> Result<(), String>;
    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), String>;
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct PairedDevice {
    pub id: String,
    pub name: String,
    /// Hex of the device's public key: the only thing that identifies it.
    pub public_key: String,
    /// Where to dial it (`host:port`), if known.
    pub address: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Config {
    pub enabled: bool,
    pub name: String,
    pub port: u16,
    pub devices: Vec<PairedDevice>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// Data here was changed by a peer: reload the screen.
    DataChanged,
    /// A connection came up or went down, or the list of devices changed.
    Devices,
}

#[derive(Serialize, Clone, Debug)]
pub struct DeviceStatus {
    pub id: String,
    pub name: String,
    pub address: Option<String>,
    pub connected: bool,
    pub last_sync_ms: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct OfferStatus {
    pub code: String,
    pub expires_in: u64,
    pub addresses: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Status {
    pub enabled: bool,
    pub listening: Option<u16>,
    pub device_id: String,
    pub name: String,
    pub devices: Vec<DeviceStatus>,
    pub offer: Option<OfferStatus>,
    pub error: Option<String>,
}

struct Offer {
    code: String,
    until: Instant,
    failures: u8,
}

struct ConnInfo {
    id: u64,
    closing: Arc<AtomicBool>,
    preferred: bool,
}

struct Shared {
    keys: Keys,
    device_id: String,
    cfg: Mutex<Config>,
    host: Mutex<Box<dyn Host>>,
    offer: Mutex<Option<Offer>>,
    conns: Mutex<HashMap<String, ConnInfo>>,
    last_sync: Mutex<HashMap<String, u64>>,
    base: Mutex<BTreeMap<String, Hashes>>,
    state_path: Option<std::path::PathBuf>,
    run: AtomicU64,
    next_conn: AtomicU64,
    listening: Mutex<Option<u16>>,
    error: Mutex<Option<String>>,
    kick: AtomicBool,
    discovery_port: AtomicU16,
    handshaking: AtomicUsize,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    save_cfg: Arc<dyn Fn(&Config) + Send + Sync>,
}

#[derive(Clone)]
pub struct Engine(Arc<Shared>);

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

fn unhex(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 || !s.is_ascii() {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// The address other devices on the network would use to reach this one (no traffic is sent).
pub fn local_address() -> Option<IpAddr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    s.local_addr().ok().map(|a| a.ip())
}

impl Engine {
    /// Creates the engine. Nothing listens or dials until `start`.
    pub fn new(
        cfg: Config,
        keys: Keys,
        device_id: String,
        host: Box<dyn Host>,
        state_path: Option<std::path::PathBuf>,
        on_event: Arc<dyn Fn(Event) + Send + Sync>,
        save_cfg: Arc<dyn Fn(&Config) + Send + Sync>,
    ) -> Self {
        let base = state_path.as_ref().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let e = Engine(Arc::new(Shared {
            keys,
            device_id,
            cfg: Mutex::new(cfg),
            host: Mutex::new(host),
            offer: Mutex::new(None),
            conns: Mutex::new(HashMap::new()),
            last_sync: Mutex::new(HashMap::new()),
            base: Mutex::new(base),
            state_path,
            run: AtomicU64::new(0),
            next_conn: AtomicU64::new(1),
            listening: Mutex::new(None),
            error: Mutex::new(None),
            kick: AtomicBool::new(false),
            discovery_port: AtomicU16::new(DISCOVERY_PORT),
            handshaking: AtomicUsize::new(0),
            on_event,
            save_cfg,
        }));
        if e.0.cfg.lock().unwrap().enabled {
            e.start();
        }
        e
    }

    pub fn config(&self) -> Config {
        self.0.cfg.lock().unwrap().clone()
    }

    /// Asks every live session to look for local changes now instead of at the next tick.
    pub fn kick(&self) {
        self.0.kick.store(true, Ordering::SeqCst);
    }

    pub fn set_name(&self, name: &str) {
        let mut c = self.0.cfg.lock().unwrap();
        c.name = name.trim().chars().take(60).collect();
        (self.0.save_cfg)(&c);
    }

    /// Turns syncing on (opens the listening port and starts dialling paired devices) or off.
    pub fn set_enabled(&self, on: bool) {
        {
            let mut c = self.0.cfg.lock().unwrap();
            c.enabled = on;
            (self.0.save_cfg)(&c);
        }
        if on { self.start() } else { self.stop() }
    }

    pub fn start(&self) {
        let run = self.0.run.fetch_add(1, Ordering::SeqCst) + 1;
        *self.0.error.lock().unwrap() = None;
        let port = self.0.cfg.lock().unwrap().port;
        match TcpListener::bind(("0.0.0.0", port)) {
            Ok(l) => {
                let actual = l.local_addr().map(|a| a.port()).unwrap_or(port);
                *self.0.listening.lock().unwrap() = Some(actual);
                if actual != port {
                    self.0.cfg.lock().unwrap().port = actual;
                }
                let _ = l.set_nonblocking(true);
                let me = self.clone();
                thread::spawn(move || me.accept_loop(l, run));
            }
            Err(e) => {
                *self.0.listening.lock().unwrap() = None;
                *self.0.error.lock().unwrap() = Some(format!("cannot listen on port {port}: {e}"));
            }
        }
        let me = self.clone();
        thread::spawn(move || me.dial_loop(run));
        (self.0.on_event)(Event::Devices);
    }

    pub fn stop(&self) {
        self.0.run.fetch_add(1, Ordering::SeqCst);
        *self.0.listening.lock().unwrap() = None;
        *self.0.offer.lock().unwrap() = None;
        for c in self.0.conns.lock().unwrap().values() {
            c.closing.store(true, Ordering::SeqCst);
        }
        (self.0.on_event)(Event::Devices);
    }

    fn running(&self, run: u64) -> bool {
        self.0.run.load(Ordering::SeqCst) == run
    }

    pub fn status(&self) -> Status {
        let cfg = self.0.cfg.lock().unwrap().clone();
        let conns = self.0.conns.lock().unwrap();
        let last = self.0.last_sync.lock().unwrap();
        let listening = *self.0.listening.lock().unwrap();
        let offer = self.0.offer.lock().unwrap().as_ref().filter(|o| o.until > Instant::now()).map(|o| {
            let port = listening.unwrap_or(cfg.port);
            let addresses: Vec<String> = local_address().map(|ip| vec![SocketAddr::new(ip, port).to_string()]).unwrap_or_default();
            OfferStatus {
                code: o.code.clone(),
                expires_in: o.until.saturating_duration_since(Instant::now()).as_secs(),
                addresses,
            }
        });
        Status {
            enabled: cfg.enabled,
            listening,
            device_id: self.0.device_id.clone(),
            name: cfg.name.clone(),
            devices: cfg.devices.iter().map(|d| DeviceStatus { id: d.id.clone(), name: d.name.clone(), address: d.address.clone(), connected: conns.contains_key(&d.id), last_sync_ms: last.get(&d.id).copied() }).collect(),
            offer,
            error: self.0.error.lock().unwrap().clone(),
        }
    }

    // ---- pairing ------------------------------------------------------------------------------------

    /// Shows a one-time code; the other device enters it together with this device's address.
    pub fn begin_pairing(&self) -> Result<String, String> {
        if !self.0.cfg.lock().unwrap().enabled {
            return Err("turn sync on first".into());
        }
        let code = pairing::new_code()?;
        let norm = pairing::normalize(&code).ok_or("internal error")?;
        *self.0.offer.lock().unwrap() = Some(Offer { code: norm.clone(), until: Instant::now() + PAIRING_WINDOW, failures: 0 });
        let tag = pairing::discovery_tag(&norm);
        let me = self.clone();
        thread::spawn(move || me.discovery_responder(norm, tag));
        (self.0.on_event)(Event::Devices);
        Ok(code)
    }

    pub fn cancel_pairing(&self) {
        *self.0.offer.lock().unwrap() = None;
        (self.0.on_event)(Event::Devices);
    }

    /// Answers "who shows this code?" on the local network while the offer lives. The question carries only a
    /// hash of the code; the answer is just this device's port (the asker sees the address it came from).
    fn discovery_responder(&self, code: String, tag: [u8; 16]) {
        let Ok(sock) = UdpSocket::bind(("0.0.0.0", self.0.discovery_port.load(Ordering::SeqCst))) else { return };
        if let Ok(a) = sock.local_addr() {
            self.0.discovery_port.store(a.port(), Ordering::SeqCst);
        }
        let _ = sock.set_read_timeout(Some(Duration::from_millis(400)));
        let mut buf = [0u8; 64];
        loop {
            let alive = self.0.offer.lock().unwrap().as_ref().is_some_and(|o| o.code == code && o.until > Instant::now());
            if !alive {
                return;
            }
            let Ok((n, from)) = sock.recv_from(&mut buf) else { continue };
            if n == 20 && &buf[..4] == b"NFD1" && buf[4..20] == tag {
                let port = self.0.listening.lock().unwrap().unwrap_or(0);
                let mut reply = [0u8; 22];
                reply[..20].copy_from_slice(&buf[..20]);
                reply[20..].copy_from_slice(&port.to_be_bytes());
                let _ = sock.send_to(&reply, from);
            }
        }
    }

    /// Finds the device that shows `code` on the local network. Returns its address.
    fn discover(&self, code: &str, targets: &[SocketAddr]) -> Result<SocketAddr, String> {
        let tag = pairing::discovery_tag(code);
        let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
        let _ = sock.set_broadcast(true);
        let _ = sock.set_read_timeout(Some(Duration::from_millis(300)));
        let mut ask = [0u8; 20];
        ask[..4].copy_from_slice(b"NFD1");
        ask[4..].copy_from_slice(&tag);
        let end = Instant::now() + Duration::from_secs(5);
        let mut buf = [0u8; 64];
        while Instant::now() < end {
            for t in targets {
                let _ = sock.send_to(&ask, t);
            }
            if let Ok((n, from)) = sock.recv_from(&mut buf) {
                if n == 22 && buf[..20] == ask {
                    let port = u16::from_be_bytes([buf[20], buf[21]]);
                    if port != 0 {
                        return Ok(SocketAddr::new(from.ip(), port));
                    }
                }
            }
        }
        Err("could not find a computer showing that code on this network. Check that both computers are on the same network and the code is still valid, or enter the address as well.".into())
    }

    /// Joins the device that shows `code`, finding it on the local network (no address needed).
    pub fn pair_with_code(&self, code: &str) -> Result<PairedDevice, String> {
        let norm = pairing::normalize(code).ok_or("that is not a valid passphrase: it has seven words from the list")?;
        let mut targets = vec![SocketAddr::from(([255, 255, 255, 255], DISCOVERY_PORT))];
        if let Some(IpAddr::V4(ip)) = local_address() {
            let o = ip.octets();
            targets.push(SocketAddr::from(([o[0], o[1], o[2], 255], DISCOVERY_PORT)));
        }
        let addr = self.discover(&norm, &targets)?;
        self.pair_with(&addr.to_string(), &norm)
    }

    /// Test hook: the UDP port the discovery responder uses (0 picks a free one).
    pub fn set_discovery_port(&self, port: u16) {
        self.0.discovery_port.store(port, Ordering::SeqCst);
    }

    /// Test hook: pairs by discovery through explicit targets instead of broadcast.
    pub fn pair_with_code_via(&self, code: &str, targets: &[SocketAddr]) -> Result<PairedDevice, String> {
        let norm = pairing::normalize(code).ok_or("that is not a valid passphrase")?;
        let addr = self.discover(&norm, targets)?;
        self.pair_with(&addr.to_string(), &norm)
    }

    pub fn discovery_port(&self) -> u16 {
        self.0.discovery_port.load(Ordering::SeqCst)
    }

    /// Joins another device that is showing a pairing code.
    pub fn pair_with(&self, address: &str, code: &str) -> Result<PairedDevice, String> {
        let norm = pairing::normalize(code).ok_or("that is not a valid passphrase: it has seven words from the list")?;
        let addr = address.trim().to_socket_addrs().map_err(|_| "the address must look like 192.168.1.20:47900")?.next().ok_or("the address could not be resolved")?;
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5)).map_err(|e| format!("could not reach {addr}: {e}"))?;
        timeouts(&stream, Some(Duration::from_secs(10)));
        stream.write_all(b"P").map_err(|e| e.to_string())?;
        let est = frame::handshake(&mut stream, true, &self.0.keys, Some(&pairing::psk(&norm))).map_err(|_| "pairing failed: the code is wrong or has expired".to_string())?;
        let (mut tx, mut rx) = frame::split(est.transport, stream.try_clone().map_err(|e| e.to_string())?, stream);
        tx.send(&proto::encode(&self.hello(), &[])).map_err(|e| e.to_string())?;
        let theirs = match proto::decode(&rx.recv().map_err(|_| "pairing failed: the other device closed the connection")?) {
            Ok((Msg::Hello { device, name, .. }, _)) => (device, name),
            _ => return Err("pairing failed: unexpected reply".into()),
        };
        let dev = PairedDevice { id: theirs.0, name: theirs.1, public_key: hex(&est.remote), address: Some(addr.to_string()) };
        self.add_device(dev.clone());
        self.kick();
        Ok(dev)
    }

    pub fn remove_device(&self, id: &str) {
        {
            let mut c = self.0.cfg.lock().unwrap();
            c.devices.retain(|d| d.id != id);
            (self.0.save_cfg)(&c);
        }
        self.0.base.lock().unwrap().remove(id);
        self.save_base();
        if let Some(c) = self.0.conns.lock().unwrap().get(id) {
            c.closing.store(true, Ordering::SeqCst);
        }
        (self.0.on_event)(Event::Devices);
    }

    fn add_device(&self, dev: PairedDevice) {
        let mut c = self.0.cfg.lock().unwrap();
        c.devices.retain(|d| d.id != dev.id && d.public_key != dev.public_key);
        c.devices.push(dev);
        (self.0.save_cfg)(&c);
        drop(c);
        (self.0.on_event)(Event::Devices);
    }

    fn hello(&self) -> Msg {
        let c = self.0.cfg.lock().unwrap();
        Msg::Hello { device: self.0.device_id.clone(), name: c.name.clone(), port: c.port, v: PROTOCOL }
    }

    fn save_base(&self) {
        if let Some(p) = &self.0.state_path {
            if let Ok(bytes) = serde_json::to_vec(&*self.0.base.lock().unwrap()) {
                let tmp = p.with_extension("tmp");
                if std::fs::write(&tmp, bytes).is_ok() {
                    let _ = std::fs::rename(tmp, p);
                }
            }
        }
    }

    // ---- connections ---------------------------------------------------------------------------------

    fn accept_loop(&self, l: TcpListener, run: u64) {
        while self.running(run) {
            match l.accept() {
                Ok((stream, peer)) => {
                    if self.0.conns.lock().unwrap().len() >= MAX_CONNECTIONS || self.0.handshaking.load(Ordering::SeqCst) >= MAX_HANDSHAKES {
                        continue; // dropped: the connection closes
                    }
                    let _ = stream.set_nonblocking(false);
                    self.0.handshaking.fetch_add(1, Ordering::SeqCst);
                    let me = self.clone();
                    thread::spawn(move || {
                        let _ = me.serve(stream, peer, run);
                        me.0.handshaking.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(100)),
                Err(_) => thread::sleep(Duration::from_millis(500)),
            }
        }
    }

    fn dial_loop(&self, run: u64) {
        let mut tick = 0u32;
        while self.running(run) {
            if tick.is_multiple_of(6) {
                let devices = self.0.cfg.lock().unwrap().devices.clone();
                for d in devices {
                    let Some(addr) = d.address.clone() else { continue };
                    if self.0.conns.lock().unwrap().contains_key(&d.id) {
                        continue;
                    }
                    let me = self.clone();
                    thread::spawn(move || {
                        let _ = me.dial(&d, &addr, run);
                    });
                }
            }
            tick = tick.wrapping_add(1);
            thread::sleep(Duration::from_millis(500));
        }
    }

    fn dial(&self, dev: &PairedDevice, addr: &str, run: u64) -> Result<(), String> {
        let sock: SocketAddr = addr.to_socket_addrs().map_err(|e| e.to_string())?.next().ok_or("no address")?;
        let mut stream = TcpStream::connect_timeout(&sock, Duration::from_secs(3)).map_err(|e| e.to_string())?;
        timeouts(&stream, Some(Duration::from_secs(10)));
        stream.write_all(b"S").map_err(|e| e.to_string())?;
        let est = frame::handshake(&mut stream, true, &self.0.keys, None).map_err(|e| e.to_string())?;
        if Some(est.remote) != unhex(&dev.public_key) {
            return Err("the device at that address is not the paired one".into()); // a different key answered
        }
        self.session(est, stream, true, run)
    }

    fn serve(&self, mut stream: TcpStream, peer: SocketAddr, run: u64) -> Result<(), String> {
        timeouts(&stream, Some(Duration::from_secs(10)));
        let mut mode = [0u8; 1];
        stream.read_exact(&mut mode).map_err(|e| e.to_string())?;
        match mode[0] {
            b'P' => {
                let code = {
                    let mut o = self.0.offer.lock().unwrap();
                    match o.as_ref() {
                        Some(x) if x.until > Instant::now() => x.code.clone(),
                        _ => {
                            *o = None;
                            return Err("no pairing in progress".into());
                        }
                    }
                };
                let est = match frame::handshake(&mut stream, false, &self.0.keys, Some(&pairing::psk(&code))) {
                    Ok(e) => e,
                    Err(e) => {
                        // A wrong guess: count it, and withdraw the offer after a few.
                        let mut o = self.0.offer.lock().unwrap();
                        if let Some(x) = o.as_mut() {
                            x.failures += 1;
                            if x.failures >= MAX_PAIRING_FAILURES {
                                *o = None;
                                drop(o);
                                (self.0.on_event)(Event::Devices);
                            }
                        }
                        return Err(e.to_string());
                    }
                };
                *self.0.offer.lock().unwrap() = None; // single use
                let (mut tx, mut rx) = frame::split(est.transport, stream.try_clone().map_err(|e| e.to_string())?, stream.try_clone().map_err(|e| e.to_string())?);
                let theirs = match proto::decode(&rx.recv().map_err(|e| e.to_string())?) {
                    Ok((Msg::Hello { device, name, port, .. }, _)) => (device, name, port),
                    _ => return Err("expected hello".into()),
                };
                tx.send(&proto::encode(&self.hello(), &[])).map_err(|e| e.to_string())?;
                let address = (theirs.2 != 0).then(|| SocketAddr::new(peer.ip(), theirs.2).to_string());
                self.add_device(PairedDevice { id: theirs.0, name: theirs.1, public_key: hex(&est.remote), address });
                self.kick();
                Ok(()) // the new device dials back as a normal session
            }
            b'S' => {
                let est = frame::handshake(&mut stream, false, &self.0.keys, None).map_err(|e| e.to_string())?;
                self.session(est, stream, false, run)
            }
            _ => Err("unknown connection type".into()),
        }
    }

    /// One established, authenticated connection with a paired device.
    fn session(&self, est: frame::Established, stream: TcpStream, initiator: bool, run: u64) -> Result<(), String> {
        let dev = self.0.cfg.lock().unwrap().devices.iter().find(|d| unhex(&d.public_key) == Some(est.remote)).cloned().ok_or("unknown device")?;
        let (mut tx, mut rx) = frame::split(est.transport, stream.try_clone().map_err(|e| e.to_string())?, stream.try_clone().map_err(|e| e.to_string())?);
        timeouts(&stream, Some(Duration::from_secs(10)));
        tx.send(&proto::encode(&self.hello(), &[])).map_err(|e| e.to_string())?;
        match proto::decode(&rx.recv().map_err(|e| e.to_string())?) {
            Ok((Msg::Hello { device, v, .. }, _)) if device == dev.id && v == PROTOCOL => {}
            _ => return Err("unexpected hello".into()),
        }
        // A silent peer is noticed by the ping below; a peer that stops reading is noticed by the write timeout.
        let _ = stream.set_read_timeout(Some(SILENCE_LIMIT));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
        // Keep exactly one session per device: the one the lower public key opened.
        let (a, b) = if initiator { (self.0.keys.public, est.remote) } else { (est.remote, self.0.keys.public) };
        let preferred = a < b;
        let closing = Arc::new(AtomicBool::new(false));
        let id = self.0.next_conn.fetch_add(1, Ordering::SeqCst);
        {
            let mut conns = self.0.conns.lock().unwrap();
            if let Some(old) = conns.get(&dev.id) {
                if old.preferred || !preferred {
                    return Err("already connected".into());
                }
                old.closing.store(true, Ordering::SeqCst);
            }
            conns.insert(dev.id.clone(), ConnInfo { id, closing: closing.clone(), preferred });
        }
        (self.0.on_event)(Event::Devices);

        let (msg_tx, msg_rx) = mpsc::channel::<Result<(Msg, Vec<u8>), String>>();
        let reader_stream = stream.try_clone().map_err(|e| e.to_string())?;
        thread::spawn(move || read_loop(&mut rx, msg_tx));
        let result = self.talk(&dev, &mut tx, &msg_rx, &closing, run);
        let _ = reader_stream.shutdown(std::net::Shutdown::Both);
        {
            let mut conns = self.0.conns.lock().unwrap();
            if conns.get(&dev.id).map(|c| c.id) == Some(id) {
                conns.remove(&dev.id);
            }
        }
        (self.0.on_event)(Event::Devices);
        result
    }

    fn talk<W: Write>(&self, dev: &PairedDevice, tx: &mut Sender<W>, rx: &mpsc::Receiver<Result<(Msg, Vec<u8>), String>>, closing: &AtomicBool, run: u64) -> Result<(), String> {
        let send = |tx: &mut Sender<W>, m: &Msg, body: &[u8]| tx.send(&proto::encode(m, body)).map_err(|e| e.to_string());
        let mut announced: Option<(u64, Vec<FileEntry>)> = None;
        let mut peer_files: Option<Hashes> = None;
        let mut pending: HashMap<String, Pending> = HashMap::new();
        let mut last_scan = Instant::now() - Duration::from_secs(10);
        let mut last_ping = Instant::now();
        loop {
            if closing.load(Ordering::SeqCst) || !self.running(run) || !self.0.cfg.lock().unwrap().devices.iter().any(|d| d.id == dev.id) {
                return Ok(());
            }
            // Announce our state when it changed (rescanning at most about once a second, or when kicked).
            if self.0.kick.swap(false, Ordering::SeqCst) || last_scan.elapsed() >= Duration::from_secs(1) {
                last_scan = Instant::now();
                let (seq, files) = {
                    let mut h = self.0.host.lock().unwrap();
                    let files = h.manifest()?;
                    (h.seq(), files)
                };
                if announced.as_ref() != Some(&(seq, files.clone())) {
                    if files.len() > MAX_FILES {
                        return Err("too many files to sync".into());
                    }
                    send(tx, &Msg::State { seq, files: files.clone() }, &[])?;
                    announced = Some((seq, files));
                }
                pending.retain(|_, p| p.at.elapsed() < Duration::from_secs(120));
            }
            if last_ping.elapsed() >= PING_EVERY {
                last_ping = Instant::now();
                send(tx, &Msg::Ping, &[])?;
            }
            let (msg, body) = match rx.recv_timeout(Duration::from_millis(250)) {
                Ok(Ok(m)) => m,
                Ok(Err(e)) => return Err(e),
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            };
            match msg {
                Msg::Ping => {}
                Msg::Hello { .. } => return Err("unexpected hello".into()),
                Msg::State { seq, files } => {
                    if files.len() > MAX_FILES {
                        return Err("too many files".into());
                    }
                    let since = self.0.host.lock().unwrap().checkpoint(&dev.id);
                    if seq > since {
                        send(tx, &Msg::Pull { since }, &[])?;
                    }
                    let remote: Hashes = files.into_iter().filter(|f| plan::safe_relative(&f.path) && f.size <= MAX_FILE && f.hash.len() == 64).map(|f| (f.path, f.hash)).collect();
                    self.reconcile(dev, &remote, &mut pending, tx)?;
                    peer_files = Some(remote);
                }
                Msg::Pull { since } => {
                    let (envs, last) = self.0.host.lock().unwrap().changes_since(since);
                    send(tx, &Msg::Changes { last_seq: last, envelopes: envs.iter().map(Into::into).collect() }, &[])?;
                }
                Msg::Changes { last_seq, envelopes } => {
                    let envs: Vec<Envelope> = envelopes.into_iter().map(Envelope::try_from).collect::<Result<_, _>>()?;
                    let changed = self.0.host.lock().unwrap().apply(&dev.id, envs, last_seq)?;
                    self.0.last_sync.lock().unwrap().insert(dev.id.clone(), now_ms());
                    if changed {
                        (self.0.on_event)(Event::DataChanged);
                        self.kick();
                    }
                }
                Msg::Get { path } => {
                    let data = if plan::safe_relative(&path) { self.0.host.lock().unwrap().read_file(&path)? } else { None };
                    match data {
                        Some(d) if d.len() as u64 <= MAX_FILE => send(tx, &Msg::File { hash: sha256_hex(&d), path }, &d)?,
                        _ => send(tx, &Msg::Missing { path }, &[])?,
                    }
                }
                Msg::Missing { path } => {
                    pending.remove(&path);
                }
                Msg::File { path, hash } => {
                    let Some(p) = pending.remove(&path) else { return Err("unrequested file".into()) };
                    if p.hash != hash || sha256_hex(body.as_slice()) != hash {
                        return Err("file did not match its hash".into());
                    }
                    let wrote = {
                        let mut h = self.0.host.lock().unwrap();
                        let now = h.file_hash(&p.save_as)?;
                        if now == p.expect_local || now.as_deref() == Some(hash.as_str()) {
                            h.write_file(&p.save_as, &body)?;
                            true
                        } else {
                            false // it changed here meanwhile: the next round decides again
                        }
                    };
                    if wrote {
                        self.0.base.lock().unwrap().entry(dev.id.clone()).or_default().insert(p.save_as.clone(), hash);
                        self.save_base();
                        self.0.last_sync.lock().unwrap().insert(dev.id.clone(), now_ms());
                        (self.0.on_event)(Event::DataChanged);
                    }
                    self.kick();
                    if let Some(files) = peer_files.clone() {
                        self.reconcile(dev, &files, &mut pending, tx)?; // there may be more to fetch
                    }
                }
            }
        }
    }

    fn reconcile<W: Write>(&self, dev: &PairedDevice, remote: &Hashes, pending: &mut HashMap<String, Pending>, tx: &mut Sender<W>) -> Result<(), String> {
        let local: Hashes = self.0.host.lock().unwrap().manifest()?.into_iter().map(|f| (f.path, f.hash)).collect();
        let base = self.0.base.lock().unwrap().get(&dev.id).cloned().unwrap_or_default();
        let mut base_changed = false;
        let mut changed_here = false;
        for act in plan::plan(&local, remote, &base) {
            match act {
                Action::Agree { path, hash } => base_changed |= self.set_base(&dev.id, &path, Some(hash)),
                Action::Forget { path } => base_changed |= self.set_base(&dev.id, &path, None),
                Action::Delete { path, expect_local } => {
                    let mut h = self.0.host.lock().unwrap();
                    if h.file_hash(&path)?.as_deref() == Some(expect_local.as_str()) {
                        h.delete_file(&path)?;
                        drop(h);
                        base_changed |= self.set_base(&dev.id, &path, None);
                        changed_here = true;
                    }
                }
                Action::Preserve { path, copy_as } => {
                    let mut h = self.0.host.lock().unwrap();
                    if h.file_hash(&copy_as)?.is_none() {
                        h.copy_file(&path, &copy_as)?;
                        changed_here = true;
                    }
                }
                Action::Download { path, hash, save_as, expect_local } => {
                    if pending.get(&path).is_some_and(|p| p.hash == hash) || !plan::safe_relative(&save_as) {
                        continue;
                    }
                    pending.insert(path.clone(), Pending { hash, save_as, expect_local, at: Instant::now() });
                    tx.send(&proto::encode(&Msg::Get { path }, &[])).map_err(|e| e.to_string())?;
                }
            }
        }
        if base_changed {
            self.save_base();
        }
        if changed_here {
            (self.0.on_event)(Event::DataChanged);
            self.kick();
        }
        Ok(())
    }

    fn set_base(&self, peer: &str, path: &str, hash: Option<String>) -> bool {
        let mut b = self.0.base.lock().unwrap();
        let m = b.entry(peer.to_string()).or_default();
        match hash {
            Some(h) => m.insert(path.to_string(), h.clone()).as_deref() != Some(h.as_str()),
            None => m.remove(path).is_some(),
        }
    }
}

struct Pending {
    hash: String,
    save_as: String,
    expect_local: Option<String>,
    at: Instant,
}

fn read_loop<R: Read>(rx: &mut Receiver<R>, out: mpsc::Sender<Result<(Msg, Vec<u8>), String>>) {
    loop {
        let item = match rx.recv() {
            Ok(bytes) => proto::decode(&bytes).map(|(m, b)| (m, b.to_vec())),
            Err(e) => Err(e.to_string()),
        };
        let stop = item.is_err();
        if out.send(item).is_err() || stop {
            return;
        }
    }
}

fn timeouts(s: &TcpStream, d: Option<Duration>) {
    let _ = s.set_read_timeout(d);
    let _ = s.set_write_timeout(d);
    let _ = s.set_nodelay(true);
}
