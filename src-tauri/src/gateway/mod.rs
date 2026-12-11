//! Gateway (ADR-0002, docs/ARCHITECTURE.md): every Tauri command the front end calls. A command
//! checks and converts its arguments, calls one BE4FE module (or the Session), maps the result
//! to `Result<T, IpcError>` and writes the activity-log event. No logic of its own.

pub mod app;
#[cfg(test)]
pub mod bindings;
pub mod dialogs;
pub mod files;
pub mod logs;
pub mod settings;
pub mod workspace;
