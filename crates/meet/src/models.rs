//! The models Noteforge can download, pinned by URL and SHA-256 (the same pinned builds Yogurt uses, MIT
//! licensed catalog). Nothing is trusted until its hash matches: a download goes to `<name>.part`, is hashed,
//! and only then renamed to its final name, so a file with the final name is a verified file.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use sha2::{Digest, Sha256};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// Speech to text (whisper.cpp).
    Asr,
    /// Summaries (llama.cpp).
    Llm,
}

#[derive(Clone, Copy, Debug)]
pub struct Model {
    pub id: &'static str,
    pub kind: Kind,
    pub name: &'static str,
    pub license: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
    /// Memory this computer should have to run it comfortably.
    pub min_ram_gb: u64,
}

pub const CATALOG: &[Model] = &[
    Model { id: "whisper-small-q5_1", kind: Kind::Asr, name: "Whisper small", license: "MIT", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin", sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb", bytes: 190_085_487, min_ram_gb: 0 },
    Model { id: "whisper-large-v3-turbo-q5_0", kind: Kind::Asr, name: "Whisper large v3 turbo (most accurate)", license: "MIT", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin", sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", bytes: 574_041_195, min_ram_gb: 8 },
    Model { id: "whisper-base-q5_1", kind: Kind::Asr, name: "Whisper base (faster, less accurate)", license: "MIT", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin", sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898", bytes: 59_707_625, min_ram_gb: 0 },
    Model { id: "gemma-4-e4b", kind: Kind::Llm, name: "Gemma 4 E4B (best summaries)", license: "Apache-2.0", url: "https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf/resolve/4b4a2c1d584be7264f87aac328a1bc739ce81b6c/gemma-4-E4B_q4_0-it.gguf", sha256: "676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee", bytes: 5_530_000_000, min_ram_gb: 16 },
    Model { id: "gemma-4-e2b", kind: Kind::Llm, name: "Gemma 4 E2B (smaller)", license: "Apache-2.0", url: "https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf/resolve/675cff42a74c774d6cb76f76d8eacb49b48c9b93/gemma-4-E2B_q4_0-it.gguf", sha256: "fa401b55b07ee70a54c6dae3903c783a6e65064312529ea57175cb5f8dec6634", bytes: 3_600_000_000, min_ram_gb: 8 },
    Model { id: "qwen3-1.7b", kind: Kind::Llm, name: "Qwen3 1.7B (smallest)", license: "Apache-2.0", url: "https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf", sha256: "061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a", bytes: 1_830_000_000, min_ram_gb: 0 },
];

/// This computer's memory in GB, to pick a summary model it can run; 8 when it cannot be read.
pub fn system_ram_gb() -> u64 {
    #[cfg(target_os = "macos")]
    let bytes = std::process::Command::new("sysctl").args(["-n", "hw.memsize"]).output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.trim().parse::<u64>().ok());
    #[cfg(target_os = "linux")]
    let bytes = std::fs::read_to_string("/proc/meminfo").ok().and_then(|s| s.lines().find(|l| l.starts_with("MemTotal:")).and_then(|l| l.split_whitespace().nth(1)?.parse::<u64>().ok())).map(|kb| kb * 1024);
    #[cfg(target_os = "windows")]
    let bytes = std::process::Command::new("powershell").args(["-NoProfile", "-Command", "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory"]).output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.trim().parse::<u64>().ok());
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    let bytes: Option<u64> = None;
    bytes.map(|b| b >> 30).filter(|g| *g > 0).unwrap_or(8)
}

pub fn find(id: &str) -> Option<&'static Model> {
    CATALOG.iter().find(|m| m.id == id)
}

/// The best summary model this much memory can run (Gemma 4 E4B first, then smaller).
pub fn recommended_llm(ram_gb: u64) -> &'static Model {
    CATALOG.iter().filter(|m| m.kind == Kind::Llm).find(|m| ram_gb >= m.min_ram_gb).unwrap_or_else(|| find("qwen3-1.7b").unwrap())
}

/// The most accurate speech model this much memory runs comfortably (Whisper large v3 turbo from 8 GB), else Whisper small.
pub fn recommended_asr(ram_gb: u64) -> &'static Model {
    let turbo = find("whisper-large-v3-turbo-q5_0").unwrap();
    if ram_gb >= turbo.min_ram_gb { turbo } else { find("whisper-small-q5_1").unwrap() }
}

pub fn path(dir: &Path, m: &Model) -> PathBuf {
    let ext = if m.kind == Kind::Asr { "bin" } else { "gguf" };
    dir.join(format!("{}.{ext}", m.id))
}

/// A file with the final name exists only after its hash matched; the size check catches a truncated copy.
pub fn is_installed(dir: &Path, m: &Model) -> bool {
    fs::metadata(path(dir, m)).map(|f| f.len() > 0).unwrap_or(false)
}

pub fn remove(dir: &Path, m: &Model) {
    let p = path(dir, m);
    let _ = fs::remove_file(&p);
    let _ = fs::remove_file(part_path(&p));
}

fn part_path(p: &Path) -> PathBuf {
    let mut s = p.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

pub fn sha256_file(p: &Path) -> Result<String, String> {
    let mut f = File::open(p).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Downloads a model into `dir` (resuming a partial file, and retrying a stalled connection a few times),
/// verifies it, and gives it its final name. `progress(done, total)` is called as bytes arrive. Returns an
/// error if `cancel` is set (the partial file stays so it can be resumed).
pub fn download(dir: &Path, m: &Model, cancel: &AtomicBool, progress: &mut dyn FnMut(u64, u64)) -> Result<(), String> {
    let mut tries = 0;
    loop {
        match attempt(dir, m, cancel, progress) {
            Err(e) if e.starts_with("download") && tries < 8 && !cancel.load(Ordering::SeqCst) => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
            other => return other,
        }
    }
}

fn attempt(dir: &Path, m: &Model, cancel: &AtomicBool, progress: &mut dyn FnMut(u64, u64)) -> Result<(), String> {
    if !m.url.starts_with("https://") {
        return Err("model URLs must be https".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let dest = path(dir, m);
    if dest.exists() {
        return Ok(());
    }
    let part = part_path(&dest);
    let have = fs::metadata(&part).map(|f| f.len()).unwrap_or(0);
    let agent: ureq::Agent = ureq::Agent::config_builder().https_only(true).timeout_global(None).timeout_connect(Some(std::time::Duration::from_secs(20))).timeout_recv_body(Some(std::time::Duration::from_secs(60))).build().into();
    let mut req = agent.get(m.url);
    if have > 0 {
        req = req.header("Range", &format!("bytes={have}-"));
    }
    let resp = req.call().map_err(|e| format!("download failed: {e}"))?;
    let resumed = resp.status().as_u16() == 206;
    let total = if resumed { have + resp.body().content_length().unwrap_or(m.bytes.saturating_sub(have)) } else { resp.body().content_length().unwrap_or(m.bytes) };
    let mut out = if resumed { OpenOptions::new().append(true).open(&part) } else { File::create(&part) }.map_err(|e| e.to_string())?;
    let mut done = if resumed { have } else { 0 };
    let mut reader = resp.into_body().into_reader();
    let mut buf = vec![0u8; 256 * 1024];
    let mut last = 0u64;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let n = reader.read(&mut buf).map_err(|e| format!("download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if done - last >= 1 << 20 {
            last = done;
            progress(done, total);
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    progress(done, total);
    let got = sha256_file(&part)?;
    if got != m.sha256 {
        let _ = fs::remove_file(&part); // a corrupt or tampered file is never kept
        return Err(format!("the downloaded file does not match its checksum ({got}); it was deleted"));
    }
    fs::rename(&part, &dest).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalog_is_well_formed() {
        for m in CATALOG {
            assert!(m.url.starts_with("https://huggingface.co/"), "{}", m.id);
            assert_eq!(m.sha256.len(), 64, "{}", m.id);
            assert!(m.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(find(m.id).is_some());
        }
        let ids: std::collections::HashSet<_> = CATALOG.iter().map(|m| m.id).collect();
        assert_eq!(ids.len(), CATALOG.len());
    }

    #[test]
    fn the_summary_model_follows_the_memory() {
        assert_eq!(recommended_llm(24).id, "gemma-4-e4b");
        assert_eq!(recommended_llm(16).id, "gemma-4-e4b");
        assert_eq!(recommended_llm(8).id, "gemma-4-e2b");
        assert_eq!(recommended_llm(4).id, "qwen3-1.7b");
        assert_eq!(recommended_asr(16).kind, Kind::Asr);
        assert_eq!(recommended_asr(16).id, "whisper-large-v3-turbo-q5_0");
        assert_eq!(recommended_asr(4).id, "whisper-small-q5_1");
    }

    #[test]
    fn hashing_a_file_matches_the_known_digest() {
        let d = std::env::temp_dir().join(format!("nf-meet-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let f = d.join("x");
        fs::write(&f, b"abc").unwrap();
        assert_eq!(sha256_file(&f).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn only_a_complete_file_counts_as_installed() {
        let d = std::env::temp_dir().join(format!("nf-meet-i-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let m = find("whisper-base-q5_1").unwrap();
        assert!(!is_installed(&d, m));
        fs::write(part_path(&path(&d, m)), b"half").unwrap();
        assert!(!is_installed(&d, m));
        fs::write(path(&d, m), b"x").unwrap();
        assert!(is_installed(&d, m));
        remove(&d, m);
        assert!(!is_installed(&d, m));
        let _ = fs::remove_dir_all(d);
    }
}
