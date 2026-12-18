//! Summaries through the `noteforge-llm` helper.

use std::path::Path;

use serde_json::{json, Value};

use crate::helper::{helper_path, Helper};

pub struct Llm {
    h: Helper,
    next: u64,
    pub n_ctx: u32,
}

impl Llm {
    pub fn start(model: &Path) -> Result<Llm, String> {
        let (h, ready) = Helper::spawn(&helper_path("noteforge-llm"), &json!({ "model": model, "n_ctx": 16384 }))?;
        Ok(Llm { h, next: 1, n_ctx: ready["n_ctx"].as_u64().unwrap_or(8192) as u32 })
    }

    /// Runs one prompt and returns the whole answer; `on_token` sees the text as it is written.
    pub fn complete(&mut self, system: &str, user: &str, max_tokens: usize, on_token: &mut dyn FnMut(&str)) -> Result<String, String> {
        let id = self.next;
        self.next += 1;
        self.h.send(&json!({ "id": id, "system": system, "user": user, "max_tokens": max_tokens }))?;
        let mut all = String::new();
        loop {
            let r: Value = self.h.read()?;
            if let Some(e) = r.get("error").and_then(Value::as_str) {
                return Err(e.to_string());
            }
            if let Some(t) = r.get("token").and_then(Value::as_str) {
                all.push_str(t);
                on_token(t);
            }
            if r.get("done").and_then(Value::as_bool) == Some(true) {
                return Ok(all);
            }
        }
    }
}
