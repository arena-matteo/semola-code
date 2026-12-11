//! Watching for changes made outside the app (m1-file-watching, THINK decision 2): the front end
//! sends the set to watch (`set_watched`), each path checked against the scope; every batch of
//! changes goes to the window as the [`FILES_CHANGED`] event.

use semola_core::ipc_error::IpcError;
use semola_core::{logging, Session};
use semola_watch::{Batch, ChangeKind, Options, WatchSummary, Watches};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Runtime, State};

/// The event carrying a [`Batch`].
pub const FILES_CHANGED: &str = "files-changed";

/// The watches, started at the first `set_watched`.
#[derive(Default)]
pub struct WatchState(Mutex<Option<Watches>>);

fn log_batch(batch: &Batch) {
    let count = |kind| batch.changes.iter().filter(|c| c.kind == kind).count();
    logging::log_event(
        "watch.change",
        serde_json::json!({
            "created": count(ChangeKind::Created),
            "modified": count(ChangeKind::Modified),
            "removed": count(ChangeKind::Removed),
            "rescan": batch.rescan,
        }),
    );
}

/// The workspace folders among `roots` and the files in scope among `files` (canonical), and
/// how many were neither.
fn in_scope(
    session: &Session,
    roots: &[String],
    files: &[String],
) -> (Vec<PathBuf>, Vec<PathBuf>, usize) {
    let workspace = session.scope.roots();
    let mut ignored = 0;
    let mut ok_roots = Vec::new();
    for root in roots {
        match session.scope.check(Path::new(root)) {
            Ok(p) if workspace.contains(&p) => ok_roots.push(p),
            _ => ignored += 1,
        }
    }
    let mut ok_files = Vec::new();
    for file in files {
        match session.scope.check(Path::new(file)) {
            Ok(p) if p.is_file() => ok_files.push(p),
            _ => ignored += 1,
        }
    }
    (ok_roots, ok_files, ignored)
}

/// Watches these workspace folders (with their subfolders) and open files (alone), without the
/// folders named in `exclude` (`watch.set`; a polled folder also logs `watch.fallback`).
#[tauri::command]
pub fn set_watched<R: Runtime>(
    app: AppHandle<R>,
    session: State<'_, Session>,
    watch: State<'_, WatchState>,
    roots: Vec<String>,
    files: Vec<String>,
    exclude: Vec<String>,
) -> Result<WatchSummary, IpcError> {
    let (roots, files, ignored) = in_scope(&session, &roots, &files);
    let mut guard = watch.0.lock().unwrap_or_else(|e| e.into_inner());
    let watches = guard.get_or_insert_with(|| {
        Watches::new(Options::default(), move |batch| {
            log_batch(&batch);
            if let Err(e) = app.emit(FILES_CHANGED, &batch) {
                logging::log_event(
                    "watch.change",
                    serde_json::json!({ "error": e.to_string() }),
                );
            }
        })
    });
    let report = watches.set(&roots, &files, &exclude);
    for (path, why) in &report.polled {
        log::warn!(
            target: logging::EVENT_TARGET,
            "{}",
            logging::event(
                "watch.fallback",
                &serde_json::json!({ "path": path.display().to_string(), "error": why })
            )
        );
    }
    let summary = WatchSummary {
        roots: roots.len(),
        files: files.len(),
        ignored,
        polled: report.polled.len(),
    };
    logging::log_event(
        "watch.set",
        serde_json::json!({
            "roots": summary.roots,
            "files": summary.files,
            "ignored": summary.ignored,
            "polled": summary.polled,
            "exclude": exclude,
        }),
    );
    Ok(summary)
}
