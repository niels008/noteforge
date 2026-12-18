//! A small streaming WAV writer (16 kHz mono 16-bit) for the optional "keep the audio" setting.

use std::fs::File;
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;

pub struct WavWriter {
    f: File,
    bytes: u32,
}

impl WavWriter {
    pub fn create(path: &Path, rate: u32) -> Result<Self, String> {
        let mut f = File::create(path).map_err(|e| e.to_string())?;
        let mut h = Vec::with_capacity(44);
        h.extend(b"RIFF");
        h.extend(0u32.to_le_bytes());
        h.extend(b"WAVEfmt ");
        h.extend(16u32.to_le_bytes());
        h.extend(1u16.to_le_bytes()); // PCM
        h.extend(1u16.to_le_bytes()); // mono
        h.extend(rate.to_le_bytes());
        h.extend((rate * 2).to_le_bytes());
        h.extend(2u16.to_le_bytes());
        h.extend(16u16.to_le_bytes());
        h.extend(b"data");
        h.extend(0u32.to_le_bytes());
        f.write_all(&h).map_err(|e| e.to_string())?;
        Ok(WavWriter { f, bytes: 0 })
    }

    pub fn write(&mut self, samples: &[f32]) -> Result<(), String> {
        let mut b = Vec::with_capacity(samples.len() * 2);
        for s in samples {
            b.extend(((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
        }
        self.bytes = self.bytes.saturating_add(b.len() as u32);
        self.f.write_all(&b).map_err(|e| e.to_string())
    }

    pub fn finish(mut self) -> Result<(), String> {
        self.f.seek(SeekFrom::Start(4)).map_err(|e| e.to_string())?;
        self.f.write_all(&(36 + self.bytes).to_le_bytes()).map_err(|e| e.to_string())?;
        self.f.seek(SeekFrom::Start(40)).map_err(|e| e.to_string())?;
        self.f.write_all(&self.bytes.to_le_bytes()).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_header_describes_the_samples_written() {
        let p = std::env::temp_dir().join(format!("nf-wav-{}.wav", std::process::id()));
        let mut w = WavWriter::create(&p, 16_000).unwrap();
        w.write(&[0.0, 0.5, -0.5, 2.0]).unwrap();
        w.finish().unwrap();
        let d = std::fs::read(&p).unwrap();
        assert_eq!(&d[..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(d[40..44].try_into().unwrap()), 8);
        assert_eq!(u32::from_le_bytes(d[4..8].try_into().unwrap()), 44);
        assert_eq!(d.len(), 44 + 8);
        assert_eq!(i16::from_le_bytes(d[48..50].try_into().unwrap()), -16383);
        assert_eq!(i16::from_le_bytes(d[50..52].try_into().unwrap()), 32767); // clamped
        let _ = std::fs::remove_file(p);
    }
}
