//! `cargo run -p noteforge-meet --example fetch -- <model id> <dir>`: downloads and verifies one model.
use std::sync::atomic::AtomicBool;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let m = noteforge_meet::models::find(&args[1]).expect("unknown model id");
    let cancel = AtomicBool::new(false);
    let mut last = 0u64;
    let r = noteforge_meet::models::download(std::path::Path::new(&args[2]), m, &cancel, &mut |d, t| {
        if d - last > 200 << 20 || d == t {
            last = d;
            eprintln!("{} / {} MB", d >> 20, t >> 20);
        }
    });
    println!("{r:?}");
}
