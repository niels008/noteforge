//! The floating meeting widget: a small always-on-top window (middle of the right edge of the screen) that appears when a call starts (a calendar event with a
//! Meet link begins, or another app starts using the microphone) and while a meeting is being recorded.
//! It does not take the keyboard focus, and it stays out of the way while the main window is in front, because the
//! main window shows the same question itself. The page it shows is `widget.html`.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "widget";
const WIDTH: f64 = 340.0;
const START_HEIGHT: f64 = 150.0;

fn existing(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

/// Shows the widget (creating it the first time) at the middle of the right edge of the screen, without taking the focus.
pub fn show(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = existing(&handle) {
            let _ = w.show();
            return;
        }
        let built = WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("widget.html".into()))
            .title("Noteforge meeting")
            .inner_size(WIDTH, START_HEIGHT)
            .resizable(false)
            .decorations(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .focused(false)
            .shadow(true)
            .build();
        if let Ok(w) = built {
            if let Ok(Some(m)) = w.primary_monitor() {
                let scale = m.scale_factor();
                let x = (m.position().x as f64 + m.size().width as f64) / scale - WIDTH - 16.0;
                let y = (m.position().y as f64 + m.size().height as f64 / 2.0) / scale - START_HEIGHT / 2.0;
                let _ = w.set_position(tauri::LogicalPosition::new(x, y));
            }
        }
    });
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = existing(app) {
        let _ = w.hide();
    }
}

/// Called by the watcher every few seconds. `wanted` is true while a question is waiting or a meeting is going on.
/// The widget appears when that becomes true and the main window is not in front; it hides itself when it is done.
pub fn sync(app: &AppHandle, wanted: bool, was_wanted: bool) {
    if !wanted || was_wanted {
        return;
    }
    let main_focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if !main_focused {
        show(app);
    }
}

/// The widget fits its window to its content. It grows and shrinks around its middle, so it stays centred on the right
/// edge (or wherever the person has dragged it).
#[tauri::command]
pub fn widget_resize(app: AppHandle, height: f64) {
    let Some(w) = existing(&app) else { return };
    let new_h = height.clamp(60.0, 600.0);
    let scale = w.scale_factor().unwrap_or(1.0);
    if let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) {
        let old_h = size.height as f64 / scale;
        let y = pos.y as f64 / scale + (old_h - new_h) / 2.0;
        let _ = w.set_position(tauri::LogicalPosition::new(pos.x as f64 / scale, y));
    }
    let _ = w.set_size(tauri::LogicalSize::new(WIDTH, new_h));
}

#[tauri::command]
pub fn widget_hide(app: AppHandle) {
    hide(&app);
}

/// Brings the main window to the front and, with an id, opens that note.
#[tauri::command]
pub fn widget_open(app: AppHandle, id: Option<String>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    let _ = app.emit("open-note", id);
}
