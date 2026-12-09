// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod service;

use std::sync::Mutex;

use service::{NoteSummary, NoteView, Notes};
use tauri::{Manager, State};

type Shared<'a> = State<'a, Mutex<Notes>>;

fn lock<'a>(state: &'a Shared) -> Result<std::sync::MutexGuard<'a, Notes>, String> {
    state.lock().map_err(|_| "internal state is unavailable".to_string())
}

#[tauri::command]
fn list_notes(state: Shared, query: Option<String>) -> Result<Vec<NoteSummary>, String> {
    Ok(lock(&state)?.list(query.as_deref()))
}

#[tauri::command]
fn get_note(state: Shared, id: String) -> Result<NoteView, String> {
    lock(&state)?.get(&id)
}

#[tauri::command]
fn create_note(state: Shared) -> Result<NoteView, String> {
    lock(&state)?.create()
}

#[tauri::command]
fn update_note(state: Shared, id: String, title: String, body: String, pinned: bool) -> Result<(), String> {
    lock(&state)?.update(&id, &title, &body, pinned)
}

#[tauri::command]
fn delete_note(state: Shared, id: String) -> Result<(), String> {
    lock(&state)?.delete(&id)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let notes = Notes::open(dir.join("notes.db"))?;
            app.manage(Mutex::new(notes));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_notes, get_note, create_note, update_note, delete_note
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Noteforge");
}
