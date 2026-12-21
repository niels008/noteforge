//! Updates: the app asks GitHub whether a newer release exists and can install it in one click.
//!
//! Only one address is contacted (the `latest.json` of this project's newest published release, over https) and nothing
//! about you or your notes is sent. An update is installed only if its file carries a valid signature made with the
//! project's update key; the matching public key is built into the app, so a changed or foreign file is refused.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;
use ts_rs::TS;

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug, TS)]
#[ts(export)]
pub struct UpdateInfo {
    /// The new version, for example `0.3.28`.
    pub version: String,
    /// The version running now.
    pub current: String,
    /// What changed, as written in the release.
    pub notes: String,
}

/// The version of this app.
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Is there a newer published release? `None` when this is the newest.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(u)) => Ok(Some(UpdateInfo { version: u.version.clone(), current: u.current_version.clone(), notes: u.body.clone().unwrap_or_default().chars().take(2000).collect() })),
        Ok(None) => Ok(None),
        Err(e) => Err(format!("could not check for updates: {e}")),
    }
}

/// Downloads version `version`, checks its signature, installs it and restarts the app. Refuses if the newest release
/// is no longer that version (the window is asked to check again).
#[tauri::command]
pub async fn update_install(app: AppHandle, version: String) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| format!("could not check for updates: {e}"))?.ok_or("this is already the newest version")?;
    if update.version != version {
        return Err(format!("version {} is out now instead of {version}; check again", update.version));
    }
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("the update could not be installed: {e}"))?;
    app.restart()
}
