//! `NOTEFORGE_HELPER_DIR=target/release cargo run --release -p noteforge-meet --example e2e -- <asr model> <llm model> <16k mono f32 wav>…`
//! Feeds the audio through the real helpers and prints the finished note.
use std::sync::Arc;
use std::time::Instant;

use noteforge_meet::{asr::Asr, llm::Llm, session::*, summary};

fn samples(p: &str) -> Vec<f32> {
    let d = std::fs::read(p).unwrap();
    let i = d.windows(4).position(|w| w == b"data").unwrap();
    d[i + 8..].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let t0 = Instant::now();
    let asr = Asr::start(std::path::Path::new(&a[1])).expect("asr");
    println!("speech model ready in {:?}", t0.elapsed());
    let m = Meeting::new(Box::new(asr), Config { language: "auto".into(), audio_path: None, system_audio: false, vocabulary: vec![] }, Arc::new(|e| if let Event::Line(l) = e { println!("  live line: {:?}", l) }));
    for w in &a[3..] {
        let mut s = samples(w);
        s.extend(vec![0.0; 16_000]); // a pause between speakers
        m.feed(&s);
    }
    let t1 = Instant::now();
    let tr = m.finish().expect("transcript");
    println!("transcribed {} s of audio in {:?}, language {}", tr.duration_ms / 1000, t1.elapsed(), tr.language);
    let t2 = Instant::now();
    let mut llm = Llm::start(std::path::Path::new(&a[2])).expect("llm");
    println!("summary model ready in {:?} (context {})", t2.elapsed(), llm.n_ctx);
    let t3 = Instant::now();
    let mut n = 0;
    let s = summary::summarize(&mut llm, &tr, "", &[], false, &mut |_| n += 1).expect("summary");
    println!("summary written in {:?}\n\n{}", t3.elapsed(), summary::note_markdown("now", &tr, Some(&s), "", None, None));
}
