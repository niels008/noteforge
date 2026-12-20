//! Echo gate: without headphones the microphone also hears the other side of the call through the speakers.
//! That copy used to land in the "Me" channel, where it kept the pause detection from cutting pieces and made the
//! speech engine invent text (translations, repeated phrases). Here the microphone is muted while it carries
//! nothing but the speakers' sound, and passes again as soon as you speak louder than the echo would be.
//!
//! How loud the echo is (the share of the speaker level that reaches the microphone) is learned from the call itself:
//! it is the upper envelope of the mic-to-speaker level ratio in the cleanest recent second of the call (a second
//! with you talking over it has a higher ratio and is ignored). No delay alignment is needed, because the mic frame
//! is compared with the loudest call audio of the last 400 ms.

use std::collections::VecDeque;

use crate::audio::rms;

const FRAME: usize = 160; // 10 ms
const WINDOW_FRAMES: usize = 40; // the call audio of the last 400 ms
const SYSTEM_ACTIVE: f32 = 0.006; // below this the call is quiet and the microphone passes as it is
const LOOKAHEAD: usize = 5; // frames of call audio after the microphone frame that are taken into account (50 ms)
const MAX_WAIT: usize = 50; // 500 ms
const KEEP: usize = 200; // frames of call audio kept
const BLOCK: usize = 100; // active frames (1 s) per estimate
const BLOCKS: usize = 30;
const DEFAULT_LEAK: f32 = 0.3;
/// The microphone must be this many times louder than the estimated echo to count as you speaking.
const MARGIN: f32 = 1.6;

pub struct EchoGate {
    /// Levels of the call audio's frames, by frame number (the newest `KEEP` of them).
    system_frames: VecDeque<f32>,
    /// The frame number of the first entry of `system_frames`, and how many frames of call audio arrived in all.
    system_first: usize,
    system_count: usize,
    system_part: Vec<f32>,
    /// Microphone frames waiting for the call audio to catch up (the two arrive separately and not in step).
    mic_pending: VecDeque<Vec<f32>>,
    mic_next: usize,
    mic_part: Vec<f32>,
    block: Vec<f32>,
    /// For each recent second, the level below which 90 % of the mic-to-speaker ratios were.
    estimates: VecDeque<f32>,
}

impl Default for EchoGate {
    fn default() -> Self {
        EchoGate { system_frames: VecDeque::new(), system_first: 0, system_count: 0, system_part: Vec::new(), mic_pending: VecDeque::new(), mic_next: 0, mic_part: Vec::new(), block: Vec::new(), estimates: VecDeque::new() }
    }
}

impl EchoGate {
    pub fn push_system(&mut self, samples: &[f32]) {
        self.system_part.extend_from_slice(samples);
        while self.system_part.len() >= FRAME {
            let f: Vec<f32> = self.system_part.drain(..FRAME).collect();
            self.system_frames.push_back(rms(&f));
            self.system_count += 1;
            if self.system_frames.len() > KEEP {
                self.system_frames.pop_front();
                self.system_first += 1;
            }
        }
    }

    /// The estimated share of the call audio's level that the microphone picks up: the cleanest recent second.
    fn leak(&self) -> f32 {
        self.estimates.iter().copied().fold(None, |m: Option<f32>, v| Some(m.map_or(v, |m| m.min(v)))).map_or(DEFAULT_LEAK, |v| v.clamp(0.02, 1.5))
    }

    fn learn(&mut self, ratio: f32) {
        self.block.push(ratio);
        if self.block.len() >= BLOCK {
            self.block.sort_by(|a, b| a.total_cmp(b));
            self.estimates.push_back(self.block[self.block.len() * 9 / 10]);
            if self.estimates.len() > BLOCKS {
                self.estimates.pop_front();
            }
            self.block.clear();
        }
    }

    /// Decides about one microphone frame (number `k`) from the call audio around it: the 400 ms before and 50 ms after.
    fn gate(&mut self, k: usize, f: Vec<f32>) -> Vec<f32> {
        let from = k.saturating_sub(WINDOW_FRAMES).max(self.system_first);
        let to = (k + LOOKAHEAD + 1).min(self.system_count);
        let s = (from..to).map(|n| self.system_frames[n - self.system_first]).fold(0.0f32, f32::max);
        if s < SYSTEM_ACTIVE {
            return f;
        }
        let m = rms(&f);
        self.learn(m / s);
        if m < MARGIN * self.leak() * s { vec![0.0; FRAME] } else { f }
    }

    /// The microphone's samples with the echo muted. Whole 10 ms frames only, and a frame is released when the call
    /// audio has reached 50 ms past it (or after half a second, when there is no call audio): the rest waits.
    pub fn push_mic(&mut self, samples: &[f32]) -> Vec<f32> {
        self.mic_part.extend_from_slice(samples);
        while self.mic_part.len() >= FRAME {
            let f: Vec<f32> = self.mic_part.drain(..FRAME).collect();
            self.mic_pending.push_back(f);
        }
        let mut out = Vec::new();
        while let Some(f) = self.mic_pending.front() {
            let ready = self.system_count >= self.mic_next + LOOKAHEAD + 1 || self.mic_pending.len() > MAX_WAIT;
            if !ready {
                break;
            }
            let f = f.clone();
            self.mic_pending.pop_front();
            let k = self.mic_next;
            self.mic_next += 1;
            out.extend(self.gate(k, f));
        }
        out
    }

    /// Everything still waiting (the end of a recording), gated with the call audio there is.
    pub fn finish_mic(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        while let Some(f) = self.mic_pending.pop_front() {
            let k = self.mic_next;
            self.mic_next += 1;
            out.extend(self.gate(k, f));
        }
        out.extend(std::mem::take(&mut self.mic_part));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(n: usize, amp: f32, f: f32) -> Vec<f32> {
        (0..n).map(|i| (i as f32 * f).sin() * amp).collect()
    }

    fn run(gate: &mut EchoGate, sys: &[f32], mic: &[f32]) -> Vec<f32> {
        let mut out = Vec::new();
        for (s, m) in sys.chunks(1600).zip(mic.chunks(1600)) {
            gate.push_system(s);
            out.extend(gate.push_mic(m));
        }
        out
    }

    #[test]
    fn a_microphone_that_only_hears_the_speakers_is_muted() {
        let mut g = EchoGate::default();
        let sys = tone(32_000, 0.2, 0.07);
        let mic: Vec<f32> = sys.iter().map(|x| x * 0.3).collect(); // the echo, 30 % of the level
        let out = run(&mut g, &sys, &mic);
        assert!(rms(&out[8000..]) < 0.005, "echo is muted once the level is learned, got {}", rms(&out[8000..]));
    }

    #[test]
    fn you_are_heard_when_the_call_is_quiet() {
        let mut g = EchoGate::default();
        let sys = vec![0.0; 16_000];
        let mic = tone(16_000, 0.1, 0.05);
        let out = run(&mut g, &sys, &mic);
        assert!(rms(&out) > 0.06);
    }

    #[test]
    fn speaking_over_the_call_gets_through() {
        let mut g = EchoGate::default();
        let sys = tone(64_000, 0.2, 0.07);
        let mut mic: Vec<f32> = sys.iter().map(|x| x * 0.2).collect();
        // from 2 s on you talk, far louder than the echo
        for (i, v) in tone(32_000, 0.5, 0.031).into_iter().enumerate() {
            mic[32_000 + i] += v;
        }
        let out = run(&mut g, &sys, &mic);
        assert!(rms(&out[40_000..60_000]) > 0.25, "your voice passes while the call plays");
        assert!(rms(&out[10_000..30_000]) < 0.01, "the echo before it is muted");
    }
}
