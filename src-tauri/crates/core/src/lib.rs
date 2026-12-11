//! Semola Code core (ADR-0002, docs/ARCHITECTURE.md): the primitives every module may use.
//! It depends on no other crate of the workspace and on no Tauri crate.

pub mod content;
pub mod data_dir;
pub mod encoding;
pub mod fsutil;
pub mod ipc_error;
pub mod logging;
pub mod redact;
