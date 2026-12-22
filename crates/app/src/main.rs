// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod applock;
mod ask;
mod brief;
mod callwatch;
mod gcal;
mod ical;
mod confluence;
mod customer_import;
mod customers;
mod discovery;
mod jira;
mod maccal;
mod index;
mod mcp;
mod meetapp;
mod widget;
mod backup;
mod meetings;
mod snapshot;
mod perms;
mod po;
mod products;
mod hosting;
mod repos;
mod recap;
mod claude;
mod mcp_server;
mod samples;
mod sealed;
mod keybundle;
mod secrets;
mod service;
mod syncapp;
mod tutorial;
mod updates;
mod vault;
mod vaultcrypt;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use service::{EventInput, EventView, Filter, GraphView, LinkRef, NoteSummary, NoteView, Notes, Sidebar, TaskInput, TaskView, VaultInfo};
use tauri::{Emitter, Manager, State};

type Shared<'a> = State<'a, Arc<Mutex<Notes>>>;

fn lock<'a>(state: &'a Shared) -> Result<std::sync::MutexGuard<'a, Notes>, String> {
    state.lock().map_err(|_| "internal state is unavailable".to_string())
}

#[tauri::command]
fn list_notes(state: Shared, filter: Option<Filter>, query: Option<String>) -> Result<Vec<NoteSummary>, String> {
    Ok(lock(&state)?.list(&filter.unwrap_or_default(), query.as_deref()))
}

#[tauri::command]
fn sidebar(state: Shared) -> Result<Sidebar, String> {
    Ok(lock(&state)?.sidebar())
}

#[tauri::command]
fn get_note(state: Shared, id: String) -> Result<NoteView, String> {
    lock(&state)?.get(&id)
}

#[tauri::command]
fn create_note(state: Shared, book: Option<String>, tag: Option<String>, status: Option<String>) -> Result<NoteView, String> {
    lock(&state)?.create(book.as_deref(), tag.as_deref(), status.as_deref())
}

#[tauri::command]
fn add_sample_notes(state: Shared) -> Result<usize, String> {
    lock(&state)?.add_sample_notes()
}

#[tauri::command]
fn remove_sample_notes(state: Shared) -> Result<usize, String> {
    lock(&state)?.remove_sample_notes()
}

#[tauri::command]
fn trash_note(state: Shared, id: String) -> Result<(), String> {
    lock(&state)?.trash(&id)
}

#[tauri::command]
fn restore_note(state: Shared, id: String) -> Result<String, String> {
    lock(&state)?.restore(&id)
}

#[tauri::command]
fn empty_trash(state: Shared) -> Result<usize, String> {
    lock(&state)?.empty_trash()
}

#[tauri::command]
fn set_note_status(state: Shared, id: String, status: String) -> Result<(), String> {
    lock(&state)?.set_status(&id, &status)
}

#[tauri::command]
fn set_note_book(state: Shared, id: String, book: Option<String>) -> Result<String, String> {
    lock(&state)?.set_book(&id, book.as_deref())
}

#[tauri::command]
fn set_note_tags(state: Shared, id: String, tags: Vec<String>) -> Result<(), String> {
    lock(&state)?.set_note_tags(&id, tags)
}

#[tauri::command]
fn create_book(state: Shared, name: String, parent: Option<String>) -> Result<String, String> {
    lock(&state)?.create_book(&name, parent.as_deref())
}

#[tauri::command]
fn rename_book(state: Shared, id: String, name: String) -> Result<(), String> {
    lock(&state)?.rename_book(&id, &name)
}

#[tauri::command]
fn delete_book(state: Shared, id: String) -> Result<(), String> {
    lock(&state)?.delete_book(&id)
}

#[tauri::command]
fn create_tag(state: Shared, name: String) -> Result<String, String> {
    lock(&state)?.create_tag(&name)
}

#[tauri::command]
fn rename_tag(state: Shared, id: String, name: String) -> Result<(), String> {
    lock(&state)?.rename_tag(&id, &name)
}

#[tauri::command]
fn set_tag_color(state: Shared, id: String, color: Option<String>) -> Result<(), String> {
    lock(&state)?.set_tag_color(&id, color.as_deref())
}

#[tauri::command]
fn delete_tag(state: Shared, id: String) -> Result<(), String> {
    lock(&state)?.delete_tag(&id)
}

#[tauri::command]
fn update_note(state: Shared, id: String, title: String, body: String, pinned: bool) -> Result<String, String> {
    lock(&state)?.update(&id, &title, &body, pinned)
}

#[tauri::command]
fn delete_note(state: Shared, id: String) -> Result<(), String> {
    lock(&state)?.delete(&id)
}

#[tauri::command]
fn list_tasks(state: Shared, jira: jira::JiraState) -> Result<Vec<TaskView>, String> {
    let mut tasks = lock(&state)?.list_tasks();
    // Jira issues (if connected) are shown next to your own tasks, read-only
    tasks.extend(jira.task_views());
    Ok(tasks)
}

#[tauri::command]
fn create_task(state: Shared, input: TaskInput) -> Result<String, String> {
    if input.parent.as_deref().is_some_and(|p| p.starts_with("j:")) {
        return Err("Jira issues are changed in Jira".into());
    }
    lock(&state)?.create_task(input)
}

#[tauri::command]
fn update_task(state: Shared, id: String, input: TaskInput) -> Result<(), String> {
    if id.starts_with("j:") {
        return Err("Jira issues are changed in Jira".into());
    }
    lock(&state)?.update_task(&id, input)
}

#[tauri::command]
fn delete_task(state: Shared, id: String) -> Result<(), String> {
    if id.starts_with("j:") {
        return Err("Jira issues are changed in Jira".into());
    }
    lock(&state)?.delete_task(&id)
}

#[tauri::command]
fn list_events(state: Shared, google: gcal::GcalState) -> Result<Vec<EventView>, String> {
    let mut events = lock(&state)?.list_events();
    // Google Calendar events (if connected) are shown next to your own, read-only
    events.extend(google.event_views());
    events.sort_by(|a, b| (&a.date, &a.start, &a.id).cmp(&(&b.date, &b.start, &b.id)));
    Ok(events)
}

#[tauri::command]
fn create_event(state: Shared, input: EventInput) -> Result<String, String> {
    lock(&state)?.create_event(input)
}

#[tauri::command]
fn update_event(state: Shared, id: String, input: EventInput) -> Result<(), String> {
    if id.starts_with("g:") { return Err("Google Calendar events cannot be changed here. Change it in Google Calendar.".into()); }
    lock(&state)?.update_event(&id, input)
}

#[tauri::command]
fn delete_event(state: Shared, id: String) -> Result<(), String> {
    if id.starts_with("g:") { return Err("Google Calendar events cannot be deleted here. Delete it in Google Calendar.".into()); }
    lock(&state)?.delete_event(&id)
}

#[tauri::command]
fn vault_info(state: Shared) -> Result<VaultInfo, String> {
    Ok(lock(&state)?.vault_info())
}

#[tauri::command]
fn set_vault(state: Shared, path: String) -> Result<VaultInfo, String> {
    lock(&state)?.set_vault(&path)
}

/// Picks up edits made by other programs. The UI calls this when the window regains focus.
#[tauri::command]
fn refresh_vault(state: Shared) -> Result<bool, String> {
    lock(&state)?.refresh()
}

#[tauri::command]
fn resolve_link(state: Shared, target: String) -> Result<Option<String>, String> {
    Ok(lock(&state)?.resolve_link(&target))
}

#[tauri::command]
fn links_in(state: Shared, text: String) -> Result<Vec<service::TextLink>, String> {
    Ok(lock(&state)?.links_in(&text))
}

#[tauri::command]
fn tasks_for_note(state: Shared, id: String) -> Result<Vec<String>, String> {
    Ok(lock(&state)?.tasks_for_note(&id))
}

#[tauri::command]
fn note_names(state: Shared) -> Result<Vec<LinkRef>, String> {
    Ok(lock(&state)?.note_names())
}

#[tauri::command]
fn graph(state: Shared) -> Result<GraphView, String> {
    Ok(lock(&state)?.graph())
}

/// An embedded attachment as a `data:` URL, so the page never needs file access of its own.
#[tauri::command]
fn attachment_url(state: Shared, target: String) -> Result<String, String> {
    let (mime, bytes) = lock(&state)?.attachment(&target)?;
    Ok(format!("data:{mime};base64,{}", service::base64(&bytes)))
}

/// Saves a pasted or dropped image into the vault and returns the name to embed.
#[tauri::command]
fn add_image(state: Shared, name: String, data: String) -> Result<String, String> {
    lock(&state)?.add_image(&name, &data)
}

/// Read-only access to the notes for one answer by Claude Code (see `mcp_server::start_read_only`). Works whether or not the MCP setting is on,
/// and never uses the access token you made.
pub(crate) fn scoped_access(app: &tauri::AppHandle, observer: Option<Arc<dyn Fn(&mcp::Audit) + Send + Sync>>, with_jira: bool) -> Result<mcp_server::ReadOnlyAccess, String> {
    let m = app.state::<Mcp>();
    let jira = with_jira.then(|| app.state::<Arc<jira::Jira>>().inner().clone());
    mcp_server::start_read_only(m.notes.clone(), m.po.clone(), m.dir.clone(), observer, jira)
}

// ---- MCP server (lets an AI assistant such as Claude use the app) ----------------------------------------

struct Mcp {
    dir: PathBuf,
    cfg: Arc<Mutex<mcp_server::Config>>,
    running: Mutex<Option<mcp_server::Running>>,
    notes: Arc<Mutex<Notes>>,
    po: Arc<po::PoState>,
    customers: Arc<customers::CustomersState>,
    products: Arc<products::ProductsState>,
    on_change: Arc<dyn Fn() + Send + Sync>,
}

#[derive(serde::Serialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
struct McpStatus {
    enabled: bool,
    allow_write: bool,
    running: bool,
    port: u16,
    url: String,
    token_set: bool,
    audit_log: String,
    /// Notebook ids the assistant is limited to; empty means the whole vault.
    folders: Vec<String>,
    /// Whether the assistant may read and change the customer list.
    share_customers: bool,
}

impl Mcp {
    fn status(&self) -> McpStatus {
        let c = self.cfg.lock().map(|c| c.clone()).unwrap_or_default();
        McpStatus {
            enabled: c.enabled,
            allow_write: c.allow_write,
            running: self.running.lock().map(|r| r.is_some()).unwrap_or(false),
            port: c.port,
            url: format!("http://127.0.0.1:{}/mcp", c.port),
            token_set: !c.token_hash.is_empty(),
            audit_log: mcp_server::audit_path(&self.dir).to_string_lossy().to_string(),
            folders: c.folders.clone(),
            share_customers: c.share_customers,
        }
    }

    fn stop(&self) {
        if let Some(r) = self.running.lock().ok().and_then(|mut r| r.take()) {
            r.stop();
        }
    }

    fn start(&self) -> Result<(), String> {
        self.stop();
        let running = mcp_server::start(self.cfg.clone(), self.notes.clone(), self.po.clone(), self.dir.clone(), self.on_change.clone(), None, None, Some(self.customers.clone()), Some(self.products.clone()))?;
        *self.running.lock().map_err(|_| "internal state is unavailable")? = Some(running);
        Ok(())
    }

    fn save(&self) -> Result<(), String> {
        self.cfg.lock().map_err(|_| "internal state is unavailable".to_string())?.save(&self.dir)
    }
}

#[tauri::command]
fn mcp_status(mcp: State<Mcp>) -> McpStatus {
    mcp.status()
}

/// Switches the server on or off and read-only or read-write. Off and read-only are the defaults.
#[tauri::command]
fn mcp_set(mcp: State<Mcp>, enabled: Option<bool>, allow_write: Option<bool>, share_customers: Option<bool>) -> Result<McpStatus, String> {
    {
        let mut c = mcp.cfg.lock().map_err(|_| "internal state is unavailable")?;
        if enabled == Some(true) && c.token_hash.is_empty() {
            return Err("create an access token first".to_string());
        }
        if let Some(e) = enabled {
            c.enabled = e;
        }
        if let Some(w) = allow_write {
            c.allow_write = w;
        }
        if let Some(v) = share_customers {
            c.share_customers = v;
        }
    }
    let want = mcp.cfg.lock().map_err(|_| "internal state is unavailable")?.enabled;
    if want {
        if mcp.status().running {
            // already listening: the new write setting is read on every request
        } else if let Err(e) = mcp.start() {
            if let Ok(mut c) = mcp.cfg.lock() {
                c.enabled = false;
            }
            mcp.save()?;
            return Err(e);
        }
    } else {
        mcp.stop();
    }
    mcp.save()?;
    Ok(mcp.status())
}

/// Whether the notes vault is encrypted (see `vaultcrypt`).
#[tauri::command]
fn vault_encryption_status(state: Shared) -> Result<bool, String> {
    Ok(lock(&state)?.vault_encrypted())
}

/// Encrypts every note and attachment in the vault. Returns the recovery key, which is shown once and not kept.
/// The notes lock is held while the files are converted, so nothing writes in between.
#[tauri::command]
fn vault_encrypt(state: Shared) -> Result<String, String> {
    lock(&state)?.encrypt_vault()
}

/// Turns vault encryption off: every file is written back as plain Markdown.
#[tauri::command]
fn vault_decrypt(state: Shared) -> Result<usize, String> {
    lock(&state)?.decrypt_vault()
}

/// Whether the files with personal data (customer list, product ideas) are encrypted.
#[tauri::command]
fn sealed_status(app: tauri::AppHandle) -> Result<sealed::SealedStatus, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(sealed::status(&dir))
}

/// Limits the assistant to some folders (and everything below them); an empty list gives it the whole vault again.
/// Read on every request, so it takes effect at once.
#[tauri::command]
fn mcp_set_folders(mcp: State<Mcp>, folders: Vec<String>) -> Result<McpStatus, String> {
    mcp.cfg.lock().map_err(|_| "internal state is unavailable")?.folders = folders;
    mcp.save()?;
    Ok(mcp.status())
}

/// What assistants did lately (tool, read or write, ids; never note text), newest first.
#[tauri::command]
fn mcp_audit(mcp: State<Mcp>, limit: Option<usize>) -> Vec<mcp_server::AuditLine> {
    mcp_server::read_audit(&mcp.dir, limit.unwrap_or(50).clamp(1, 500))
}

/// Creates a new access token and returns it. This is the only time it is ever shown: only a hash is
/// kept. Any earlier token stops working at once.
#[tauri::command]
fn mcp_new_token(mcp: State<Mcp>) -> Result<String, String> {
    let token = mcp_server::new_token()?;
    mcp.cfg.lock().map_err(|_| "internal state is unavailable")?.token_hash = mcp_server::hash_token(&token);
    mcp.save()?;
    Ok(token)
}

// ---- secrets: values live in the system Keychain and are never part of the MCP server ----------------

#[tauri::command]
fn secrets_list(s: State<secrets::Secrets>) -> Result<Vec<secrets::Item>, String> {
    s.list()
}

#[tauri::command]
fn secret_get(s: State<secrets::Secrets>, id: String) -> Result<secrets::Full, String> {
    s.get(&id)
}

#[tauri::command]
fn secret_save(s: State<secrets::Secrets>, input: secrets::Input) -> Result<secrets::Item, String> {
    s.save(input)
}

#[tauri::command]
fn secret_delete(s: State<secrets::Secrets>, id: String) -> Result<(), String> {
    s.delete(&id)
}

/// Holds the single-instance lock for as long as the app runs.
#[allow(dead_code)]
struct InstanceLock(std::fs::File);

fn already_open_notice() {
    let msg = "Noteforge is already open (another window, or a development build, is using the same data). Close it first, then open Noteforge again.";
    eprintln!("{msg}");
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("osascript")
            .args(["-e", &format!("display alert \"Noteforge is already open\" message \"{msg}\"")])
            .status();
    }
}

// ---- device sync (the engine lives in the noteforge-sync crate) ---------------------------------------

/// The sync engine, or why it is unavailable (for example no secure store for the device key).
struct SyncState(Result<noteforge_sync::Engine, String>);

#[derive(serde::Serialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
struct SyncDevice {
    id: String,
    name: String,
    address: Option<String>,
    connected: bool,
    #[ts(type = "number | null")]
    last_sync_ms: Option<u64>,
}

#[derive(serde::Serialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
struct SyncOffer {
    code: String,
    #[ts(type = "number")]
    expires_in: u64,
    addresses: Vec<String>,
}

#[derive(serde::Serialize)]
#[derive(ts_rs::TS)]
#[ts(export)]
struct SyncStatus {
    available: bool,
    enabled: bool,
    listening: Option<u16>,
    name: String,
    devices: Vec<SyncDevice>,
    offer: Option<SyncOffer>,
    error: Option<String>,
}

fn sync_engine<'a>(s: &'a State<'a, SyncState>) -> Result<&'a noteforge_sync::Engine, String> {
    s.0.as_ref().map_err(|e| e.clone())
}

fn sync_view(e: &noteforge_sync::Engine) -> SyncStatus {
    let st = e.status();
    SyncStatus {
        available: true,
        enabled: st.enabled,
        listening: st.listening,
        name: st.name,
        devices: st.devices.into_iter().map(|d| SyncDevice { id: d.id, name: d.name, address: d.address, connected: d.connected, last_sync_ms: d.last_sync_ms }).collect(),
        offer: st.offer.map(|o| SyncOffer { code: o.code, expires_in: o.expires_in, addresses: o.addresses }),
        error: st.error,
    }
}

#[tauri::command]
fn sync_status(s: State<SyncState>) -> SyncStatus {
    match &s.0 {
        Ok(e) => sync_view(e),
        Err(msg) => SyncStatus { available: false, enabled: false, listening: None, name: String::new(), devices: vec![], offer: None, error: Some(msg.clone()) },
    }
}

#[tauri::command]
fn sync_set_enabled(s: State<SyncState>, enabled: bool) -> Result<SyncStatus, String> {
    let e = sync_engine(&s)?;
    e.set_enabled(enabled);
    Ok(sync_view(e))
}

#[tauri::command]
fn sync_set_name(s: State<SyncState>, name: String) -> Result<SyncStatus, String> {
    let e = sync_engine(&s)?;
    e.set_name(&name);
    Ok(sync_view(e))
}

/// Shows a one-time code for another device to enter. Returns the code.
#[tauri::command]
fn sync_begin_pairing(s: State<SyncState>) -> Result<String, String> {
    sync_engine(&s)?.begin_pairing()
}

#[tauri::command]
fn sync_cancel_pairing(s: State<SyncState>) -> Result<(), String> {
    sync_engine(&s)?.cancel_pairing();
    Ok(())
}

/// Joins a device that is showing a pairing code. Runs on a worker thread: it waits for the network.
#[tauri::command]
async fn sync_pair_with(s: State<'_, SyncState>, address: String, code: String) -> Result<SyncStatus, String> {
    let e = sync_engine(&s)?.clone();
    let e2 = e.clone();
    tauri::async_runtime::spawn_blocking(move || e2.pair_with(&address, &code)).await.map_err(|x| x.to_string())??;
    Ok(sync_view(&e))
}

/// Joins the device that shows this code, finding it on the local network (no address needed).
#[tauri::command]
async fn sync_pair_code(s: State<'_, SyncState>, code: String) -> Result<SyncStatus, String> {
    let e = sync_engine(&s)?.clone();
    let e2 = e.clone();
    tauri::async_runtime::spawn_blocking(move || e2.pair_with_code(&code)).await.map_err(|x| x.to_string())??;
    Ok(sync_view(&e))
}

#[tauri::command]
fn sync_remove_device(s: State<SyncState>, id: String) -> Result<SyncStatus, String> {
    let e = sync_engine(&s)?;
    e.remove_device(&id);
    Ok(sync_view(e))
}

/// Starts the sync engine for this unlocked session.
fn start_sync(app: &tauri::AppHandle, dir: &std::path::Path, notes: Arc<Mutex<Notes>>) {
    let state = (|| -> Result<noteforge_sync::Engine, String> {
        let keys = syncapp::load_keys()?;
        let device = notes.lock().map_err(|_| "notes are unavailable")?.device_id();
        let cfg = syncapp::load_config(dir);
        let handle = app.clone();
        let notes_for_events = notes.clone();
        let on_event: Arc<dyn Fn(noteforge_sync::Event) + Send + Sync> = Arc::new(move |ev| match ev {
            noteforge_sync::Event::DataChanged => {
                if let Ok(mut n) = notes_for_events.lock() { let _ = n.refresh(); }
                let _ = handle.emit("data-changed", ());
            }
            noteforge_sync::Event::Devices => { let _ = handle.emit("sync-changed", ()); }
        });
        let save_dir = dir.to_path_buf();
        let save: Arc<dyn Fn(&noteforge_sync::Config) + Send + Sync> = Arc::new(move |c| syncapp::save_config(&save_dir, c));
        Ok(noteforge_sync::Engine::new(cfg, keys, device, Box::new(syncapp::AppHost::new(notes)), Some(syncapp::state_path(dir)), on_event, save))
    })();
    if let Err(e) = &state {
        eprintln!("Sync unavailable: {e}");
    }
    app.manage(SyncState(state));
}

/// Opens the notes database, the secrets vault and (if enabled) the assistant server. Nothing is opened
/// before this runs, so a locked app holds no data in memory.
fn open_data(app: &tauri::AppHandle, recovery_key: Option<String>) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    // Files with personal data (customers, product ideas) are encrypted with a key from the system's secure store;
    // plain files from earlier versions are sealed here, once. Runs after the unlock, before anything reads them.
    sealed::init();
    sealed::migrate(&dir);
    // The task and event database is encrypted with a key from the same secure store; a plain one from an earlier
    // version is converted on this first start. Without a secure store it is opened as before.
    let db_key = sealed::database_key();
    let notes = Arc::new(Mutex::new(Notes::open_keyed(dir.join("notes.db"), db_key.as_deref(), vaultcrypt::Access::os().with_recovery(recovery_key))?));
    let notes_for_sync = notes.clone();
    app.manage(notes.clone());
    app.manage(meetapp::MeetState::open(&dir));
    app.manage(Arc::new(gcal::Gcal::open(&dir)));
    gcal::spawn_watcher(app.clone());
    app.manage(Arc::new(jira::Jira::open(&dir)));
    app.manage(Arc::new(confluence::Confluence::open(&dir)));
    jira::spawn_watcher(app.clone());
    app.manage(Arc::new(ask::AskState::new()));
    ask::spawn_watcher(app.clone());
    app.manage(Arc::new(brief::BriefState::open(&dir)));
    brief::spawn_watcher(app.clone());
    let po_state = Arc::new(po::PoState::open(&dir));
    app.manage(po_state.clone());
    let customers_state = Arc::new(customers::CustomersState::open(&dir));
    app.manage(customers_state.clone());
    let products_state = Arc::new(products::ProductsState::open(&dir));
    app.manage(products_state.clone());
    // The single product of an earlier version becomes the first product.
    if products_state.status().products.is_empty() {
        let old = po_state.product();
        if !old.name.trim().is_empty() {
            if let Ok(mut n) = notes.lock() {
                if let Ok(first) = products_state.create(&mut n, &old.name, &old.about, None) {
                    // the ideas found so far were about that product
                    let _ = std::fs::copy(dir.join("po-ideas.json"), dir.join(format!("po-ideas-{}.json", first.id)));
                    let _ = products_state.set_active(Some(&first.id));
                }
            }
        }
    }
    let _ = po_state.switch(products_state.active().map(|p| p.id).as_deref());
    app.manage(Arc::new(claude::ClaudeState::open(&dir)));
    app.manage(secrets::Secrets::open(&dir, Box::new(secrets::OsKeyStore::new())));
    // Tell the window to reload when an assistant changed something.
    let handle = app.clone();
    let on_change: Arc<dyn Fn() + Send + Sync> = Arc::new(move || { let _ = handle.emit("data-changed", ()); });
    let cfg = mcp_server::Config::load(&dir);
    let autostart = cfg.enabled && !cfg.token_hash.is_empty();
    let mcp = Mcp { dir, cfg: Arc::new(Mutex::new(cfg)), running: Mutex::new(None), notes, po: po_state, customers: customers_state, products: products_state, on_change };
    if autostart {
        if let Err(e) = mcp.start() {
            eprintln!("MCP server not started: {e}");
        }
    }
    app.manage(mcp);
    start_sync(app, &app.path().app_data_dir()?, notes_for_sync);
    Ok(())
}

fn is_open(app: &tauri::AppHandle) -> bool { app.try_state::<Arc<Mutex<Notes>>>().is_some() }

/// True while the lock screen must be shown.
#[tauri::command]
fn lock_status(app: tauri::AppHandle) -> bool { !is_open(&app) }

/// Asks for Touch ID or the Mac password; only when that succeeds is any data opened.
#[tauri::command]
async fn unlock(app: tauri::AppHandle, gate: State<'_, UnlockGate>, recovery_key: Option<String>) -> Result<(), String> {
    let _one_at_a_time = gate.0.lock().await;
    if is_open(&app) { return Ok(()); }
    tauri::async_runtime::spawn_blocking(|| applock::authenticate("unlock your notes, tasks and secrets")).await.map_err(|e| e.to_string())??;
    open_data(&app, recovery_key).map_err(|e| e.to_string())
}

/// Locks the app again. The data lives in memory once opened, so the surest way to forget it is to start
/// the app afresh: it comes back on the lock page, with the database closed and the assistant server stopped.
#[tauri::command]
fn lock_app(app: tauri::AppHandle) { app.restart() }

struct UnlockGate(tauri::async_runtime::Mutex<()>);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            // Only one copy of the app may use this data at a time: two copies each keep their own in-memory
            // state and would overwrite each other's saves. The lock is released when the app exits.
            let lock = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("noteforge.lock"))?;
            // After "Lock" the previous process may need a moment to exit, so wait briefly before giving up.
            let mut tries = 0;
            loop {
                match lock.try_lock() {
                    Ok(()) => { app.manage(InstanceLock(lock)); break; }
                    Err(std::fs::TryLockError::WouldBlock) if tries < 40 => { tries += 1; std::thread::sleep(std::time::Duration::from_millis(100)); }
                    Err(std::fs::TryLockError::WouldBlock) => {
                        already_open_notice();
                        std::process::exit(1);
                    }
                    Err(std::fs::TryLockError::Error(e)) => return Err(e.into()),
                }
            }
            app.manage(UnlockGate(tauri::async_runtime::Mutex::new(())));
            // Release builds start locked: the window shows a lock page and opens nothing until the person
            // has passed Touch ID / the Mac password. Debug builds (cargo tauri dev) skip it.
            #[cfg(debug_assertions)]
            open_data(app.handle(), None)?;
            if let Some(w) = app.get_webview_window("main") { w.show()?; }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::update_check, updates::update_install, updates::app_version,
            list_notes, sidebar, get_note, create_note, update_note, delete_note, set_note_book, set_note_tags, set_note_status, trash_note, restore_note, empty_trash,
            list_tasks, create_task, update_task, delete_task, list_events, create_event, update_event, delete_event,
            create_book, rename_book, delete_book, create_tag, rename_tag, set_tag_color, delete_tag,
            vault_info, add_sample_notes, remove_sample_notes, set_vault, refresh_vault, resolve_link, links_in, tasks_for_note, note_names, graph, attachment_url, add_image,
            lock_status, unlock, lock_app, perms::permissions_status, perms::disk_encryption_status, perms::permission_request_microphone, perms::permission_request_system_audio, perms::permission_open_settings, perms::onboarding_done, sync_status, sync_set_enabled, sync_set_name, sync_begin_pairing, sync_cancel_pairing, sync_pair_with, sync_pair_code, sync_remove_device, meetapp::meet_status, meetapp::meet_set_settings, meetapp::meet_download_model, meetapp::meet_cancel_download, meetapp::meet_dismiss_error, meetapp::meet_remove_model, meetapp::meet_start, meetapp::meet_pause, meetapp::meet_resume, meetapp::meet_stop, meetapp::meet_discard, meetapp::meet_regenerate, gcal::gcal_status, gcal::gcal_save_client, gcal::gcal_connect, gcal::gcal_save_ical, gcal::gcal_mac_enable, gcal::gcal_mac_select, gcal::gcal_mac_open_settings, gcal::gcal_disconnect, gcal::gcal_refresh, gcal::gcal_set_prompts, gcal::meet_prompt, gcal::meet_prompt_dismiss, gcal::open_external, snapshot::meet_snapshot, widget::widget_resize, widget::widget_hide, widget::widget_open, confluence::confluence_status, confluence::confluence_list_spaces, confluence::confluence_set_spaces, confluence::confluence_set_share_claude, confluence::confluence_open, confluence::confluence_open_page, confluence::confluence_set_ideas, jira::jira_status, jira::jira_connect, jira::jira_disconnect, jira::jira_refresh, jira::jira_set_search, jira::jira_set_create_project, jira::jira_create_story, jira::jira_open, jira::jira_issue, ask::ask_start, ask::ask_status, ask::note_tasks, ask::note_tasks_ai, brief::brief_status, brief::brief_set_settings, brief::brief_test, brief::brief_set_recap, brief::recap_now, po::po_start, po::po_status, po::po_cancel, products::products_status, products::products_create, products::products_update, repos::products_set_repos, hosting::hosting_status, hosting::hosting_save_token, hosting::hosting_remove_token, repos::repos_digest, repos::repos_suggest, products::products_rename, products::products_delete, products::products_set_active, products::products_members, products::products_assign, po::po_rollup, po::po_set_status, po::po_set_product, discovery::po_weights, discovery::po_set_weights, discovery::po_told, discovery::po_set_told, discovery::import_email, customers::customers_status, customers::customers_save, customers::customers_delete, customers::customers_mark_contacted, customers::customers_suggest, customers::customers_tag_note, customer_import::customers_import_plan, customer_import::customers_import_apply, claude::claude_status, claude::claude_save_key, claude::claude_remove_key, claude::claude_set, claude::claude_test, claude::claude_set_lookup, claude::claude_set_private_books, claude::claude_set_share_jira,
            po::po_set_status, mcp_status, mcp_set, mcp_set_folders, mcp_audit, sealed_status, vault_encryption_status, vault_encrypt, vault_decrypt, meetings::meetings_overview, backup::backup_status, backup::backup_open_folder, backup::backup_create, backup::backup_restore, mcp_new_token, secrets_list, secret_get, secret_save, secret_delete
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Noteforge");
}
