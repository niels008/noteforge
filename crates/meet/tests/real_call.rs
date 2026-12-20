//! A whole call through the real recording code and the real speech engine, from two audio files (your microphone and
//! the call's audio, 16 kHz mono little-endian f32). Not run by default:
//! `NOTEFORGE_HELPER_DIR=$PWD/target/release NF_ASR=/path/model.bin NF_ME=me.f32 NF_THEM=them.f32 cargo test -p noteforge-meet --test real_call -- --ignored --nocapture`
//! Prints one line per transcript line: `LINE<TAB>start_ms<TAB>speaker<TAB>text`.

use std::sync::Arc;

use noteforge_meet::asr::Asr;
use noteforge_meet::session::{Config, Meeting};

fn load(path: &str) -> Vec<f32> {
    std::fs::read(path).expect("audio file").chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

#[test]
#[ignore]
fn a_whole_call_is_transcribed_with_both_speakers() {
    let (Ok(model), Ok(me), Ok(them)) = (std::env::var("NF_ASR"), std::env::var("NF_ME"), std::env::var("NF_THEM")) else { return };
    let language = std::env::var("NF_LANG").unwrap_or_else(|_| "auto".into());
    let vocabulary: Vec<String> = std::env::var("NF_VOCAB").map(|v| noteforge_meet::vocab::parse(&v)).unwrap_or_default();
    let asr = Asr::start(std::path::Path::new(&model)).expect("speech engine starts");
    let cfg = Config { language, audio_path: None, system_audio: true, vocabulary };
    let m = Meeting::new(Box::new(asr), cfg, Arc::new(|_| {}));
    let (me, them) = (load(&me), load(&them));
    let block = 1600; // 100 ms
    let n = me.len().max(them.len());
    let mut i = 0;
    while i < n {
        let end = (i + block).min(n);
        if i < me.len() { m.feed(&me[i..end.min(me.len())]); }
        if i < them.len() { m.feed_system(&them[i..end.min(them.len())]); }
        i = end;
    }
    let t = m.finish().expect("transcript");
    for l in &t.lines {
        println!("LINE\t{}\t{}\t{}", l.start_ms, l.speaker, l.text.replace('\t', " "));
    }
    println!("LANG\t{}\tDURATION_MS\t{}", t.language, t.duration_ms);
}
