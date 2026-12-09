use std::collections::HashMap;

use noteforge_core::{sync, Error, ManualTime, Replica};

fn replica(device: &str, time: &ManualTime) -> Replica {
    Replica::new(device, Box::new(time.clone()))
}

/// What a store would hand back after a restart.
fn restart(r: &Replica, time: &ManualTime) -> Replica {
    Replica::restore(
        r.device(),
        Box::new(time.clone()),
        r.seq(),
        r.next_id(),
        r.checkpoints().clone(),
        r.changed_since(0),
    )
    .unwrap()
}

#[test]
fn restored_replica_has_same_notes_and_keeps_syncing() {
    let time = ManualTime::new(1_000);
    let mut laptop = replica("laptop", &time);
    let mut phone = replica("phone", &time);
    let id = laptop.create_note("Trip", "flights");
    sync(&mut laptop, &mut phone).unwrap();

    let mut laptop = restart(&laptop, &time);
    assert_eq!(laptop.note(&id).unwrap().body, "flights");
    assert_eq!(laptop.seq(), 1);

    // Checkpoints survived, so a repeat sync transfers nothing new.
    let (a, _) = sync(&mut laptop, &mut phone).unwrap();
    assert_eq!(a.applied, 0);

    // Edits after a restart still replicate.
    laptop.update_note(&id, |n| n.body = "flights, hotel".into()).unwrap();
    sync(&mut laptop, &mut phone).unwrap();
    assert_eq!(phone.note(&id).unwrap().body, "flights, hotel");
}

#[test]
fn ids_are_not_reused_after_restart() {
    let time = ManualTime::new(1_000);
    let mut r = replica("laptop", &time);
    let first = r.create_note("a", "");
    let mut r = restart(&r, &time);
    let second = r.create_note("b", "");
    assert_ne!(first, second);
}

#[test]
fn stamps_after_restart_sort_after_stored_ones_even_if_clock_went_back() {
    let time = ManualTime::new(5_000);
    let mut r = replica("laptop", &time);
    let id = r.create_note("a", "x");
    let before = r.get(&id).unwrap().stamp.clone();

    time.set(100); // system clock moved backwards while the app was closed
    let mut r = restart(&r, &time);
    r.update_note(&id, |n| n.body = "y".into()).unwrap();
    assert!(r.get(&id).unwrap().stamp > before);
}

#[test]
fn deleted_documents_survive_restart_as_tombstones() {
    let time = ManualTime::new(1_000);
    let mut r = replica("laptop", &time);
    let id = r.create_note("secret", "text");
    r.delete(&id).unwrap();
    let r = restart(&r, &time);
    assert!(r.note(&id).is_none());
    assert!(r.get(&id).unwrap().deleted);
}

#[test]
fn inconsistent_state_is_rejected() {
    let time = ManualTime::new(1_000);
    let mut r = replica("laptop", &time);
    r.create_note("a", "");
    let docs = r.changed_since(0);

    // Feed position beyond seq.
    let err = Replica::restore("laptop", Box::new(time.clone()), 0, 1, HashMap::new(), docs.clone());
    assert!(matches!(err, Err(Error::CorruptState(_))));

    // The same position twice.
    let mut dup = docs.clone();
    dup.push((1, dup[0].1.clone()));
    let err = Replica::restore("laptop", Box::new(time), 1, 1, HashMap::new(), dup);
    assert!(matches!(err, Err(Error::CorruptState(_))));
}
