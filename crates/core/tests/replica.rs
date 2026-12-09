use std::collections::{HashMap, HashSet};

use noteforge_core::{
    sync, ApplyOutcome, Body, Doc, Error, ManualTime, Peer, Replica, Stamp, SyncReport,
};

fn replica(name: &str, time: &ManualTime) -> Replica {
    Replica::new(name, Box::new(time.clone()))
}

/// Canonical text form of every document, for comparing replicas.
fn snapshot(r: &Replica) -> Vec<String> {
    r.docs()
        .map(|d| format!("{}|{:?}|{}|{:?}", d.id, d.vv, d.deleted, d.body))
        .collect()
}

// ---- local behaviour ---------------------------------------------------------------------------

#[test]
fn create_update_search_and_order() {
    let time = ManualTime::new(1_000);
    let mut r = replica("laptop", &time);
    let a = r.create_note("Groceries", "milk, eggs");
    time.advance(10);
    let b = r.create_note("Rust plan", "Write the sync core");
    time.advance(10);
    r.update_note(&a, |n| n.body.push_str(", coffee")).unwrap();

    let order: Vec<&str> = r.notes().iter().map(|(id, _)| *id).collect();
    assert_eq!(
        order,
        vec![a.as_str(), b.as_str()],
        "most recently edited first"
    );
    assert_eq!(r.search("COFFEE").len(), 1);
    assert_eq!(r.search("sync").len(), 1);
    assert!(r.search("nothing like this").is_empty());
}

#[test]
fn update_rejects_missing_and_non_note_documents() {
    let time = ManualTime::new(1);
    let mut r = replica("laptop", &time);
    let book = r.create_book("Work", None);
    assert_eq!(
        r.update_note(&book, |_| {}),
        Err(Error::WrongKind(book.clone()))
    );
    assert_eq!(
        r.update_note("note:ghost", |_| {}),
        Err(Error::NotFound("note:ghost".into()))
    );
}

#[test]
fn delete_leaves_a_blank_tombstone() {
    let time = ManualTime::new(1);
    let mut r = replica("laptop", &time);
    let id = r.create_note("Secret", "hunter2");
    r.delete(&id).unwrap();

    assert!(r.note(&id).is_none());
    assert!(r.notes().is_empty());
    assert!(r.search("hunter2").is_empty());
    let tomb = r.get(&id).expect("tombstone kept so the delete can sync");
    assert!(tomb.deleted);
    match &tomb.body {
        Body::Note(n) => assert!(n.title.is_empty() && n.body.is_empty()),
        other => panic!("kind changed: {other:?}"),
    }
    assert_eq!(r.delete(&id), Err(Error::NotFound(id)));
}

// ---- two-device sync ---------------------------------------------------------------------------

#[test]
fn new_and_edited_notes_flow_both_ways_without_conflicts() {
    let t = ManualTime::new(1_000);
    let mut laptop = replica("laptop", &t);
    let mut phone = replica("phone", &t);

    let id = laptop.create_note("Plan", "v1");
    let (_, to_phone) = sync(&mut laptop, &mut phone).unwrap();
    assert_eq!(to_phone.applied, 1);
    assert_eq!(phone.note(&id).unwrap().body, "v1");

    t.advance(10);
    phone.update_note(&id, |n| n.body = "v2".into()).unwrap();
    let (to_laptop, _) = sync(&mut laptop, &mut phone).unwrap();
    assert!(to_laptop.conflicts.is_empty());
    assert_eq!(laptop.note(&id).unwrap().body, "v2");
    assert_eq!(snapshot(&laptop), snapshot(&phone));
}

#[test]
fn sync_is_idempotent() {
    let t = ManualTime::new(1_000);
    let mut a = replica("a", &t);
    let mut b = replica("b", &t);
    a.create_note("one", "1");
    b.create_note("two", "2");
    sync(&mut a, &mut b).unwrap();
    let before = (snapshot(&a), snapshot(&b));

    let (r1, r2) = sync(&mut a, &mut b).unwrap();
    for report in [r1, r2] {
        assert_eq!(
            report.applied, 0,
            "a repeat sync must change nothing: {report:?}"
        );
        assert!(report.conflicts.is_empty());
    }
    assert_eq!((snapshot(&a), snapshot(&b)), before);
}

#[test]
fn concurrent_edits_keep_the_later_one_and_preserve_the_other_as_a_copy() {
    let t = ManualTime::new(1_000);
    let mut laptop = replica("laptop", &t);
    let mut phone = replica("phone", &t);
    let id = laptop.create_note("Trip", "Book flights");
    sync(&mut laptop, &mut phone).unwrap();

    // Both go offline and edit the same note.
    t.advance(100);
    laptop
        .update_note(&id, |n| n.body = "Book flights and hotel".into())
        .unwrap();
    t.advance(100);
    phone
        .update_note(&id, |n| n.body = "Book flights, skip hotel".into())
        .unwrap();

    let (laptop_pull, phone_pull) = sync(&mut laptop, &mut phone).unwrap();
    assert_eq!(laptop_pull.conflicts.len(), 1);
    assert!(
        phone_pull.conflicts.is_empty(),
        "phone just receives the resolution"
    );

    for r in [&laptop, &phone] {
        assert_eq!(
            r.note(&id).unwrap().body,
            "Book flights, skip hotel",
            "phone edited later"
        );
        let all = r.notes();
        assert_eq!(all.len(), 2);
        let copy = all
            .iter()
            .find(|(cid, _)| *cid != id.as_str())
            .map(|(_, n)| *n)
            .unwrap();
        assert_eq!(copy.body, "Book flights and hotel");
        assert!(copy.title.contains("conflict from laptop"));
    }
    assert_eq!(snapshot(&laptop), snapshot(&phone));

    // And it stays settled.
    let (r1, r2) = sync(&mut laptop, &mut phone).unwrap();
    assert_eq!(r1.applied + r2.applied, 0);
}

#[test]
fn identical_concurrent_edits_do_not_create_a_copy() {
    let t = ManualTime::new(1_000);
    let mut a = replica("a", &t);
    let mut b = replica("b", &t);
    let id = a.create_note("Same", "x");
    sync(&mut a, &mut b).unwrap();
    t.advance(5);
    a.update_note(&id, |n| n.body = "same text".into()).unwrap();
    b.update_note(&id, |n| n.body = "same text".into()).unwrap();
    sync(&mut a, &mut b).unwrap();
    assert_eq!(a.notes().len(), 1);
    assert_eq!(snapshot(&a), snapshot(&b));
}

#[test]
fn a_later_delete_wins_but_the_concurrent_edit_survives_as_a_copy() {
    let t = ManualTime::new(1_000);
    let mut a = replica("a", &t);
    let mut b = replica("b", &t);
    let id = a.create_note("Draft", "original");
    sync(&mut a, &mut b).unwrap();

    t.advance(10);
    b.update_note(&id, |n| n.body = "important rewrite".into())
        .unwrap();
    t.advance(10);
    a.delete(&id).unwrap();
    sync(&mut a, &mut b).unwrap();

    for r in [&a, &b] {
        assert!(r.note(&id).is_none(), "the later delete wins");
        let notes = r.notes();
        assert_eq!(notes.len(), 1, "the rewrite is not silently lost");
        assert_eq!(notes[0].1.body, "important rewrite");
    }
    assert_eq!(snapshot(&a), snapshot(&b));
}

#[test]
fn a_later_edit_beats_an_earlier_delete_and_resurrects_the_note() {
    let t = ManualTime::new(1_000);
    let mut a = replica("a", &t);
    let mut b = replica("b", &t);
    let id = a.create_note("Draft", "original");
    sync(&mut a, &mut b).unwrap();

    t.advance(10);
    a.delete(&id).unwrap();
    t.advance(10);
    b.update_note(&id, |n| n.body = "kept".into()).unwrap();
    sync(&mut a, &mut b).unwrap();

    for r in [&a, &b] {
        assert_eq!(r.note(&id).unwrap().body, "kept");
        assert_eq!(r.notes().len(), 1);
    }
    assert_eq!(snapshot(&a), snapshot(&b));
}

#[test]
fn clock_skew_does_not_break_convergence_or_causal_order() {
    // The phone's clock runs an hour ahead. Its edit is causally *after* the laptop's, so it must
    // still win; and the laptop's later edit must sort after what it has already seen.
    let laptop_t = ManualTime::new(1_000_000);
    let phone_t = ManualTime::new(1_000_000 + 3_600_000);
    let mut laptop = replica("laptop", &laptop_t);
    let mut phone = replica("phone", &phone_t);

    let id = laptop.create_note("Skew", "laptop v1");
    sync(&mut laptop, &mut phone).unwrap();
    phone
        .update_note(&id, |n| n.body = "phone v2".into())
        .unwrap();
    sync(&mut laptop, &mut phone).unwrap();
    laptop_t.advance(1_000);
    laptop
        .update_note(&id, |n| n.body = "laptop v3".into())
        .unwrap();
    sync(&mut laptop, &mut phone).unwrap();

    assert_eq!(phone.note(&id).unwrap().body, "laptop v3");
    assert_eq!(
        laptop.notes().len(),
        1,
        "causal updates never create conflict copies"
    );
    assert_eq!(snapshot(&laptop), snapshot(&phone));
}

// ---- envelope boundary -------------------------------------------------------------------------

#[test]
fn corrupt_payloads_are_rejected_without_changing_state() {
    let t = ManualTime::new(1);
    let mut a = replica("a", &t);
    let b = {
        let mut b = replica("b", &t);
        b.create_note("hi", "there");
        b
    };
    let mut env = b.changes_since(0).envelopes.remove(0);
    env.payload.truncate(3);
    assert!(matches!(a.apply_remote(env), Err(Error::Codec(_))));
    assert!(a.notes().is_empty());
}

#[test]
fn change_feed_lists_each_document_once_at_its_latest_version() {
    let t = ManualTime::new(1);
    let mut r = replica("a", &t);
    let id = r.create_note("x", "1");
    r.update_note(&id, |n| n.body = "2".into()).unwrap();
    r.update_note(&id, |n| n.body = "3".into()).unwrap();
    let batch = r.changes_since(0);
    assert_eq!(batch.envelopes.len(), 1);
    assert_eq!(batch.last_seq, 3);
    let doc = Doc::open(batch.envelopes[0].clone()).unwrap();
    match doc.body {
        Body::Note(n) => assert_eq!(n.body, "3"),
        other => panic!("{other:?}"),
    }
    assert!(r.changes_since(3).envelopes.is_empty());
}

#[test]
fn applying_an_older_version_is_ignored() {
    let t = ManualTime::new(1);
    let mut a = replica("a", &t);
    let id = a.create_note("x", "1");
    let old = a.changes_since(0).envelopes.remove(0);
    a.update_note(&id, |n| n.body = "2".into()).unwrap();
    assert_eq!(a.apply_remote(old).unwrap(), ApplyOutcome::Ignored);
    assert_eq!(a.note(&id).unwrap().body, "2");
}

// ---- many replicas -----------------------------------------------------------------------------

fn two_mut<T>(items: &mut [T], i: usize, j: usize) -> (&mut T, &mut T) {
    assert_ne!(i, j);
    if i < j {
        let (left, right) = items.split_at_mut(j);
        (&mut left[i], &mut right[0])
    } else {
        let (left, right) = items.split_at_mut(i);
        (&mut right[0], &mut left[j])
    }
}

/// Sync every pair until nothing changes; returns how many conflicts were resolved on the way.
fn converge(replicas: &mut [Replica]) -> usize {
    let mut conflicts = 0;
    for _round in 0..12 {
        let mut changed = 0;
        for i in 0..replicas.len() {
            for j in 0..replicas.len() {
                if i == j {
                    continue;
                }
                let (a, b) = two_mut(replicas, i, j);
                let (ra, rb): (SyncReport, SyncReport) = sync(a, b).unwrap();
                changed += ra.applied + rb.applied;
                conflicts += ra.conflicts.len() + rb.conflicts.len();
            }
        }
        if changed == 0 {
            return conflicts;
        }
    }
    panic!("replicas did not reach a stable state");
}

/// Tiny deterministic generator so the test needs no external crates.
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

/// Remember the write with the largest stamp per document: the state every replica must end in.
fn record(latest: &mut HashMap<String, (Stamp, bool, Body)>, r: &Replica, id: &str) {
    let doc = r.get(id).expect("document just written");
    let newer = latest
        .get(id)
        .is_none_or(|(stamp, _, _)| doc.stamp > *stamp);
    if newer {
        latest.insert(
            id.to_string(),
            (doc.stamp.clone(), doc.deleted, doc.body.clone()),
        );
    }
}

#[test]
fn three_replicas_with_skewed_clocks_converge_after_random_offline_work() {
    let mut conflicts_seen = 0;
    for seed in 1..=60u64 {
        let times = [
            ManualTime::new(1_000),
            ManualTime::new(5_000_000),
            ManualTime::new(100),
        ];
        let names = ["a", "b", "c"];
        let mut replicas: Vec<Replica> = (0..3).map(|i| replica(names[i], &times[i])).collect();
        let mut rng = Lcg(seed);
        let mut latest: HashMap<String, (Stamp, bool, Body)> = HashMap::new();

        // Start from a few notes every device already has, so offline edits can truly collide.
        for n in 0..4 {
            let id = replicas[0].create_note(&format!("shared {n}"), "start");
            record(&mut latest, &replicas[0], &id);
        }
        converge(&mut replicas);

        for step in 0..60 {
            let who = rng.below(3);
            times[who].advance(1 + rng.below(50) as u64);
            let ids: Vec<String> = replicas[who]
                .notes()
                .iter()
                .map(|(id, _)| id.to_string())
                .collect();
            match rng.below(10) {
                0..=2 => {
                    let id = replicas[who].create_note(&format!("note {step}"), "new");
                    record(&mut latest, &replicas[who], &id);
                }
                3..=6 if !ids.is_empty() => {
                    let id = &ids[rng.below(ids.len())];
                    let text = format!("edit {step} by {}", names[who]);
                    replicas[who].update_note(id, |n| n.body = text).unwrap();
                    record(&mut latest, &replicas[who], id);
                }
                7 if !ids.is_empty() => {
                    let id = &ids[rng.below(ids.len())];
                    replicas[who].delete(id).unwrap();
                    record(&mut latest, &replicas[who], id);
                }
                _ => {
                    let other = (who + 1 + rng.below(2)) % 3;
                    let (a, b) = two_mut(&mut replicas, who, other);
                    let (ra, rb) = sync(a, b).unwrap();
                    conflicts_seen += ra.conflicts.len() + rb.conflicts.len();
                }
            }
        }

        conflicts_seen += converge(&mut replicas);

        // 1. Every replica holds exactly the same documents.
        let reference = snapshot(&replicas[0]);
        for r in &replicas[1..] {
            assert_eq!(snapshot(r), reference, "seed {seed}: replicas diverged");
        }

        // 2. Last writer wins: each document ends as its largest-stamp write.
        for (id, (stamp, deleted, body)) in &latest {
            let doc = replicas[0]
                .get(id)
                .unwrap_or_else(|| panic!("seed {seed}: {id} missing"));
            assert_eq!(
                (&doc.stamp, doc.deleted, &doc.body),
                (stamp, *deleted, body),
                "seed {seed}: {id} is not its latest write"
            );
        }

        // 3. A losing edit is preserved at most once, however many replicas resolved it.
        let mut seen = HashSet::new();
        for doc in replicas[0].docs() {
            if let Some((origin, _)) = doc.id.split_once("~c") {
                assert!(
                    seen.insert((origin.to_string(), doc.stamp.clone())),
                    "seed {seed}: duplicate conflict copy {}",
                    doc.id
                );
            }
        }
    }
    // Guard against a test that passes only because nothing ever conflicts.
    assert!(
        conflicts_seen >= 50,
        "random scenario produced only {conflicts_seen} conflicts"
    );
}

#[test]
fn independent_resolutions_of_the_same_conflict_agree() {
    let t = ManualTime::new(1_000);
    let mut a = replica("a", &t);
    let mut b = replica("b", &t);
    let mut c = replica("c", &t);
    let id = a.create_note("Doc", "base");
    sync(&mut a, &mut b).unwrap();
    sync(&mut a, &mut c).unwrap();

    t.advance(10);
    a.update_note(&id, |n| n.body = "from a".into()).unwrap();
    t.advance(10);
    b.update_note(&id, |n| n.body = "from b".into()).unwrap();

    // C and A each meet the two edits separately, without seeing each other's resolution.
    c.pull_from(&a).unwrap();
    let c_resolution = c.pull_from(&b).unwrap();
    let a_resolution = a.pull_from(&b).unwrap();
    assert_eq!(c_resolution.conflicts.len(), 1);
    assert_eq!(a_resolution.conflicts.len(), 1);

    let (r1, r2) = sync(&mut a, &mut c).unwrap();
    assert_eq!(
        r1.applied + r2.applied,
        0,
        "identical resolutions must be equal"
    );
    assert_eq!(a.notes().len(), 2, "winner plus exactly one preserved copy");
    assert_eq!(snapshot(&a), snapshot(&c));

    sync(&mut a, &mut b).unwrap();
    assert_eq!(snapshot(&a), snapshot(&b));
    assert_eq!(a.note(&id).unwrap().body, "from b");
}
