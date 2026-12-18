//! Talking to a helper program (`noteforge-asr`, `noteforge-llm`): JSON lines, every reply prefixed `NF:`.
//! Library chatter on the same pipe is ignored, and the child is killed when this handle is dropped.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::Value;

pub struct Helper {
    child: Child,
    stdin: Option<ChildStdin>,
    out: BufReader<ChildStdout>,
}

/// Where a helper lives: next to the app's own executable (macOS bundle, development builds), in a `helpers`
/// folder of the app's resources (Windows, Linux), or in `NOTEFORGE_HELPER_DIR` (development and tests).
pub fn helper_path(name: &str) -> PathBuf {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    if let Some(dir) = std::env::var_os("NOTEFORGE_HELPER_DIR") {
        return PathBuf::from(dir).join(file);
    }
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    [dir.join(&file), dir.join("helpers").join(&file), dir.join("../lib/Noteforge/helpers").join(&file), dir.join("../Resources/helpers").join(&file)]
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| dir.join(&file))
}

/// Parses one protocol line; anything without the `NF:` prefix is not ours.
pub fn parse_line(line: &str) -> Option<Value> {
    serde_json::from_str(line.trim_end().strip_prefix("NF:")?).ok()
}

impl Helper {
    pub fn spawn(program: &Path, hello: &Value) -> Result<(Helper, Value), String> {
        if !program.exists() {
            return Err(format!("the helper {} is missing from the app", program.file_name().and_then(|n| n.to_str()).unwrap_or("?")));
        }
        let mut child = Command::new(program).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("cannot start the helper: {e}"))?;
        let stdin = child.stdin.take();
        let out = BufReader::new(child.stdout.take().ok_or("no helper output")?);
        let mut h = Helper { child, stdin, out };
        h.send(hello)?;
        let ready = h.read()?;
        if let Some(e) = ready.get("error").and_then(Value::as_str) {
            return Err(e.to_string());
        }
        Ok((h, ready))
    }

    pub fn send(&mut self, v: &Value) -> Result<(), String> {
        self.send_with(v, &[])
    }

    /// A JSON line followed by raw bytes (the audio of one chunk).
    pub fn send_with(&mut self, v: &Value, raw: &[u8]) -> Result<(), String> {
        let w = self.stdin.as_mut().ok_or("helper closed")?;
        writeln!(w, "{v}").and_then(|_| w.write_all(raw)).and_then(|_| w.flush()).map_err(|_| "the helper stopped unexpectedly".to_string())
    }

    pub fn read(&mut self) -> Result<Value, String> {
        let mut line = String::new();
        loop {
            line.clear();
            if self.out.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
                return Err("the helper stopped unexpectedly".into());
            }
            if let Some(v) = parse_line(&line) {
                return Ok(v);
            }
        }
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        self.stdin.take(); // end of input is the polite way to stop
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_prefixed_lines_are_replies() {
        assert_eq!(parse_line("NF:{\"ready\":true}\n").unwrap()["ready"], true);
        assert!(parse_line("ggml_metal_init: loaded").is_none());
        assert!(parse_line("NF:not json").is_none());
    }

    #[test]
    fn a_missing_helper_is_a_clear_error() {
        let e = Helper::spawn(Path::new("/nonexistent/noteforge-asr"), &serde_json::json!({})).err().unwrap();
        assert!(e.contains("missing"), "{e}");
    }
}
