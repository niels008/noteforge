//! `noteforge-llm`: writes meeting summaries with a local model (llama.cpp), on this computer only.
//!
//! Protocol on stdin/stdout (every reply line starts with `NF:`):
//! 1. first line, JSON: `{"model": "<path>", "n_ctx": 16384}` → `NF:{"ready":true,"n_ctx":16384}` or `NF:{"error":"…"}`
//! 2. per request a JSON line `{"id":1,"system":"…","user":"…","max_tokens":1500}` → a stream of
//!    `NF:{"id":1,"token":"…"}` lines, then `NF:{"id":1,"done":true}` (or `{"id":1,"error":"…"}`).
//! End of input ends the program, which frees the model's memory.

use std::io::{BufRead, Write};
use std::num::NonZeroU32;

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::model::{LlamaChatMessage, LlamaModel};
use llama_cpp_2::sampling::LlamaSampler;
use serde::Deserialize;

#[derive(Deserialize)]
struct Hello {
    model: String,
    #[serde(default)]
    n_ctx: Option<u32>,
}

#[derive(Deserialize)]
struct Job {
    id: u64,
    system: String,
    user: String,
    #[serde(default)]
    max_tokens: Option<usize>,
}

fn reply(v: serde_json::Value) {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "NF:{v}");
    let _ = o.flush();
}

/// Chat formats llama.cpp's built-in matcher may not know, chosen by what the model's own template contains.
fn by_markers(template: &str, system: &str, user: &str) -> String {
    if template.contains("<|turn>") {
        // Gemma 4
        format!("<|turn>system\n{system}<turn|>\n<|turn>user\n{user}<turn|>\n<|turn>model\n")
    } else if template.contains("<start_of_turn>") {
        // Gemma 1 to 3 have no system role: it goes in the first user turn
        format!("<start_of_turn>user\n{system}\n\n{user}<end_of_turn>\n<start_of_turn>model\n")
    } else {
        // ChatML (Qwen and many others)
        format!("<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n")
    }
}

/// The model's own template when llama.cpp understands it, otherwise the format its markers point to.
fn prompt(model: &LlamaModel, system: &str, user: &str) -> String {
    let template = model.chat_template(None).ok();
    let built = (|| {
        let msgs = [LlamaChatMessage::new("system".into(), system.into()).ok()?, LlamaChatMessage::new("user".into(), user.into()).ok()?];
        model.apply_chat_template(template.as_ref()?, &msgs, true).ok()
    })();
    built.unwrap_or_else(|| by_markers(&template.and_then(|t| t.to_string().ok()).unwrap_or_default(), system, user))
}

fn main() {
    let mut input = std::io::BufReader::new(std::io::stdin().lock());
    let mut line = String::new();
    if input.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let hello: Hello = match serde_json::from_str(&line) {
        Ok(h) => h,
        Err(e) => return reply(serde_json::json!({ "error": format!("bad hello: {e}") })),
    };
    let mut backend = match LlamaBackend::init() {
        Ok(b) => b,
        Err(e) => return reply(serde_json::json!({ "error": format!("cannot start the engine: {e}") })),
    };
    backend.void_logs();
    let model = match LlamaModel::load_from_file(&backend, &hello.model, &LlamaModelParams::default().with_n_gpu_layers(999)) {
        Ok(m) => m,
        Err(e) => return reply(serde_json::json!({ "error": format!("cannot load the model: {e}") })),
    };
    let n_ctx = hello.n_ctx.unwrap_or(16384).min(model.n_ctx_train().max(2048));
    let threads = std::thread::available_parallelism().map(|n| n.get().min(8) as i32).unwrap_or(4);
    let params = LlamaContextParams::default().with_n_ctx(NonZeroU32::new(n_ctx)).with_n_batch(2048).with_n_threads(threads).with_n_threads_batch(threads);
    let mut ctx = match model.new_context(&backend, params) {
        Ok(c) => c,
        Err(e) => return reply(serde_json::json!({ "error": format!("cannot start the model: {e}") })),
    };
    reply(serde_json::json!({ "ready": true, "n_ctx": n_ctx }));

    loop {
        line.clear();
        if input.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        let job: Job = match serde_json::from_str(&line) {
            Ok(j) => j,
            Err(e) => return reply(serde_json::json!({ "error": format!("bad job: {e}") })),
        };
        let id = job.id;
        let fail = |m: String| reply(serde_json::json!({ "id": id, "error": m }));
        let text = prompt(&model, &job.system, &job.user);
        let tokens = model.vocab().tokenize(text.as_bytes(), true, true);
        let max_new = job.max_tokens.unwrap_or(1500);
        if tokens.len() + max_new + 8 > n_ctx as usize {
            fail(format!("the text is too long for this model ({} tokens, room for {})", tokens.len(), n_ctx as usize - max_new - 8));
            continue;
        }
        ctx.clear_kv_cache();
        let mut batch = LlamaBatch::new(2048, 1);
        let mut pos = 0i32;
        let mut failed = None;
        for chunk in tokens.chunks(2048) {
            batch.clear();
            for (i, t) in chunk.iter().enumerate() {
                let last = pos as usize + 1 == tokens.len();
                if batch.add(*t, pos, &[0], last && i == chunk.len() - 1).is_err() {
                    failed = Some("batch error".to_string());
                }
                pos += 1;
            }
            if failed.is_none() {
                if let Err(e) = ctx.decode(&mut batch) {
                    failed = Some(format!("decode failed: {e}"));
                }
            }
            if failed.is_some() {
                break;
            }
        }
        if let Some(m) = failed {
            fail(m);
            continue;
        }
        let mut sampler = LlamaSampler::chain_simple([LlamaSampler::top_k(40), LlamaSampler::top_p(0.9, 1), LlamaSampler::temp(0.3), LlamaSampler::dist(1234)]);
        let vocab = model.vocab();
        let mut pending: Vec<u8> = Vec::new();
        let mut last_idx = batch.n_tokens() - 1;
        let mut ok = true;
        for _ in 0..max_new {
            let tok = sampler.sample(&ctx, last_idx);
            sampler.accept(tok);
            if vocab.is_eog(tok) {
                break;
            }
            pending.extend(vocab.token_to_piece(tok, false, None));
            // send only complete UTF-8 so a multi-byte character is never split across two messages
            match std::str::from_utf8(&pending) {
                Ok(s) => {
                    reply(serde_json::json!({ "id": id, "token": s }));
                    pending.clear();
                }
                Err(e) if e.error_len().is_none() => {}
                Err(_) => pending.clear(),
            }
            batch.clear();
            if batch.add(tok, pos, &[0], true).is_err() {
                ok = false;
                break;
            }
            pos += 1;
            last_idx = 0;
            if ctx.decode(&mut batch).is_err() {
                ok = false;
                break;
            }
        }
        if ok {
            reply(serde_json::json!({ "id": id, "done": true }));
        } else {
            fail("generation failed".into());
        }
    }
}
