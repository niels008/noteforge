//! Cuts a live stream of samples into pieces for the speech model: at a pause once a piece is long enough,
//! never longer than the model likes, and silent pieces are dropped (a speech model invents words for silence).

use crate::audio::{rms, RATE};

const MIN_SECS: usize = 6;
const MAX_SECS: usize = 28;
const PAUSE_MS: usize = 600;
const PAUSE_RMS: f32 = 0.006;
const SPEECH_RMS: f32 = 0.004;
const MIN_PIECE_SECS: f32 = 0.8;

pub struct Chunk {
    pub start_ms: u64,
    pub samples: Vec<f32>,
}

#[derive(Default)]
pub struct Chunker {
    buf: Vec<f32>,
    /// Samples already handed out (for timestamps).
    done: u64,
}

impl Chunker {
    pub fn push(&mut self, samples: &[f32]) -> Vec<Chunk> {
        self.buf.extend_from_slice(samples);
        let mut out = Vec::new();
        let rate = RATE as usize;
        loop {
            let len = self.buf.len();
            let pause = rate * PAUSE_MS / 1000;
            let at_pause = len >= rate * MIN_SECS && len >= pause && rms(&self.buf[len - pause..]) < PAUSE_RMS;
            if at_pause || len >= rate * MAX_SECS {
                // at a pause take everything; otherwise only as much as the model likes
                let n = if at_pause { len.min(rate * MAX_SECS) } else { rate * MAX_SECS };
                out.extend(self.cut(n));
            } else {
                break;
            }
        }
        out
    }

    /// The rest of the audio at the end of a meeting.
    pub fn finish(&mut self) -> Option<Chunk> {
        let len = self.buf.len();
        self.cut(len)
    }

    fn cut(&mut self, len: usize) -> Option<Chunk> {
        let piece: Vec<f32> = self.buf.drain(..len).collect();
        let start_ms = self.done * 1000 / RATE as u64;
        self.done += piece.len() as u64;
        let secs = piece.len() as f32 / RATE as f32;
        (secs >= MIN_PIECE_SECS && rms(&piece) >= SPEECH_RMS).then_some(Chunk { start_ms, samples: piece })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(secs: f32, amp: f32) -> Vec<f32> {
        (0..(secs * RATE as f32) as usize).map(|i| (i as f32 * 0.1).sin() * amp).collect()
    }

    #[test]
    fn silence_is_dropped() {
        let mut c = Chunker::default();
        assert!(c.push(&vec![0.0; RATE as usize * 40]).is_empty());
        assert!(c.finish().is_none());
    }

    #[test]
    fn a_pause_after_enough_speech_cuts_a_piece_with_its_start_time() {
        let mut c = Chunker::default();
        let mut a = tone(7.0, 0.3);
        a.extend(vec![0.0; RATE as usize]); // a pause
        let first = c.push(&a);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].start_ms, 0);
        let second = c.push(&tone(3.0, 0.3));
        assert!(second.is_empty());
        let rest = c.finish().unwrap();
        assert!(rest.start_ms >= 7_000, "{}", rest.start_ms);
    }

    #[test]
    fn continuous_speech_is_cut_at_the_maximum() {
        let mut c = Chunker::default();
        let chunks = c.push(&tone(60.0, 0.3));
        assert_eq!(chunks.len(), 2);
        assert!(chunks.iter().all(|k| k.samples.len() <= RATE as usize * MAX_SECS));
    }

    #[test]
    fn a_short_blip_is_not_transcribed() {
        let mut c = Chunker::default();
        c.push(&tone(0.3, 0.3));
        assert!(c.finish().is_none());
    }
}
