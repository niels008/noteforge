//! Speech to text through the `noteforge-asr` helper.

use std::path::Path;

use serde_json::{json, Value};

use crate::helper::{helper_path, Helper};

#[derive(Clone, Debug)]
pub struct Piece {
    pub text: String,
    pub language: String,
}

pub struct Asr {
    h: Helper,
    next: u64,
}

impl Asr {
    pub fn start(model: &Path) -> Result<Asr, String> {
        let (h, _) = Helper::spawn(&helper_path("noteforge-asr"), &json!({ "model": model }))?;
        Ok(Asr { h, next: 1 })
    }

    /// `language` is "auto" or a code like "nl"; `prompt` is the end of the previous text, which helps names and spelling stay consistent.
    pub fn transcribe(&mut self, samples: &[f32], language: &str, prompt: &str) -> Result<Piece, String> {
        let id = self.next;
        self.next += 1;
        let mut raw = Vec::with_capacity(samples.len() * 4);
        for s in samples {
            raw.extend(s.to_le_bytes());
        }
        self.h.send_with(&json!({ "id": id, "samples": samples.len(), "language": language, "prompt": prompt }), &raw)?;
        let r: Value = self.h.read()?;
        if let Some(e) = r.get("error").and_then(Value::as_str) {
            return Err(e.to_string());
        }
        Ok(Piece { text: r["text"].as_str().unwrap_or("").trim().to_string(), language: r["language"].as_str().unwrap_or("").to_string() })
    }
}
