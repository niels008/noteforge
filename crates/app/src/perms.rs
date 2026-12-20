//! What Noteforge needs from the operating system, asked for up front on first run instead of in the middle
//! of a meeting. The operating system owns these permissions and remembers the answer itself (the app cannot
//! grant or skip them); this module reads the current state, triggers the system prompt, points the person
//! to System Settings when they said no, and remembers that the first-run screen was completed.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use ts_rs::TS;

#[cfg(target_os = "macos")]
mod os {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_av_foundation::{AVCaptureDevice, AVMediaTypeAudio};
    use std::sync::mpsc;
    use std::time::Duration;

    /// "granted", "denied", "restricted" (a policy forbids it) or "undetermined" (never asked).
    pub fn microphone() -> &'static str {
        let Some(kind) = (unsafe { AVMediaTypeAudio }) else { return "unknown" };
        match unsafe { AVCaptureDevice::authorizationStatusForMediaType(kind) }.0 {
            0 => "undetermined",
            1 => "restricted",
            2 => "denied",
            3 => "granted",
            _ => "unknown",
        }
    }

    /// Shows the system prompt if the person was never asked, waits for the answer, and returns the new state.
    pub fn request_microphone() -> &'static str {
        if microphone() != "undetermined" {
            return microphone();
        }
        let Some(kind) = (unsafe { AVMediaTypeAudio }) else { return "unknown" };
        let (tx, rx) = mpsc::channel::<bool>();
        let handler = RcBlock::new(move |ok: Bool| {
            let _ = tx.send(ok.as_bool());
        });
        unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(kind, &handler) };
        let _ = rx.recv_timeout(Duration::from_secs(300));
        microphone()
    }

    pub fn open_settings(kind: &str) {
        let pane = match kind {
            "microphone" => "Privacy_Microphone",
            "local-network" => "Privacy_LocalNetwork",
            "system-audio" | "screen-recording" => "Privacy_ScreenCapture", // "Screen & System Audio Recording" holds the system-audio-only switch
            _ => "",
        };
        let _ = std::process::Command::new("open").arg(format!("x-apple.systempreferences:com.apple.preference.security?{pane}")).spawn();
    }
}

#[cfg(not(target_os = "macos"))]
mod os {
    // Windows and Linux have no per-app prompt the app can read; the system asks (or does not) by itself.
    pub fn microphone() -> &'static str {
        "unknown"
    }
    pub fn request_microphone() -> &'static str {
        "unknown"
    }
    pub fn open_settings(_kind: &str) {}
}

#[derive(Serialize, Deserialize, Default)]
struct Onboarding {
    done: bool,
}

fn state_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("onboarding.json"))
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct Permissions {
    /// "granted", "denied", "restricted", "undetermined" or "unknown" (this system does not tell us).
    pub microphone: String,
    /// The first-run screen was completed once; it is not shown again.
    pub onboarded: bool,
    /// "macos", "windows" or "linux".
    pub platform: String,
}

fn status(app: &tauri::AppHandle) -> Permissions {
    let onboarded = state_path(app).ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<Onboarding>(&b).ok()).is_some_and(|o| o.done);
    Permissions { microphone: os::microphone().into(), onboarded, platform: std::env::consts::OS.into() }
}

/// Whether the disk the notes live on is encrypted: `Some(true)`/`Some(false)` where the system can tell us without
/// administrator rights (macOS FileVault), `None` where it cannot (the person should then check it themselves).
/// Noteforge does not encrypt the notes itself, so this is the protection of the vault if the computer is lost.
fn disk_encrypted() -> Option<bool> {
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/bin/fdesetup").arg("status").output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
        if text.contains("filevault is on") {
            return Some(true);
        }
        if text.contains("filevault is off") {
            return Some(false);
        }
        None
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

#[tauri::command]
pub async fn disk_encryption_status() -> Result<Option<bool>, String> {
    tauri::async_runtime::spawn_blocking(disk_encrypted).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn permissions_status(app: tauri::AppHandle) -> Permissions {
    status(&app)
}

/// Shows the system's microphone prompt (once; the system remembers the answer) and returns the new state.
#[tauri::command]
pub async fn permission_request_microphone(app: tauri::AppHandle) -> Result<Permissions, String> {
    tauri::async_runtime::spawn_blocking(os::request_microphone).await.map_err(|e| e.to_string())?;
    Ok(status(&app))
}

/// Triggers the system prompt for "System Audio Recording" (needed to hear the other side of a call) by starting the
/// capture for a moment. Only sound is read; nothing is kept. Fails when the person said no or the system is too old.
#[tauri::command]
pub async fn permission_request_system_audio() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| noteforge_meet::tap::SystemCapture::start(|_| {}).map(|c| c.stop())).await.map_err(|e| e.to_string())?
}

/// Opens the matching page of System Settings ("microphone" or "local-network").
#[tauri::command]
pub fn permission_open_settings(kind: String) {
    os::open_settings(&kind);
}

/// Remembers that the first-run screen was completed.
#[tauri::command]
pub fn onboarding_done(app: tauri::AppHandle) -> Result<(), String> {
    let p = state_path(&app)?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&Onboarding { done: true }).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, p).map_err(|e| e.to_string())
}
