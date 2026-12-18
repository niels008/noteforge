//! `noteforge-asr`: speech to text for Noteforge, on this computer only.
//!
//! Protocol on stdin/stdout (every reply line starts with `NF:` so stray library output is ignored):
//! 1. first line, JSON: `{"model": "<path>", "threads": 4}` → `NF:{"ready":true}` or `NF:{"error":"…"}`
//! 2. then per chunk a JSON line `{"id":1,"samples":N,"language":"auto","prompt":"…"}` followed by N little-endian
//!    f32 samples (16 kHz mono) → `NF:{"id":1,"text":"…","language":"nl","segments":[{"start":0,"end":300,"text":"…"}]}`
//! End of input ends the program.

use std::io::{BufRead, BufReader, Read, Write};

use serde::{Deserialize, Serialize};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

#[derive(Deserialize)]
struct Hello {
    model: String,
    #[serde(default)]
    threads: Option<i32>,
}

#[derive(Deserialize)]
struct Job {
    id: u64,
    samples: usize,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    prompt: Option<String>,
}

#[derive(Serialize)]
struct Seg {
    start: i64,
    end: i64,
    text: String,
}

fn reply(v: serde_json::Value) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "NF:{v}");
    let _ = o.flush();
}

/// Whisper makes up words ("Thank you.", "Bedankt voor het kijken") for silence and noise; these are dropped.
fn looks_like_filler(t: &str) -> bool {
    let t = t.trim().trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    t.is_empty() || ["thank you", "thanks for watching", "bedankt", "bedankt voor het kijken", "you", "ondertitels ingediend door de amara.org gemeenschap"].contains(&t.as_str())
}

fn main() {
    whisper_rs::install_logging_hooks();
    let stdin = std::io::stdin();
    let mut input = BufReader::new(stdin.lock());
    let mut line = String::new();
    if input.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let hello: Hello = match serde_json::from_str(&line) {
        Ok(h) => h,
        Err(e) => return reply(serde_json::json!({ "error": format!("bad hello: {e}") })),
    };
    let ctx = match WhisperContext::new_with_params(&hello.model, WhisperContextParameters::default()) {
        Ok(c) => c,
        Err(e) => return reply(serde_json::json!({ "error": format!("cannot load the model: {e}") })),
    };
    let mut state = match ctx.create_state() {
        Ok(s) => s,
        Err(e) => return reply(serde_json::json!({ "error": format!("cannot start the model: {e}") })),
    };
    reply(serde_json::json!({ "ready": true }));
    let threads = hello.threads.unwrap_or_else(|| std::thread::available_parallelism().map(|n| n.get().min(8) as i32).unwrap_or(4));

    loop {
        line.clear();
        if input.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        let job: Job = match serde_json::from_str(&line) {
            Ok(j) => j,
            Err(e) => return reply(serde_json::json!({ "error": format!("bad job: {e}") })),
        };
        if job.samples > 16_000 * 60 * 10 {
            return reply(serde_json::json!({ "id": job.id, "error": "chunk too long" }));
        }
        let mut raw = vec![0u8; job.samples * 4];
        if input.read_exact(&mut raw).is_err() {
            return;
        }
        let samples: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        let lang = job.language.as_deref().filter(|l| *l != "auto");
        params.set_language(Some(lang.unwrap_or("auto")));
        params.set_n_threads(threads);
        params.set_translate(false);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_suppress_blank(true);
        params.set_no_speech_thold(0.6);
        if let Some(p) = job.prompt.as_deref().filter(|p| !p.is_empty()) {
            params.set_initial_prompt(p);
        }
        if let Err(e) = state.full(params, &samples) {
            reply(serde_json::json!({ "id": job.id, "error": format!("transcription failed: {e}") }));
            continue;
        }
        let mut segs = Vec::new();
        for s in state.as_iter() {
            let text = s.to_string().trim().to_string();
            if s.no_speech_probability() > 0.6 || looks_like_filler(&text) {
                continue;
            }
            segs.push(Seg { start: s.start_timestamp(), end: s.end_timestamp(), text });
        }
        let text = segs.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join(" ");
        let language = whisper_rs::get_lang_str(state.full_lang_id_from_state()).unwrap_or("");
        reply(serde_json::json!({ "id": job.id, "text": text, "language": language, "segments": segs }));
    }
}
