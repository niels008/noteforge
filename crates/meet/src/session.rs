//! One recording: audio in, transcript lines out, live. The speech engine is behind a trait so the logic is
//! tested without a model, and `feed` lets tests (and later other audio sources) supply the samples.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use crate::asr::{Asr, Piece};
use crate::audio::{rms, Capture, RATE};
use crate::chunker::Chunker;
use crate::echo::EchoGate;
use crate::tap::SystemCapture;
use crate::wav::WavWriter;

pub trait Transcribe: Send {
    fn transcribe(&mut self, samples: &[f32], language: &str, prompt: &str) -> Result<Piece, String>;
}

impl Transcribe for Asr {
    fn transcribe(&mut self, samples: &[f32], language: &str, prompt: &str) -> Result<Piece, String> {
        Asr::transcribe(self, samples, language, prompt)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub start_ms: u64,
    pub text: String,
    /// "Me" (your microphone), "Them" (the call's audio), or empty when only one source is recorded.
    pub speaker: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Transcript {
    pub lines: Vec<Line>,
    /// The language heard most ("nl", "en", …), empty if nothing was said.
    pub language: String,
    pub duration_ms: u64,
}

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| w.to_lowercase()).collect()
}

/// Speech engines sometimes get stuck on noisy audio and repeat one phrase ("to use the portal to use the portal …").
/// A phrase of one to six words that comes back three or more times in a row is kept once.
pub fn collapse_loops(text: &str) -> String {
    let mut w: Vec<&str> = text.split_whitespace().collect();
    let norm = |s: &str| s.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    'again: loop {
        for n in 1..=6usize {
            if w.len() < n * 3 {
                break;
            }
            let mut i = 0;
            while i + n * 3 <= w.len() {
                let same = |a: usize, b: usize| (0..n).all(|k| norm(w[a + k]) == norm(w[b + k]));
                if same(i, i + n) && same(i + n, i + 2 * n) {
                    let mut end = i + 2 * n;
                    while end + n <= w.len() && same(i, end) {
                        end += n;
                    }
                    w.drain(i + n..end);
                    continue 'again;
                }
                i += 1;
            }
        }
        break;
    }
    w.join(" ")
}

/// Without headphones the microphone also hears the call. Drops a "Me" line whose words are (nearly) all in a
/// "Them" line within 20 seconds of it. Short lines are kept, so a real "yes" or "ok" is never lost.
pub fn drop_echoes(lines: Vec<Line>) -> Vec<Line> {
    let them: Vec<(u64, Vec<String>)> = lines.iter().filter(|l| l.speaker == "Them").map(|l| (l.start_ms, words(&l.text))).collect();
    lines
        .into_iter()
        .filter(|l| {
            if l.speaker != "Me" {
                return true;
            }
            let mine = words(&l.text);
            if mine.len() < 4 {
                return true;
            }
            let echo = them.iter().any(|(t, w)| t.abs_diff(l.start_ms) <= 20_000 && mine.iter().filter(|m| w.contains(m)).count() * 10 >= mine.len() * 7);
            !echo
        })
        .collect()
}

#[derive(Clone, Debug)]
pub enum Event {
    /// Loudness 0..1 for a level meter.
    Level(f32),
    Line(Line),
    Error(String),
}

#[derive(Clone, Debug)]
pub struct Config {
    /// "auto" or a language code.
    pub language: String,
    /// Where to keep the audio; `None` means the audio is never written anywhere.
    pub audio_path: Option<PathBuf>,
    /// Also record what the computer plays (the other side of a call) and label lines Me and Them.
    pub system_audio: bool,
    /// Names and terms to help the speech engine (see `vocab`).
    pub vocabulary: Vec<String>,
}

pub struct Meeting {
    tx: Option<mpsc::Sender<(u8, Vec<f32>)>>,
    worker: Option<JoinHandle<Result<Transcript, String>>>,
    capture: Option<Capture>,
    system: Option<SystemCapture>,
    /// The call's audio was being recorded, so resuming records it again.
    want_system: bool,
    paused: bool,
}

const MIC: u8 = 0;
const SYSTEM: u8 = 1;
/// Not audio: tells the worker to transcribe what is waiting now (a pause), so words before a pause are not glued to words after it.
const FLUSH: u8 = 2;

impl Meeting {
    pub fn new(asr: Box<dyn Transcribe>, cfg: Config, events: Arc<dyn Fn(Event) + Send + Sync>) -> Meeting {
        let (tx, rx) = mpsc::channel::<(u8, Vec<f32>)>();
        Meeting::spawn(asr, cfg, events, tx, rx)
    }

    fn spawn(mut asr: Box<dyn Transcribe>, cfg: Config, events: Arc<dyn Fn(Event) + Send + Sync>, tx: mpsc::Sender<(u8, Vec<f32>)>, rx: mpsc::Receiver<(u8, Vec<f32>)>) -> Meeting {
        let worker = thread::spawn(move || {
            let mut chunkers = [Chunker::default(), Chunker::default()];
            let mut gate = EchoGate::default();
            let mut wav = match &cfg.audio_path {
                Some(p) => Some(WavWriter::create(p, RATE)?),
                None => None,
            };
            let mut lines: Vec<Line> = Vec::new();
            let mut langs: HashMap<String, usize> = HashMap::new();
            let mut total: u64 = 0;
            let mut errors = 0usize;
            let mut level_at = 0u64;
            let mut handle = |source: u8, chunk: crate::chunker::Chunk, lines: &mut Vec<Line>, langs: &mut HashMap<String, usize>, errors: &mut usize| {
                let speaker = if !cfg.system_audio { "" } else if source == MIC { "Me" } else { "Them" };
                let prompt: String = lines.iter().rev().filter(|l| l.speaker == speaker).take(3).map(|l| l.text.as_str()).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" ");
                let prompt: String = prompt.chars().rev().take(200).collect::<Vec<_>>().into_iter().rev().collect();
                let prompt = crate::vocab::asr_prompt(&cfg.vocabulary, &prompt);
                match asr.transcribe(&chunk.samples, &cfg.language, &prompt) {
                    Ok(p) if !collapse_loops(&p.text).is_empty() => {
                        *langs.entry(p.language).or_default() += 1;
                        let line = Line { start_ms: chunk.start_ms, text: collapse_loops(&p.text), speaker: speaker.to_string() };
                        events(Event::Line(line.clone()));
                        lines.push(line);
                    }
                    Ok(_) => {}
                    Err(e) => {
                        *errors += 1;
                        events(Event::Error(e));
                    }
                }
            };
            loop {
                match rx.recv_timeout(Duration::from_millis(100)) {
                    Ok((FLUSH, _)) => {
                        // a pause: everything recorded so far is transcribed now
                        if cfg.system_audio {
                            let rest = gate.finish_mic();
                            for c in chunkers[MIC as usize].push(&rest) {
                                handle(MIC, c, &mut lines, &mut langs, &mut errors);
                            }
                        }
                        for source in [MIC, SYSTEM] {
                            if let Some(c) = chunkers[source as usize].finish() {
                                handle(source, c, &mut lines, &mut langs, &mut errors);
                            }
                        }
                    }
                    Ok((source, samples)) => {
                        // the length of the recording is the microphone's (the call's audio only adds to it)
                        if source == MIC {
                            total += samples.len() as u64;
                            if let Some(w) = wav.as_mut() {
                                w.write(&samples)?;
                            }
                            if total - level_at >= RATE as u64 / 10 {
                                level_at = total;
                                events(Event::Level((rms(&samples) * 6.0).min(1.0)));
                            }
                        }
                        // with the call's audio recorded too, the microphone's copy of the speakers is muted before cutting
                        let fed = if !cfg.system_audio {
                            samples
                        } else if source == SYSTEM {
                            gate.push_system(&samples);
                            samples
                        } else {
                            gate.push_mic(&samples)
                        };
                        for c in chunkers[source as usize & 1].push(&fed) {
                            handle(source, c, &mut lines, &mut langs, &mut errors);
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
            if cfg.system_audio {
                let rest = gate.finish_mic();
                for c in chunkers[MIC as usize].push(&rest) {
                    handle(MIC, c, &mut lines, &mut langs, &mut errors);
                }
            }
            for source in [MIC, SYSTEM] {
                if let Some(c) = chunkers[source as usize].finish() {
                    handle(source, c, &mut lines, &mut langs, &mut errors);
                }
            }
            if let Some(w) = wav {
                w.finish()?;
            }
            if lines.is_empty() && errors > 0 {
                return Err("the recording could not be transcribed".into());
            }
            // the two sources are cut at different moments: put the lines in time order, and drop your microphone's
            // copy of what the speakers played (no headphones)
            lines.sort_by_key(|l| l.start_ms);
            let lines = if cfg.system_audio { drop_echoes(lines) } else { lines };
            let language = langs.into_iter().max_by_key(|(_, n)| *n).map(|(l, _)| l).unwrap_or_default();
            Ok(Transcript { lines, language, duration_ms: total * 1000 / RATE as u64 })
        });
        Meeting { tx: Some(tx), worker: Some(worker), capture: None, system: None, want_system: false, paused: false }
    }

    /// Records from the default microphone.
    pub fn start_mic(asr: Box<dyn Transcribe>, cfg: Config, events: Arc<dyn Fn(Event) + Send + Sync>) -> Result<Meeting, String> {
        let (tx, rx) = mpsc::channel::<(u8, Vec<f32>)>();
        let mut cfg = cfg;
        let mut system = None;
        if cfg.system_audio {
            let txs = tx.clone();
            match SystemCapture::start(move |s| {
                let _ = txs.send((SYSTEM, s.to_vec()));
            }) {
                Ok(c) => system = Some(c),
                Err(e) => events(Event::Error(format!("Only your microphone is recorded, not the other side of the call: {e}"))),
            }
        }
        cfg.system_audio = system.is_some(); // labels Me and Them only make sense with both sides
        let mut m = Meeting::spawn(asr, cfg, events, tx.clone(), rx);
        m.want_system = system.is_some();
        m.system = system;
        m.capture = Some(Capture::start(move |s| {
            let _ = tx.send((MIC, s.to_vec()));
        })?);
        Ok(m)
    }

    pub fn is_paused(&self) -> bool {
        self.paused
    }

    /// Pauses: the microphone (and the call's audio) are released, so nothing is heard or kept until `resume`, and what was
    /// said before the pause is transcribed now. The time of the paused stretch is not part of the recording.
    pub fn pause(&mut self) {
        if self.paused {
            return;
        }
        if let Some(c) = self.capture.take() {
            c.stop();
        }
        if let Some(c) = self.system.take() {
            c.stop();
        }
        if let Some(tx) = &self.tx {
            let _ = tx.send((FLUSH, Vec::new()));
        }
        self.paused = true;
    }

    /// Records again after a pause. If the microphone cannot be opened it stays paused and says why.
    pub fn resume(&mut self) -> Result<(), String> {
        if !self.paused {
            return Ok(());
        }
        let tx = self.tx.clone().ok_or("the meeting has ended")?;
        let txm = tx.clone();
        self.capture = Some(Capture::start(move |s| {
            let _ = txm.send((MIC, s.to_vec()));
        })?);
        if self.want_system {
            // the call's audio is a bonus: if it does not come back, the microphone alone carries on
            self.system = SystemCapture::start(move |s| {
                let _ = tx.send((SYSTEM, s.to_vec()));
            })
            .ok();
        }
        self.paused = false;
        Ok(())
    }

    pub fn feed(&self, samples: &[f32]) {
        if let Some(tx) = &self.tx {
            let _ = tx.send((MIC, samples.to_vec()));
        }
    }

    /// Supplies samples as if they came from the call's audio (for tests).
    pub fn feed_system(&self, samples: &[f32]) {
        if let Some(tx) = &self.tx {
            let _ = tx.send((SYSTEM, samples.to_vec()));
        }
    }

    /// Stops recording, transcribes what is left, and returns the whole transcript.
    pub fn finish(mut self) -> Result<Transcript, String> {
        if let Some(c) = self.capture.take() {
            c.stop();
        }
        if let Some(c) = self.system.take() {
            c.stop();
        }
        self.tx.take(); // closes the channel: the worker flushes and ends
        self.worker.take().ok_or("already finished")?.join().map_err(|_| "the transcription stopped unexpectedly".to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Fake(usize);
    impl Transcribe for Fake {
        fn transcribe(&mut self, s: &[f32], _: &str, _: &str) -> Result<Piece, String> {
            self.0 += 1;
            Ok(Piece { text: format!("piece {} ({} s)", self.0, s.len() / RATE as usize), language: "nl".into() })
        }
    }
    struct Broken;
    impl Transcribe for Broken {
        fn transcribe(&mut self, _: &[f32], _: &str, _: &str) -> Result<Piece, String> {
            Err("engine died".into())
        }
    }

    fn tone(secs: usize) -> Vec<f32> {
        (0..secs * RATE as usize).map(|i| (i as f32 * 0.1).sin() * 0.3).collect()
    }
    fn cfg() -> Config {
        Config { language: "auto".into(), audio_path: None, system_audio: false, vocabulary: vec![] }
    }

    #[test]
    fn a_pause_transcribes_what_came_before_and_the_paused_time_is_not_counted() {
        let seen: Arc<Mutex<Vec<Line>>> = Arc::default();
        let s2 = seen.clone();
        let mut m = Meeting::new(Box::new(Fake(0)), cfg(), Arc::new(move |e| if let Event::Line(l) = e { s2.lock().unwrap().push(l) }));
        m.feed(&tone(3));
        m.pause();
        assert!(m.is_paused());
        // the line before the pause arrives although the piece was shorter than a normal cut
        for _ in 0..50 {
            if !seen.lock().unwrap().is_empty() { break; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(seen.lock().unwrap().len(), 1);
        m.feed(&tone(3)); // after the pause (the test feeds directly, there is no microphone)
        let t = m.finish().unwrap();
        assert_eq!(t.lines.len(), 2);
        assert_eq!(t.lines[1].start_ms, 3000); // continues where the recording left off
        assert_eq!(t.duration_ms, 6000);
    }

    #[test]
    fn lines_arrive_live_in_order_with_times_and_the_language() {
        let seen: Arc<Mutex<Vec<Line>>> = Arc::default();
        let s2 = seen.clone();
        let m = Meeting::new(Box::new(Fake(0)), cfg(), Arc::new(move |e| if let Event::Line(l) = e { s2.lock().unwrap().push(l) }));
        m.feed(&tone(30)); // cut at the 28 s maximum, the rest at the end
        m.feed(&tone(5));
        let t = m.finish().unwrap();
        assert_eq!(t.lines.len(), 2);
        assert_eq!(t.lines[0].start_ms, 0);
        assert_eq!(t.lines[1].start_ms, 28_000);
        assert_eq!(t.language, "nl");
        assert_eq!(t.duration_ms, 35_000);
        assert_eq!(*seen.lock().unwrap(), t.lines);
    }

    struct Spy(Arc<Mutex<Vec<String>>>);
    impl Transcribe for Spy {
        fn transcribe(&mut self, _: &[f32], _: &str, p: &str) -> Result<Piece, String> {
            self.0.lock().unwrap().push(p.to_string());
            Ok(Piece { text: "hello there".into(), language: "en".into() })
        }
    }

    #[test]
    fn the_vocabulary_reaches_the_speech_engine_with_the_previous_words() {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let m = Meeting::new(Box::new(Spy(seen.clone())), Config { vocabulary: vec!["Youforce".into()], ..cfg() }, Arc::new(|_| {}));
        m.feed(&tone(30));
        m.feed(&tone(5));
        m.finish().unwrap();
        let p = seen.lock().unwrap().clone();
        assert_eq!(p[0], "Names and terms: Youforce.");
        assert_eq!(p[1], "Names and terms: Youforce. hello there");
    }

    #[test]
    fn silence_makes_an_empty_transcript_not_an_error() {
        let m = Meeting::new(Box::new(Fake(0)), cfg(), Arc::new(|_| {}));
        m.feed(&vec![0.0; RATE as usize * 10]);
        let t = m.finish().unwrap();
        assert!(t.lines.is_empty());
        assert_eq!(t.duration_ms, 10_000);
    }

    #[test]
    fn a_dead_engine_is_reported_instead_of_an_empty_note() {
        let errors: Arc<Mutex<usize>> = Arc::default();
        let e2 = errors.clone();
        let m = Meeting::new(Box::new(Broken), cfg(), Arc::new(move |e| if let Event::Error(_) = e { *e2.lock().unwrap() += 1 }));
        m.feed(&tone(10));
        assert!(m.finish().is_err());
        assert_eq!(*errors.lock().unwrap(), 1);
    }

    #[test]
    fn audio_is_only_written_when_asked() {
        let p = std::env::temp_dir().join(format!("nf-session-{}.wav", std::process::id()));
        let m = Meeting::new(Box::new(Fake(0)), Config { language: "nl".into(), audio_path: Some(p.clone()), system_audio: false, vocabulary: vec![] }, Arc::new(|_| {}));
        m.feed(&tone(2));
        m.finish().unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().len(), 44 + 2 * RATE as u64 * 2);
        let _ = std::fs::remove_file(p);
    }

    fn line(ms: u64, who: &str, text: &str) -> Line {
        Line { start_ms: ms, text: text.into(), speaker: who.into() }
    }

    #[test]
    fn the_microphone_copy_of_the_speakers_is_dropped_but_real_replies_stay() {
        let lines = vec![
            line(1_000, "Them", "We should ship the payroll release on Monday morning"),
            line(2_000, "Me", "we should ship the payroll release on monday"),
            line(9_000, "Me", "Yes"),
            line(10_000, "Me", "I think that works for the testing team"),
            line(60_000, "Me", "we should ship the payroll release on monday"),
        ];
        let kept: Vec<_> = drop_echoes(lines).into_iter().map(|l| (l.start_ms, l.speaker)).collect();
        assert_eq!(kept, [(1_000, "Them".to_string()), (9_000, "Me".to_string()), (10_000, "Me".to_string()), (60_000, "Me".to_string())]);
    }

    #[test]
    fn two_sources_are_labelled_and_come_out_in_time_order() {
        let m = Meeting::new(Box::new(Fake(0)), Config { system_audio: true, ..cfg() }, Arc::new(|_| {}));
        m.feed(&tone(5)); // me, 0 to 5 s
        m.feed_system(&vec![0.0; RATE as usize * 6]); // silence on the call: nothing heard
        m.feed_system(&tone(3));
        let t = m.finish().unwrap();
        assert!(t.lines.iter().any(|l| l.speaker == "Me"));
        assert!(t.lines.iter().any(|l| l.speaker == "Them"));
        assert!(t.lines.windows(2).all(|w| w[0].start_ms <= w[1].start_ms));
    }

    #[test]
    fn a_stuck_phrase_is_kept_once() {
        assert_eq!(collapse_loops("We will be able to use the portal to use the portal to use the portal to use the portal."), "We will be able to use the portal");
        assert_eq!(collapse_loops("no no no no stop"), "no stop");
        assert_eq!(collapse_loops("It is what it is, really."), "It is what it is, really.");
        assert_eq!(collapse_loops("ja ja dat klopt"), "ja ja dat klopt", "two repeats are normal speech");
    }
}
