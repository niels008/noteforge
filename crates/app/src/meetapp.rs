//! Meeting notes in the app: record the microphone, transcribe and summarize on this computer, and save the
//! result as an ordinary note. Models are downloaded on request and verified; nothing else leaves the computer.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use noteforge_meet::asr::Asr;
use noteforge_meet::llm::Llm;
use noteforge_meet::models::{self, Kind};
use noteforge_meet::session::{Config, Event, Line, Meeting};
use noteforge_meet::summary;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager, State};
use ts_rs::TS;

use crate::service::{NoteView, Notes};

#[derive(Serialize, Deserialize, Clone, TS)]
#[ts(export)]
pub struct MeetSettings {
    /// "auto" or a language code such as "nl".
    pub language: String,
    /// Keep the recording as a WAV file next to the note. Off by default: audio is personal data.
    pub keep_audio: bool,
    pub asr: String,
    pub llm: String,
    /// Names and terms the speech engine and the summary should spell correctly (one per line or comma separated).
    #[serde(default)]
    pub vocabulary: String,
    /// Also record what the computer plays (the other side of a call): lines are labelled Me and Them. macOS 14.2+ asks for "System Audio Recording".
    #[serde(default)]
    pub system_audio: bool,
    /// Delete saved recordings (the WAV files) this many days after they were made. 0 = keep them until you delete them yourself.
    /// Only the audio goes; the note with the transcript stays.
    #[serde(default)]
    pub audio_days: u32,
}

impl Default for MeetSettings {
    fn default() -> Self {
        MeetSettings { language: "auto".into(), keep_audio: false, asr: models::recommended_asr(models::system_ram_gb()).id.into(), llm: models::recommended_llm(models::system_ram_gb()).id.into(), vocabulary: String::new(), system_audio: false, audio_days: 0 }
    }
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MeetModel {
    pub id: String,
    pub name: String,
    /// "speech" or "summary".
    pub kind: String,
    #[ts(type = "number")]
    pub bytes: u64,
    pub installed: bool,
    pub selected: bool,
    pub recommended: bool,
    pub license: String,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MeetLine {
    #[ts(type = "number")]
    pub start_ms: u64,
    pub text: String,
    /// "Me", "Them" or empty.
    pub speaker: String,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MeetDownload {
    pub id: String,
    #[ts(type = "number")]
    pub done: u64,
    #[ts(type = "number")]
    pub total: u64,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, TS)]
#[ts(export)]
pub struct MeetStatus {
    pub settings: MeetSettings,
    pub models: Vec<MeetModel>,
    pub ram_gb: u32,
    /// "idle", "starting", "recording", "transcribing" or "summarizing".
    pub phase: String,
    /// While recording: paused. The microphone is released and the clock stands still.
    pub paused: bool,
    #[ts(type = "number")]
    pub elapsed_ms: u64,
    pub level: f32,
    pub lines: Vec<MeetLine>,
    /// The summary as far as it has been written.
    pub summary: String,
    pub download: Option<MeetDownload>,
    pub error: Option<String>,
}

impl Active {
    /// How long has been recorded: the time since the start without the paused stretches.
    fn recorded_ms(&self) -> u64 {
        let paused = self.paused_for + self.paused_at.map(|t| t.elapsed()).unwrap_or_default();
        self.started.elapsed().saturating_sub(paused).as_millis() as u64
    }
}

struct Active {
    meeting: Meeting,
    started: std::time::Instant,
    /// Since when it is paused, and how long it was paused before; neither counts as recording time.
    paused_at: Option<std::time::Instant>,
    paused_for: std::time::Duration,
    started_label: String,
    audio: Option<PathBuf>,
}

pub struct MeetState {
    dir: PathBuf,
    settings: Mutex<MeetSettings>,
    phase: Mutex<&'static str>,
    active: Mutex<Option<Active>>,
    lines: Arc<Mutex<Vec<Line>>>,
    level: Arc<Mutex<f32>>,
    summary: Mutex<String>,
    download: Mutex<Option<MeetDownload>>,
    error: Mutex<Option<String>>,
    cancel: Arc<AtomicBool>,
    elapsed_ms: Mutex<u64>,
    /// The calendar event this meeting was started from (its title), if any.
    linked: Mutex<Option<String>>,
    /// The customer recognised for this recording (from the calendar event and your customer list).
    customer: Mutex<Option<crate::customers::Customer>>,
    /// The names and terms for the recording in progress: yours, plus the calendar event's title and people.
    terms: Mutex<Vec<String>>,
    ram_gb: u64,
}

impl MeetState {
    pub fn open(dir: &Path) -> MeetState {
        let settings: MeetSettings = std::fs::read(dir.join("meet.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        purge_old_audio(dir, settings.audio_days, std::time::SystemTime::now());
        MeetState {
            dir: dir.to_path_buf(),
            settings: Mutex::new(settings),
            phase: Mutex::new("idle"),
            active: Mutex::new(None),
            lines: Arc::default(),
            level: Arc::default(),
            summary: Mutex::default(),
            download: Mutex::new(None),
            error: Mutex::new(None),
            cancel: Arc::new(AtomicBool::new(false)),
            elapsed_ms: Mutex::new(0),
            linked: Mutex::new(None),
            customer: Mutex::new(None),
            terms: Mutex::new(Vec::new()),
            ram_gb: models::system_ram_gb(),
        }
    }

    fn models_dir(&self) -> PathBuf {
        self.dir.join("models")
    }

    fn save_settings(&self) {
        if let Ok(b) = serde_json::to_vec_pretty(&*self.settings.lock().unwrap()) {
            let tmp = self.dir.join("meet.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("meet.json"));
            }
        }
    }

    /// A meeting is starting, recording or being written up.
    /// The summary model's file and whether it is a Qwen model (which needs "/no_think"), if it is installed.
    pub fn llm_path(&self) -> Result<(PathBuf, bool), String> {
        let settings = self.settings.lock().unwrap().clone();
        let m = models::find(&settings.llm).ok_or("unknown summary model")?;
        if !models::is_installed(&self.models_dir(), m) {
            return Err("download a summary model first (Meetings > Models)".into());
        }
        Ok((models::path(&self.models_dir(), m), m.id.starts_with("qwen3")))
    }

    pub fn is_busy(&self) -> bool {
        *self.phase.lock().unwrap() != "idle"
    }

    fn set_phase(&self, p: &'static str) {
        *self.phase.lock().unwrap() = p;
    }

    fn status(&self) -> MeetStatus {
        let settings = self.settings.lock().unwrap().clone();
        let ram = self.ram_gb;
        let rec_llm = models::recommended_llm(ram).id;
        let dir = self.models_dir();
        let phase = self.phase.lock().unwrap().to_string();
        let paused = self.active.lock().unwrap().as_ref().is_some_and(|a| a.paused_at.is_some());
        let elapsed_ms = match self.active.lock().unwrap().as_ref() {
            Some(a) if phase == "recording" => a.recorded_ms(),
            _ => *self.elapsed_ms.lock().unwrap(),
        };
        MeetStatus {
            models: models::CATALOG
                .iter()
                .map(|m| MeetModel {
                    id: m.id.into(),
                    name: m.name.into(),
                    kind: if m.kind == Kind::Asr { "speech" } else { "summary" }.into(),
                    bytes: m.bytes,
                    installed: models::is_installed(&dir, m),
                    selected: m.id == settings.asr || m.id == settings.llm,
                    recommended: m.id == models::recommended_asr(ram).id || m.id == rec_llm,
                    license: m.license.into(),
                })
                .collect(),
            settings,
            ram_gb: ram as u32,
            phase,
            paused,
            elapsed_ms,
            level: *self.level.lock().unwrap(),
            lines: self.lines.lock().unwrap().iter().map(|l| MeetLine { start_ms: l.start_ms, text: l.text.clone(), speaker: l.speaker.clone() }).collect(),
            summary: self.summary.lock().unwrap().clone(),
            download: self.download.lock().unwrap().clone(),
            error: self.error.lock().unwrap().clone(),
        }
    }
}

fn changed(app: &tauri::AppHandle) {
    let _ = app.emit("meet-changed", ());
}

/// Deletes saved recordings (`*.wav` in the `meeting-audio` folder) older than `days`. Returns how many were removed.
/// 0 days means "keep". Only audio files in that folder are touched, never notes or transcripts.
pub fn purge_old_audio(dir: &Path, days: u32, now: std::time::SystemTime) -> usize {
    if days == 0 {
        return 0;
    }
    let Some(limit) = now.checked_sub(std::time::Duration::from_secs(u64::from(days) * 86_400)) else { return 0 };
    let Ok(entries) = std::fs::read_dir(dir.join("meeting-audio")) else { return 0 };
    let mut removed = 0;
    for e in entries.flatten() {
        let p = e.path();
        let is_wav = p.extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("wav"));
        let old = e.metadata().ok().filter(|m| m.is_file()).and_then(|m| m.modified().ok()).is_some_and(|t| t < limit);
        if is_wav && old && std::fs::remove_file(&p).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[tauri::command]
pub fn meet_status(s: State<'_, MeetState>) -> MeetStatus {
    s.status()
}

#[tauri::command]
pub fn meet_set_settings(s: State<'_, MeetState>, settings: MeetSettings) -> Result<MeetStatus, String> {
    if *s.phase.lock().unwrap() != "idle" {
        return Err("finish the current meeting first".into());
    }
    let asr = models::find(&settings.asr).filter(|m| m.kind == Kind::Asr).ok_or("unknown speech model")?;
    let llm = models::find(&settings.llm).filter(|m| m.kind == Kind::Llm).ok_or("unknown summary model")?;
    if settings.language != "auto" && (settings.language.len() < 2 || settings.language.len() > 3 || !settings.language.bytes().all(|b| b.is_ascii_lowercase())) {
        return Err("the language must be \"auto\" or a code like \"nl\"".into());
    }
    if settings.audio_days > 3650 {
        return Err("keep recordings for at most 3650 days, or choose 0 to keep them".into());
    }
    *s.settings.lock().unwrap() = MeetSettings { asr: asr.id.into(), llm: llm.id.into(), ..settings };
    s.save_settings();
    let days = s.settings.lock().unwrap().audio_days;
    purge_old_audio(&s.dir, days, std::time::SystemTime::now());
    Ok(s.status())
}

#[tauri::command]
pub fn meet_download_model(app: tauri::AppHandle, s: State<'_, MeetState>, id: String) -> Result<(), String> {
    let m = *models::find(&id).ok_or("unknown model")?;
    {
        let mut d = s.download.lock().unwrap();
        if d.as_ref().is_some_and(|d| d.error.is_none()) {
            return Err("a download is already running".into());
        }
        *d = Some(MeetDownload { id: id.clone(), done: 0, total: m.bytes, error: None });
    }
    s.cancel.store(false, Ordering::SeqCst);
    let (dir, cancel) = (s.models_dir(), s.cancel.clone());
    std::thread::spawn(move || {
        let state = app.state::<MeetState>();
        let app2 = app.clone();
        let mut last = std::time::Instant::now();
        let r = models::download(&dir, &m, &cancel, &mut |done, total| {
            if let Some(d) = app2.state::<MeetState>().download.lock().unwrap().as_mut() {
                d.done = done;
                d.total = total;
            }
            if last.elapsed().as_millis() > 300 {
                last = std::time::Instant::now();
                changed(&app2);
            }
        });
        *state.download.lock().unwrap() = match r {
            Ok(()) => None,
            Err(e) if e == "cancelled" => None,
            Err(e) => Some(MeetDownload { id: m.id.into(), done: 0, total: m.bytes, error: Some(e) }),
        };
        changed(&app);
    });
    Ok(())
}

#[tauri::command]
pub fn meet_cancel_download(s: State<'_, MeetState>) {
    s.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn meet_dismiss_error(app: tauri::AppHandle, s: State<'_, MeetState>) {
    *s.error.lock().unwrap() = None;
    let mut d = s.download.lock().unwrap();
    if d.as_ref().is_some_and(|d| d.error.is_some()) {
        *d = None;
    }
    drop(d);
    changed(&app);
}

#[tauri::command]
pub fn meet_remove_model(app: tauri::AppHandle, s: State<'_, MeetState>, id: String) -> Result<MeetStatus, String> {
    if *s.phase.lock().unwrap() != "idle" {
        return Err("finish the current meeting first".into());
    }
    let m = models::find(&id).ok_or("unknown model")?;
    models::remove(&s.models_dir(), m);
    changed(&app);
    Ok(s.status())
}

/// Starts recording. `started_label` is the local date and time the window shows ("2026-12-18 14:05").
#[tauri::command]
pub async fn meet_start(app: tauri::AppHandle, s: State<'_, MeetState>, started_label: String, event_id: Option<String>) -> Result<MeetStatus, String> {
    {
        let mut p = s.phase.lock().unwrap();
        if *p != "idle" {
            return Err("a meeting is already in progress".into());
        }
        *p = "starting";
    }
    *s.error.lock().unwrap() = None;
    if let Some(g) = app.try_state::<std::sync::Arc<crate::gcal::Gcal>>() {
        g.clear_prompt(); // starting a meeting answers the question "Record this meeting?"
    }
    let event = event_id.and_then(|id| app.try_state::<std::sync::Arc<crate::gcal::Gcal>>().and_then(|g| g.event(&id)));
    // Who is this call with? The attendees' company domains and the title are compared with your customer list.
    let (matched, customer_hints) = match app.try_state::<std::sync::Arc<crate::customers::CustomersState>>() {
        Some(cs) => {
            let list = cs.list();
            let m = event.as_ref().and_then(|e| crate::customers::match_event(&list, &e.title, &e.domains, &e.emails)).cloned();
            let hints = cs.hints(m.as_ref().map(|c| c.name.as_str()));
            (m, hints)
        }
        None => (None, vec![]),
    };
    *s.customer.lock().unwrap() = matched;
    {
        let own = noteforge_meet::vocab::parse(&s.settings.lock().unwrap().vocabulary);
        let extra: Vec<String> = event.iter().flat_map(|e| std::iter::once(e.title.clone()).chain(e.people.iter().cloned())).chain(customer_hints).collect();
        *s.terms.lock().unwrap() = noteforge_meet::vocab::merge(&own, &extra);
    }
    *s.linked.lock().unwrap() = event.map(|e| e.title);
    s.lines.lock().unwrap().clear();
    *s.level.lock().unwrap() = 0.0;
    s.summary.lock().unwrap().clear();
    *s.elapsed_ms.lock().unwrap() = 0;
    changed(&app);

    let settings = s.settings.lock().unwrap().clone();
    let terms = s.terms.lock().unwrap().clone();
    let dir = s.dir.clone();
    let model = models::find(&settings.asr).ok_or("unknown speech model")?;
    let model_path = models::path(&s.models_dir(), model);
    let installed = models::is_installed(&s.models_dir(), model);
    let (lines, level) = (s.lines.clone(), s.level.clone());
    let app2 = app.clone();
    let started = tauri::async_runtime::spawn_blocking(move || -> Result<Active, String> {
        if !installed {
            return Err("download the speech model first".into());
        }
        let audio = settings.keep_audio.then(|| {
            let d = dir.join("meeting-audio");
            let _ = std::fs::create_dir_all(&d);
            d.join(format!("{}.wav", started_label.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>()))
        });
        let asr = Asr::start(&model_path)?;
        let events: Arc<dyn Fn(Event) + Send + Sync> = Arc::new(move |e| match e {
            Event::Level(v) => *level.lock().unwrap() = v,
            Event::Line(l) => {
                lines.lock().unwrap().push(l);
                changed(&app2);
            }
            Event::Error(m) => {
                *app2.state::<MeetState>().error.lock().unwrap() = Some(m);
                changed(&app2);
            }
        });
        let meeting = Meeting::start_mic(Box::new(asr), Config { language: settings.language.clone(), audio_path: audio.clone(), system_audio: settings.system_audio, vocabulary: terms.clone() }, events).map_err(|e| mic_hint(&e))?;
        Ok(Active { meeting, started: std::time::Instant::now(), paused_at: None, paused_for: std::time::Duration::ZERO, started_label, audio })
    })
    .await
    .map_err(|e| e.to_string())?;
    match started {
        Ok(a) => {
            *s.active.lock().unwrap() = Some(a);
            s.set_phase("recording");
            changed(&app);
            Ok(s.status())
        }
        Err(e) => {
            s.set_phase("idle");
            changed(&app);
            Err(e)
        }
    }
}

fn mic_hint(e: &str) -> String {
    if cfg!(target_os = "macos") && (e.contains("ermission") || e.contains("did not start")) {
        format!("{e}. Allow Noteforge to use the microphone in System Settings → Privacy & Security → Microphone, then try again.")
    } else {
        e.to_string()
    }
}

/// Pauses the recording: the microphone is released and nothing is heard or kept until it is resumed.
#[tauri::command]
pub async fn meet_pause(app: tauri::AppHandle, s: State<'_, MeetState>) -> Result<MeetStatus, String> {
    {
        let mut guard = s.active.lock().unwrap();
        let a = guard.as_mut().ok_or("no meeting is being recorded")?;
        if a.paused_at.is_none() {
            a.meeting.pause();
            a.paused_at = Some(std::time::Instant::now());
        }
    }
    changed(&app);
    Ok(s.status())
}

/// Carries on recording after a pause.
#[tauri::command]
pub async fn meet_resume(app: tauri::AppHandle, s: State<'_, MeetState>) -> Result<MeetStatus, String> {
    {
        let mut guard = s.active.lock().unwrap();
        let a = guard.as_mut().ok_or("no meeting is being recorded")?;
        if let Some(since) = a.paused_at {
            a.meeting.resume().map_err(|e| mic_hint(&e))?; // stays paused if the microphone cannot be opened
            a.paused_for += since.elapsed();
            a.paused_at = None;
        }
    }
    changed(&app);
    Ok(s.status())
}

/// Stops, transcribes what is left, writes the summary (if a summary model is installed) and saves a note.
#[tauri::command]
pub async fn meet_stop(app: tauri::AppHandle, s: State<'_, MeetState>, title: String, notes: String) -> Result<NoteView, String> {
    let active = s.active.lock().unwrap().take().ok_or("no meeting is being recorded")?;
    *s.elapsed_ms.lock().unwrap() = active.recorded_ms();
    s.set_phase("transcribing");
    changed(&app);
    let (label, audio) = (active.started_label.clone(), active.audio.clone());
    let linked = s.linked.lock().unwrap().take();
    let customer = s.customer.lock().unwrap().take();
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<NoteView, String> {
        let st = app2.state::<MeetState>();
        let transcript = active.meeting.finish()?;
        let settings = st.settings.lock().unwrap().clone();
        let terms = st.terms.lock().unwrap().clone();
        let llm_model = models::find(&settings.llm).ok_or("unknown summary model")?;
        let mut summary_text = None;
        if !transcript.lines.is_empty() && models::is_installed(&st.models_dir(), llm_model) {
            st.set_phase("summarizing");
            changed(&app2);
            // a failed summary must not lose the transcript: the note is saved without it
            let attempt = (|| -> Result<String, String> {
                let mut llm = Llm::start(&models::path(&st.models_dir(), llm_model))?;
                let app3 = app2.clone();
                summary::summarize(&mut llm, &transcript, &notes, &terms, llm_model.id.starts_with("qwen3"), &mut |t| {
                    app3.state::<MeetState>().summary.lock().unwrap().push_str(t);
                    changed(&app3);
                })
            })();
            match attempt {
                Ok(t) => summary_text = Some(t),
                Err(e) => *st.error.lock().unwrap() = Some(format!("The summary could not be written ({e}). The transcript is saved.")),
            }
        }
        let audio_name = audio.as_ref().and_then(|p| p.file_name()).and_then(|n| n.to_str()).map(|n| format!("{n} (in the meeting-audio folder of the app data)"));
        let calendar = linked.clone();
        let body = summary::note_markdown(&label, &transcript, summary_text.as_deref(), &notes, audio_name.as_deref(), calendar.as_deref());
        let title = if !title.trim().is_empty() { title.trim().to_string() } else if let Some(t) = &linked { t.clone() } else { format!("Meeting {label}") };
        let notes_state = app2.state::<Arc<Mutex<Notes>>>();
        let mut guard = notes_state.lock().map_err(|_| "internal state is unavailable".to_string())?;
        // filed under the product you are working on, if one is selected
        let mut tags = vec!["meeting".to_string()];
        let products = app2.state::<Arc<crate::products::ProductsState>>();
        if let Some(p) = products.active() {
            tags.push(crate::products::tag_name(&p.name));
        }
        let folder = products.folder_for(&guard, "Meetings"); // inside the product's notebook when one is selected
        if let Some(cust) = &customer {
            tags.extend(crate::customers::tags_for(cust)); // the customer and its segment, recognised from the invitation
        }
        guard.create_note_in(&folder, &title, &body, &tags)
    })
    .await
    .map_err(|e| e.to_string())?;
    s.set_phase("idle");
    *s.level.lock().unwrap() = 0.0;
    let _ = app.emit("data-changed", ());
    changed(&app);
    result
}

/// Writes the summary of a saved meeting note again, from what the note says now: fix a name or delete a
/// line in the transcript first, then regenerate. Only the summary part of the note is replaced.
#[tauri::command]
pub async fn meet_regenerate(app: tauri::AppHandle, s: State<'_, MeetState>, id: String) -> Result<NoteView, String> {
    {
        let mut p = s.phase.lock().unwrap();
        if *p != "idle" {
            return Err("wait until the current meeting or summary is finished".into());
        }
        *p = "summarizing";
    }
    *s.error.lock().unwrap() = None;
    s.summary.lock().unwrap().clear();
    changed(&app);
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<NoteView, String> {
        let st = app2.state::<MeetState>();
        let settings = st.settings.lock().unwrap().clone();
        let llm_model = models::find(&settings.llm).ok_or("unknown summary model")?;
        if !models::is_installed(&st.models_dir(), llm_model) {
            return Err("download a summary model first (Meetings > Models)".into());
        }
        let notes_state = app2.state::<Arc<Mutex<Notes>>>();
        let note = notes_state.lock().map_err(|_| "internal state is unavailable".to_string())?.get(&id)?;
        let parsed = summary::parse_note(&note.body, &settings.language).ok_or("this note has no meeting transcript")?;
        if parsed.transcript.lines.is_empty() {
            return Err("the transcript is empty, so there is nothing to summarize".into());
        }
        let terms = noteforge_meet::vocab::parse(&settings.vocabulary);
        let mut llm = Llm::start(&models::path(&st.models_dir(), llm_model))?;
        let app3 = app2.clone();
        let text = summary::summarize(&mut llm, &parsed.transcript, &parsed.notes, &terms, llm_model.id.starts_with("qwen3"), &mut |t| {
            app3.state::<MeetState>().summary.lock().unwrap().push_str(t);
            changed(&app3);
        })?;
        let body = summary::replace_summary(&note.body, &text).ok_or("this note has no place for a summary")?;
        // safety: the transcript and your notes must come out exactly as they went in, or nothing is saved
        match summary::parse_note(&body, &settings.language) {
            Some(after) if after.transcript.lines == parsed.transcript.lines && after.notes == parsed.notes => {}
            _ => return Err("the note was not changed, because the transcript would not have stayed exactly the same".into()),
        }
        let mut guard = notes_state.lock().map_err(|_| "internal state is unavailable".to_string())?;
        let new_id = guard.update(&id, &note.title, &body, note.pinned)?;
        guard.get(&new_id)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    s.summary.lock().unwrap().clear();
    s.set_phase("idle");
    if let Err(e) = &result {
        *s.error.lock().unwrap() = Some(e.clone());
    }
    changed(&app);
    let _ = app.emit("data-changed", ());
    result
}

/// Throws the current recording away without saving anything.
#[tauri::command]
pub async fn meet_discard(app: tauri::AppHandle, s: State<'_, MeetState>) -> Result<(), String> {
    let taken = s.active.lock().unwrap().take();
    if let Some(a) = taken {
        let audio = a.audio.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || a.meeting.finish()).await;
        if let Some(p) = audio {
            let _ = std::fs::remove_file(p);
        }
    }
    s.lines.lock().unwrap().clear();
    s.set_phase("idle");
    changed(&app);
    Ok(())
}

#[cfg(test)]
mod retention_tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    fn file(dir: &Path, name: &str, age_days: u64) {
        let p = dir.join("meeting-audio").join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"x").unwrap();
        let f = std::fs::File::options().write(true).open(&p).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(age_days * 86_400 + 60)).unwrap();
    }

    #[test]
    fn old_recordings_are_deleted_and_everything_else_stays() {
        let dir = std::env::temp_dir().join(format!("nf-retention-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        file(&dir, "old.wav", 40);
        file(&dir, "new.wav", 2);
        file(&dir, "old-notes.txt", 400); // not audio: never touched
        std::fs::write(dir.join("keep-me.wav"), b"x").unwrap(); // outside meeting-audio: never touched
        assert_eq!(purge_old_audio(&dir, 30, SystemTime::now()), 1);
        assert!(!dir.join("meeting-audio/old.wav").exists());
        assert!(dir.join("meeting-audio/new.wav").exists());
        assert!(dir.join("meeting-audio/old-notes.txt").exists());
        assert!(dir.join("keep-me.wav").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn zero_days_keeps_everything() {
        let dir = std::env::temp_dir().join(format!("nf-retention0-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        file(&dir, "ancient.wav", 2000);
        assert_eq!(purge_old_audio(&dir, 0, SystemTime::now()), 0);
        assert!(dir.join("meeting-audio/ancient.wav").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
