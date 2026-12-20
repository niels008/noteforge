//! Two real engines talking over loopback: pairing, security refusals and convergence.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use noteforge_core::{Envelope, ManualTime, Peer, Replica, Task};
use noteforge_sync::engine::sha256_hex;
use noteforge_sync::proto::FileEntry;
use noteforge_sync::{frame, generate_keys, Config, Engine, Host};

struct State {
    files: BTreeMap<String, Vec<u8>>,
    replica: Replica,
}

struct Fake(Arc<Mutex<State>>);

struct Fetched<'a> {
    id: &'a str,
    envs: Vec<Envelope>,
    last: u64,
}
impl Peer for Fetched<'_> {
    fn peer_id(&self) -> &str {
        self.id
    }
    fn changes_since(&self, _since: u64) -> noteforge_core::ChangeBatch {
        noteforge_core::ChangeBatch { envelopes: self.envs.clone(), last_seq: self.last }
    }
}

impl Host for Fake {
    fn seq(&self) -> u64 {
        self.0.lock().unwrap().replica.seq()
    }
    fn checkpoint(&self, peer: &str) -> u64 {
        self.0.lock().unwrap().replica.checkpoints().get(peer).copied().unwrap_or(0)
    }
    fn changes_since(&self, since: u64) -> (Vec<Envelope>, u64) {
        let s = self.0.lock().unwrap();
        (s.replica.changed_since(since).into_iter().map(|(_, e)| e).collect(), s.replica.seq())
    }
    fn apply(&mut self, peer: &str, envelopes: Vec<Envelope>, last_seq: u64) -> Result<bool, String> {
        let mut s = self.0.lock().unwrap();
        let r = s.replica.pull_from(&Fetched { id: peer, envs: envelopes, last: last_seq }).map_err(|e| e.to_string())?;
        Ok(r.applied > 0)
    }
    fn manifest(&mut self) -> Result<Vec<FileEntry>, String> {
        Ok(self.0.lock().unwrap().files.iter().map(|(p, d)| FileEntry { path: p.clone(), hash: sha256_hex(d), size: d.len() as u64 }).collect())
    }
    fn read_file(&mut self, path: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.lock().unwrap().files.get(path).cloned())
    }
    fn file_hash(&mut self, path: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().files.get(path).map(|d| sha256_hex(d)))
    }
    fn write_file(&mut self, path: &str, data: &[u8]) -> Result<(), String> {
        self.0.lock().unwrap().files.insert(path.into(), data.to_vec());
        Ok(())
    }
    fn delete_file(&mut self, path: &str) -> Result<(), String> {
        self.0.lock().unwrap().files.remove(path);
        Ok(())
    }
    fn copy_file(&mut self, from: &str, to: &str) -> Result<(), String> {
        let mut s = self.0.lock().unwrap();
        if let Some(d) = s.files.get(from).cloned() {
            s.files.insert(to.into(), d);
        }
        Ok(())
    }
}

struct Node {
    engine: Engine,
    state: Arc<Mutex<State>>,
    port: u16,
}

fn node(name: &str) -> Node {
    let state = Arc::new(Mutex::new(State { files: BTreeMap::new(), replica: Replica::new(name, Box::new(ManualTime::new(1000))) }));
    let engine = Engine::new(
        Config { enabled: true, name: name.into(), port: 0, devices: vec![] },
        generate_keys().unwrap(),
        name.into(),
        Box::new(Fake(state.clone())),
        None,
        Arc::new(|_| {}),
        Arc::new(|_| {}),
    );
    let port = engine.status().listening.expect("listening");
    Node { engine, state, port }
}

fn wait(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(45); // generous: shared CI machines (Windows) can be slow
    while Instant::now() < end {
        if ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("timed out waiting for: {what}");
}

fn pair(a: &Node, b: &Node) {
    let code = a.engine.begin_pairing().unwrap();
    b.engine.pair_with(&format!("127.0.0.1:{}", a.port), &code).expect("pairing works with the right code");
    wait("both connected", || a.engine.status().devices.iter().all(|d| d.connected) && b.engine.status().devices.iter().all(|d| d.connected) && !a.engine.status().devices.is_empty());
}

#[test]
fn paired_devices_converge_on_files_and_planner_data() {
    let (a, b) = (node("dev-a"), node("dev-b"));
    pair(&a, &b);

    a.state.lock().unwrap().files.insert("Plan.md".into(), b"# plan".to_vec());
    a.engine.kick();
    wait("file reaches B", || b.state.lock().unwrap().files.get("Plan.md").map(|d| d.as_slice()) == Some(b"# plan".as_slice()));

    // an edit on B travels back
    b.state.lock().unwrap().files.insert("Plan.md".into(), b"# plan v2".to_vec());
    b.engine.kick();
    wait("edit reaches A", || a.state.lock().unwrap().files.get("Plan.md").map(|d| d.as_slice()) == Some(b"# plan v2".as_slice()));

    // a deletion travels too
    a.state.lock().unwrap().files.remove("Plan.md");
    a.engine.kick();
    wait("delete reaches B", || b.state.lock().unwrap().files.is_empty());

    // planner data
    let task = Task { title: "Buy milk".into(), ..Task::default() };
    a.state.lock().unwrap().replica.create_task(task);
    a.engine.kick();
    wait("task reaches B", || b.state.lock().unwrap().replica.tasks().iter().any(|(_, t)| t.title == "Buy milk"));
}

#[test]
fn simultaneous_edits_keep_both_versions_on_both_devices() {
    let (a, b) = (node("dev-a"), node("dev-b"));
    a.state.lock().unwrap().files.insert("n.md".into(), b"base".to_vec());
    pair(&a, &b);
    wait("base synced", || b.state.lock().unwrap().files.contains_key("n.md"));
    // edit both while "offline" from each other's point of view: write both before either kicks
    a.state.lock().unwrap().files.insert("n.md".into(), b"from A".to_vec());
    b.state.lock().unwrap().files.insert("n.md".into(), b"from B".to_vec());
    a.engine.kick();
    b.engine.kick();
    wait("same file set on both", || {
        let (fa, fb) = (a.state.lock().unwrap().files.clone(), b.state.lock().unwrap().files.clone());
        fa == fb && fa.len() == 2
    });
    let files = a.state.lock().unwrap().files.clone();
    let texts: Vec<&[u8]> = files.values().map(|v| v.as_slice()).collect();
    assert!(texts.contains(&b"from A".as_slice()) && texts.contains(&b"from B".as_slice()));
    assert!(files.keys().any(|k| k.starts_with("n (conflict ")));
}

#[test]
fn a_wrong_pairing_code_is_refused_and_withdrawn_after_three_tries() {
    let (a, b) = (node("dev-a"), node("dev-b"));
    let code = a.engine.begin_pairing().unwrap();
    let wrong = noteforge_sync::pairing::new_code().unwrap();
    let wrong = wrong.as_str();
    for _ in 0..3 {
        assert!(b.engine.pair_with(&format!("127.0.0.1:{}", a.port), wrong).is_err());
    }
    wait("offer withdrawn", || a.engine.status().offer.is_none());
    // even the right code no longer works: the offer is gone
    assert!(b.engine.pair_with(&format!("127.0.0.1:{}", a.port), &code).is_err());
    assert!(a.engine.status().devices.is_empty() && b.engine.status().devices.is_empty());
}

#[test]
fn a_device_is_found_from_the_code_alone() {
    let (a, b) = (node("dev-a"), node("dev-b"));
    a.engine.set_discovery_port(0);
    let code = a.engine.begin_pairing().unwrap();
    wait("responder up", || a.engine.discovery_port() != 0);
    let target: std::net::SocketAddr = format!("127.0.0.1:{}", a.engine.discovery_port()).parse().unwrap();
    // a wrong code finds nothing: the responder only answers the hash of the right one
    assert!(b.engine.pair_with_code_via(&noteforge_sync::pairing::new_code().unwrap(), &[target]).is_err());
    b.engine.pair_with_code_via(&code, &[target]).expect("found and paired from the code only");
    wait("both connected", || !a.engine.status().devices.is_empty() && a.engine.status().devices.iter().all(|d| d.connected));
}

#[test]
fn a_pairing_code_works_once() {
    let (a, b, c) = (node("dev-a"), node("dev-b"), node("dev-c"));
    let code = a.engine.begin_pairing().unwrap();
    b.engine.pair_with(&format!("127.0.0.1:{}", a.port), &code).unwrap();
    assert!(c.engine.pair_with(&format!("127.0.0.1:{}", a.port), &code).is_err());
}

#[test]
fn an_unpaired_device_gets_nothing() {
    let a = node("dev-a");
    a.state.lock().unwrap().files.insert("secret.md".into(), b"private".to_vec());
    let intruder = generate_keys().unwrap();
    let mut s = TcpStream::connect(("127.0.0.1", a.port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    s.write_all(b"S").unwrap();
    // The handshake itself completes (it reveals nothing), but the session is closed at once.
    let est = frame::handshake(&mut s, true, &intruder, None).expect("handshake runs");
    let (_tx, mut rx) = frame::split(est.transport, s.try_clone().unwrap(), s.try_clone().unwrap());
    assert!(rx.recv().is_err(), "an unpaired device must not receive any message");
    let mut buf = [0u8; 1];
    assert_eq!(s.read(&mut buf).unwrap_or(0), 0);
}

#[test]
fn a_removed_device_is_dropped_and_cannot_reconnect() {
    let (a, b) = (node("dev-a"), node("dev-b"));
    pair(&a, &b);
    let id = a.engine.status().devices[0].id.clone();
    a.engine.remove_device(&id);
    wait("A no longer lists B", || a.engine.status().devices.is_empty());
    wait("session closed", || !b.engine.status().devices.iter().any(|d| d.connected));
    std::thread::sleep(Duration::from_secs(4)); // B keeps dialling; A must keep refusing
    assert!(a.engine.status().devices.is_empty());
    a.state.lock().unwrap().files.insert("after.md".into(), b"x".to_vec());
    a.engine.kick();
    std::thread::sleep(Duration::from_secs(2));
    assert!(!b.state.lock().unwrap().files.contains_key("after.md"));
}
