//! Semola Code core (ADR-0002, docs/ARCHITECTURE.md): the primitives every module may use and
//! the [`Session`], the state of one run shared with every module. It depends on no other
//! crate of the workspace and on no Tauri crate.

pub mod content;
pub mod data_dir;
pub mod encoding;
pub mod fsutil;
pub mod ipc_error;
pub mod jsonc;
pub mod logging;
pub mod redact;
pub mod scope;
pub mod startup;

use std::path::PathBuf;

/// The state of one run, shared with every module (docs/ARCHITECTURE.md §Session). The app
/// builds it at start and manages it as a Tauri state; modules keep their own resources apart.
#[derive(Debug)]
pub struct Session {
    /// The data directory and how it was chosen.
    pub data_dir: data_dir::Resolved,
    /// What the activity log records (level, content capture).
    pub log: content::LogConfig,
    /// The file this launch's activity log writes (None when the log could not start).
    pub log_file: Option<PathBuf>,
    /// Paths the commands may touch.
    pub scope: scope::Scope,
    /// What the command line asked to open.
    pub startup: startup::StartupPaths,
}

impl Session {
    /// A Session whose scope starts with the data directory only.
    pub fn new(
        data_dir: data_dir::Resolved,
        log: content::LogConfig,
        log_file: Option<PathBuf>,
        startup: startup::StartupPaths,
    ) -> Self {
        let scope = scope::Scope::new(&data_dir.path);
        Session {
            data_dir,
            log,
            log_file,
            scope,
            startup,
        }
    }
}
