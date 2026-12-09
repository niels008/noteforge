//! Demo: a laptop and a phone edit the same note while offline, then sync.
//!
//! Run with `cargo run -p noteforge-cli`.

use noteforge_core::{sync, ManualTime, Replica, SyncReport};

fn main() {
    let laptop_time = ManualTime::new(1_700_000_000_000);
    let phone_time = ManualTime::new(1_700_000_000_000);
    let mut laptop = Replica::new("laptop", Box::new(laptop_time.clone()));
    let mut phone = Replica::new("phone", Box::new(phone_time.clone()));

    step("1. The laptop writes a note and syncs; the phone receives it");
    let id = laptop.create_note("Weekend trip", "- [ ] book flights");
    let result = sync(&mut laptop, &mut phone).expect("sync failed");
    print_sync("laptop <-> phone", &result);
    show("phone", &phone);

    step("2. Both devices go offline and edit the same note");
    laptop_time.advance(60_000);
    laptop
        .update_note(&id, |n| n.body.push_str("\n- [ ] reserve a hotel"))
        .unwrap();
    phone_time.advance(120_000);
    phone
        .update_note(&id, |n| n.body.push_str("\n- [ ] pack the car"))
        .unwrap();
    show("laptop (offline)", &laptop);
    show("phone (offline)", &phone);

    step("3. They reconnect and sync");
    let result = sync(&mut laptop, &mut phone).expect("sync failed");
    print_sync("laptop <-> phone", &result);
    show("laptop", &laptop);
    show("phone", &phone);

    step("4. Syncing again changes nothing");
    let result = sync(&mut laptop, &mut phone).expect("sync failed");
    print_sync("laptop <-> phone", &result);

    step("5. Search");
    for (id, note) in phone.search("hotel") {
        println!("  hit {id}: {}", note.title);
    }
}

fn step(title: &str) {
    println!("\n== {title} ==");
}

fn show(label: &str, replica: &Replica) {
    println!("  [{label}]");
    for (id, note) in replica.notes() {
        println!("    {id}  \"{}\"", note.title);
        for line in note.body.lines() {
            println!("        {line}");
        }
    }
}

fn print_sync(label: &str, (first, second): &(SyncReport, SyncReport)) {
    println!(
        "  {label}: pulled {} + {} changes, {} applied, {} conflict(s)",
        first.received,
        second.received,
        first.applied + second.applied,
        first.conflicts.len() + second.conflicts.len()
    );
    for (doc, copy) in first.conflicts.iter().chain(second.conflicts.iter()) {
        match copy {
            Some(copy) => println!("    conflict on {doc}: losing text kept as {copy}"),
            None => println!("    conflict on {doc}: resolved, nothing to preserve"),
        }
    }
}
