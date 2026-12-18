//! Microphone capture (cpal) and conversion to what the speech model wants: 16 kHz, mono, f32.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Sample, SampleFormat};

pub const RATE: u32 = 16_000;

/// Turns interleaved multi-channel audio at any rate into 16 kHz mono by averaging (a box filter, which also
/// keeps higher frequencies from folding back into the speech band).
pub struct Resampler {
    channels: usize,
    step: f32,
    phase: f32,
    sum: f32,
    count: f32,
}

impl Resampler {
    pub fn new(rate: u32, channels: u16) -> Self {
        Resampler { channels: channels.max(1) as usize, step: rate as f32 / RATE as f32, phase: 0.0, sum: 0.0, count: 0.0 }
    }

    pub fn push(&mut self, interleaved: &[f32], out: &mut Vec<f32>) {
        for frame in interleaved.chunks_exact(self.channels) {
            let mono = frame.iter().sum::<f32>() / self.channels as f32;
            self.sum += mono;
            self.count += 1.0;
            self.phase += 1.0;
            if self.phase >= self.step {
                out.push(self.sum / self.count);
                self.sum = 0.0;
                self.count = 0.0;
                self.phase -= self.step;
            }
        }
    }
}

pub fn rms(x: &[f32]) -> f32 {
    if x.is_empty() {
        0.0
    } else {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }
}

/// A running microphone capture. Dropping or `stop`ping it releases the microphone.
pub struct Capture {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl Capture {
    /// Starts capturing from the default microphone; `on_samples` gets 16 kHz mono chunks on the capture thread.
    pub fn start(mut on_samples: impl FnMut(&[f32]) + Send + 'static) -> Result<Capture, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        let stop2 = stop.clone();
        let handle = thread::spawn(move || {
            let built = (|| -> Result<cpal::Stream, String> {
                let host = cpal::default_host();
                let device = host.default_input_device().ok_or("no microphone found")?;
                let config = device.default_input_config().map_err(|e| format!("cannot use the microphone: {e}"))?;
                let (rate, channels, format) = (config.sample_rate(), config.channels(), config.sample_format());
                let mut rs = Resampler::new(rate, channels);
                let mut out: Vec<f32> = Vec::new();
                let err = |e: cpal::Error| eprintln!("microphone error: {e}");
                macro_rules! build {
                    ($t:ty) => {{
                        let mut f32buf: Vec<f32> = Vec::new();
                        device.build_input_stream(
                            config.into(),
                            move |data: &[$t], _: &_| {
                                f32buf.clear();
                                f32buf.extend(data.iter().map(|s| f32::from_sample(*s)));
                                out.clear();
                                rs.push(&f32buf, &mut out);
                                if !out.is_empty() {
                                    on_samples(&out);
                                }
                            },
                            err,
                            None,
                        )
                    }};
                }
                let stream = match format {
                    SampleFormat::F32 => build!(f32),
                    SampleFormat::I16 => build!(i16),
                    SampleFormat::I32 => build!(i32),
                    SampleFormat::U16 => build!(u16),
                    other => return Err(format!("unsupported microphone format {other}")),
                }
                .map_err(|e| format!("cannot open the microphone: {e}"))?;
                stream.play().map_err(|e| format!("cannot start the microphone: {e}"))?;
                Ok(stream)
            })();
            match built {
                Ok(stream) => {
                    let _ = ready_tx.send(Ok(()));
                    while !stop2.load(Ordering::SeqCst) {
                        thread::sleep(Duration::from_millis(50));
                    }
                    drop(stream);
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                }
            }
        });
        match ready_rx.recv_timeout(Duration::from_secs(15)) {
            Ok(Ok(())) => Ok(Capture { stop, handle: Some(handle) }),
            Ok(Err(e)) => {
                let _ = handle.join();
                Err(e)
            }
            Err(_) => Err("the microphone did not start (is permission pending?)".into()),
        }
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stereo_48k_becomes_mono_16k() {
        let mut rs = Resampler::new(48_000, 2);
        let mut out = Vec::new();
        // one second of a constant 0.5 (left) / -0.1 (right): mono 0.2
        let input: Vec<f32> = (0..48_000).flat_map(|_| [0.5, -0.1]).collect();
        rs.push(&input, &mut out);
        assert!((out.len() as i32 - 16_000).abs() <= 1, "{}", out.len());
        assert!(out.iter().all(|v| (v - 0.2).abs() < 1e-4));
    }

    #[test]
    fn odd_rates_and_split_pushes_keep_the_count() {
        let mut rs = Resampler::new(44_100, 1);
        let mut out = Vec::new();
        for _ in 0..10 {
            rs.push(&vec![0.1; 4410], &mut out);
        }
        assert!((out.len() as i32 - 16_000).abs() <= 2, "{}", out.len());
    }

    #[test]
    fn rms_of_silence_and_a_tone() {
        assert_eq!(rms(&[]), 0.0);
        assert_eq!(rms(&[0.0; 100]), 0.0);
        let t: Vec<f32> = (0..16_000).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        assert!((rms(&t) - 0.3535).abs() < 0.01);
    }
}
