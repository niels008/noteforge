//! Snapshots of the screen during a meeting (for example a shared presentation), added to your meeting notes as an image.
//! Only on request (the Snapshot button of the meeting widget). It needs the macOS "Screen Recording" permission and
//! nothing broader: no keyboard monitoring, no control of other apps. The picture is saved in the vault's attachments
//! folder on this computer and is never sent anywhere.

#[cfg(target_os = "macos")]
mod os {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }
    pub fn allowed() -> bool {
        unsafe { CGPreflightScreenCaptureAccess() }
    }
    /// Shows the system prompt the first time. Returns whether the permission is already given.
    pub fn request() -> bool {
        unsafe { CGRequestScreenCaptureAccess() }
    }
    pub fn capture(path: &std::path::Path) -> Result<(), String> {
        let out = std::process::Command::new("/usr/sbin/screencapture").args(["-x", "-t", "jpg"]).arg(path).output().map_err(|e| e.to_string())?;
        if out.status.success() { Ok(()) } else { Err("the screenshot failed".into()) }
    }
}

#[cfg(not(target_os = "macos"))]
mod os {
    pub fn allowed() -> bool {
        false
    }
    pub fn request() -> bool {
        false
    }
    pub fn capture(_: &std::path::Path) -> Result<(), String> {
        Err("screenshots are only available on macOS for now".into())
    }
}

/// Takes a picture of the main screen and stores it as an attachment. Returns the name to embed as `![[name]]`.
#[tauri::command]
pub async fn meet_snapshot(state: crate::Shared<'_>) -> Result<String, String> {
    use base64::Engine;
    if !os::allowed() {
        os::request();
        return Err("Allow Screen Recording for Noteforge in System Settings (Privacy & Security), then try again.".into());
    }
    let path = std::env::temp_dir().join(format!("noteforge-snap-{}.jpg", std::process::id()));
    let bytes = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || -> Result<Vec<u8>, String> {
            os::capture(&path)?;
            let b = std::fs::read(&path).map_err(|e| e.to_string());
            let _ = std::fs::remove_file(&path); // the only copy that stays is the one in the vault
            b
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    let name = format!("Meeting snapshot {}.jpg", chrono::Local::now().format("%Y%m%d %H%M%S"));
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    crate::lock(&state)?.add_image(&name, &data)
}
