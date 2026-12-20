//! Local meeting notes: record the microphone, transcribe and summarize on this computer. The speech and
//! language engines run as separate helper programs (`noteforge-asr`, `noteforge-llm`), so a crash in an engine
//! cannot take the app down and the summary model's memory is freed when it is done.

pub mod asr;
pub mod audio;
pub mod chunker;
pub mod echo;
pub mod helper;
pub mod llm;
pub mod models;
pub mod session;
pub mod summary;
pub mod tap;
pub mod wav;
pub mod vocab;
