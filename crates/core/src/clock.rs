//! Hybrid logical clock stamps.
//!
//! A [`Stamp`] is totally ordered (wall time, then a logical counter, then the device name), so every
//! replica picks the same winner when two edits conflict, even if device clocks disagree.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Stamp {
    pub wall_ms: u64,
    pub counter: u32,
    pub device: String,
}

/// Source of wall-clock milliseconds. Injectable so tests can control time and skew.
pub trait TimeSource: Send {
    fn now_ms(&self) -> u64;
}

pub struct SystemTimeSource;

impl TimeSource for SystemTimeSource {
    fn now_ms(&self) -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }
}

/// A hand-driven clock for tests and demos. Clones share the same underlying time.
#[derive(Clone, Default)]
pub struct ManualTime(Arc<AtomicU64>);

impl ManualTime {
    pub fn new(ms: u64) -> Self {
        Self(Arc::new(AtomicU64::new(ms)))
    }

    pub fn set(&self, ms: u64) {
        self.0.store(ms, Ordering::SeqCst);
    }

    pub fn advance(&self, delta_ms: u64) {
        self.0.fetch_add(delta_ms, Ordering::SeqCst);
    }
}

impl TimeSource for ManualTime {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

pub struct Clock {
    device: String,
    source: Box<dyn TimeSource>,
    last_wall: u64,
    last_counter: u32,
}

impl Clock {
    pub fn new(device: impl Into<String>, source: Box<dyn TimeSource>) -> Self {
        Self {
            device: device.into(),
            source,
            last_wall: 0,
            last_counter: 0,
        }
    }

    /// Stamp a local event. Strictly greater than every stamp this clock has issued or observed,
    /// even if the wall clock stalls or jumps backwards.
    pub fn tick(&mut self) -> Stamp {
        let now = self.source.now_ms();
        if now > self.last_wall {
            self.last_wall = now;
            self.last_counter = 0;
        } else {
            self.last_counter = self.last_counter.saturating_add(1);
        }
        Stamp {
            wall_ms: self.last_wall,
            counter: self.last_counter,
            device: self.device.clone(),
        }
    }

    /// Fold in a stamp seen from another device so later local edits sort after it.
    pub fn observe(&mut self, remote: &Stamp) {
        if (remote.wall_ms, remote.counter) > (self.last_wall, self.last_counter) {
            self.last_wall = remote.wall_ms;
            self.last_counter = remote.counter;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tick_is_strictly_increasing_even_if_time_stalls_or_goes_back() {
        let time = ManualTime::new(1_000);
        let mut clock = Clock::new("a", Box::new(time.clone()));
        let s1 = clock.tick();
        let s2 = clock.tick();
        time.set(500);
        let s3 = clock.tick();
        time.set(2_000);
        let s4 = clock.tick();
        assert!(s1 < s2 && s2 < s3 && s3 < s4);
        assert_eq!(s4.counter, 0);
    }

    #[test]
    fn observed_remote_stamp_orders_before_next_local_tick() {
        let time = ManualTime::new(1_000);
        let mut clock = Clock::new("a", Box::new(time));
        let remote = Stamp {
            wall_ms: 9_000,
            counter: 7,
            device: "b".into(),
        };
        clock.observe(&remote);
        assert!(clock.tick() > remote);
    }

    #[test]
    fn ties_break_on_device_name() {
        let a = Stamp {
            wall_ms: 1,
            counter: 0,
            device: "a".into(),
        };
        let b = Stamp {
            wall_ms: 1,
            counter: 0,
            device: "b".into(),
        };
        assert!(a < b);
    }
}
