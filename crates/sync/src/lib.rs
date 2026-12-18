//! Encrypted, authenticated device-to-device sync.
//!
//! - [`frame`]: the Noise channel (mutual authentication by pinned device keys, forward secrecy)
//! - [`pairing`]: one-time codes that introduce two devices to each other
//! - [`plan`]: what to do about each file when two vaults are compared
//! - [`proto`]: the messages
//! - [`engine`]: listening, dialling, sessions and keeping both sides converged

pub mod engine;
pub mod frame;
pub mod pairing;
pub mod plan;
pub mod proto;

pub use engine::{Config, DeviceStatus, Engine, Event, Host, OfferStatus, PairedDevice, Status};
pub use frame::{generate_keys, Keys};
