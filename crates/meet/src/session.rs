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
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Transcript {
    pub lines: Vec<Line>,
    /// The language heard most ("nl", "en", …), empty if nothing was said.
    pub language: String,
    pub duration_ms: u64,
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
    /// Names and terms to help the speech engine (see `vocab`).
    pub vocabulary: Vec<String>,
}

pub struct Meeting {
    tx: Option<mpsc::Sender<Vec<f32>>>,
    worker: Option<JoinHandle<Result<Transcript, String>>>,
    capture: Option<Capture>,
}

impl Meeting {
    pub fn new(mut asr: Box<dyn Transcribe>, cfg: Config, events: Arc<dyn Fn(Event) + Send + Sync>) -> Meeting {
        let (tx, rx) = mpsc::channel::<Vec<f32>>();
        let worker = thread::spawn(move || {
            let mut chunker = Chunker::default();
            let mut wav = match &cfg.audio_path {
                Some(p) => Some(WavWriter::create(p, RATE)?),
                None => None,
            };
            let mut lines: Vec<Line> = Vec::new();
            let mut langs: HashMap<String, usize> = HashMap::new();
            let mut total: u64 = 0;
            let mut errors = 0usize;
            let mut level_at = 0u64;
            let mut handle = |chunk: crate::chunker::Chunk, lines: &mut Vec<Line>, langs: &mut HashMap<String, usize>, errors: &mut usize| {
                let prompt: String = lines.iter().rev().take(3).map(|l| l.text.as_str()).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" ");
                let prompt: String = prompt.chars().rev().take(200).collect::<Vec<_>>().into_iter().rev().collect();
                let prompt = crate::vocab::asr_prompt(&cfg.vocabulary, &prompt);
                match asr.transcribe(&chunk.samples, &cfg.language, &prompt) {
                    Ok(p) if !p.text.is_empty() => {
                        *langs.entry(p.language).or_default() += 1;
                        let line = Line { start_ms: chunk.start_ms, text: p.text };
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
                    Ok(samples) => {
                        total += samples.len() as u64;
                        if let Some(w) = wav.as_mut() {
                            w.write(&samples)?;
                        }
                        if total - level_at >= RATE as u64 / 10 {
                            level_at = total;
                            events(Event::Level((rms(&samples) * 6.0).min(1.0)));
                        }
                        for c in chunker.push(&samples) {
                            handle(c, &mut lines, &mut langs, &mut errors);
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
            if let Some(c) = chunker.finish() {
                handle(c, &mut lines, &mut langs, &mut errors);
            }
            if let Some(w) = wav {
                w.finish()?;
            }
            if lines.is_empty() && errors > 0 {
                return Err("the recording could not be transcribed".into());
            }
            let language = langs.into_iter().max_by_key(|(_, n)| *n).map(|(l, _)| l).unwrap_or_default();
            Ok(Transcript { lines, language, duration_ms: total * 1000 / RATE as u64 })
        });
        Meeting { tx: Some(tx), worker: Some(worker), capture: None }
    }

    /// Records from the default microphone.
    pub fn start_mic(asr: Box<dyn Transcribe>, cfg: Config, events: Arc<dyn Fn(Event) + Send + Sync>) -> Result<Meeting, String> {
        let mut m = Meeting::new(asr, cfg, events);
        let tx = m.tx.as_ref().unwrap().clone();
        m.capture = Some(Capture::start(move |s| {
            let _ = tx.send(s.to_vec());
        })?);
        Ok(m)
    }

    pub fn feed(&self, samples: &[f32]) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(samples.to_vec());
        }
    }

    /// Stops recording, transcribes what is left, and returns the whole transcript.
    pub fn finish(mut self) -> Result<Transcript, String> {
        if let Some(c) = self.capture.take() {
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
        Config { language: "auto".into(), audio_path: None, vocabulary: vec![] }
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
        let m = Meeting::new(Box::new(Fake(0)), Config { language: "nl".into(), audio_path: Some(p.clone()), vocabulary: vec![] }, Arc::new(|_| {}));
        m.feed(&tone(2));
        m.finish().unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().len(), 44 + 2 * RATE as u64 * 2);
        let _ = std::fs::remove_file(p);
    }
}
