//! Watching for changes made outside the app (m1-file-watching, THINK decision 2): the front end
//! sends the set to watch (`set_watched`), each path checked against the scope; every batch of
//! changes goes to the window as the [`FILES_CHANGED`] event.

use semola_core::ipc_error::IpcError;
use semola_core::scope::Scope;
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

/// What `set_watched` accepted: the workspace folders among the roots and the files in scope
/// (canonical), how many paths were neither, and `[given, canonical]` where the two differ.
#[derive(Debug, Default, PartialEq, Eq)]
struct InScope {
    roots: Vec<PathBuf>,
    files: Vec<PathBuf>,
    ignored: usize,
    aliases: Vec<(String, String)>,
}

fn in_scope(scope: &Scope, roots: &[String], files: &[String]) -> InScope {
    let workspace = scope.roots();
    let mut out = InScope::default();
    let accept = |given: &str, canonical: &Path, aliases: &mut Vec<(String, String)>| {
        let shown = canonical.display().to_string();
        if shown != given {
            aliases.push((given.to_string(), shown));
        }
    };
    for root in roots {
        match scope.check(Path::new(root)) {
            Ok(p) if workspace.contains(&p) => {
                accept(root, &p, &mut out.aliases);
                out.roots.push(p);
            }
            _ => out.ignored += 1,
        }
    }
    for file in files {
        match scope.check(Path::new(file)) {
            Ok(p) if p.is_file() => {
                accept(file, &p, &mut out.aliases);
                out.files.push(p);
            }
            _ => out.ignored += 1,
        }
    }
    out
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
    let InScope {
        roots,
        files,
        ignored,
        aliases,
    } = in_scope(&session.scope, &roots, &files);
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
        aliases,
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

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::fs;

    #[test]
    fn accepted_paths_whose_canonical_form_differs_get_an_alias() {
        let tmp = TempDir::new("gw-watch-alias");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.txt"), "a").unwrap();
        let scope = Scope::new(&base.join("data"));
        scope.add_root(&root).unwrap();
        let s = |p: &Path| p.display().to_string();
        // Paths already canonical: no alias.
        let plain = in_scope(&scope, &[s(&root)], &[s(&root.join("a.txt"))]);
        assert_eq!(
            (plain.roots.len(), plain.files.len(), plain.ignored),
            (1, 1, 0)
        );
        assert!(plain.aliases.is_empty());
        // Outside the workspace and missing: ignored, no alias.
        let other = in_scope(&scope, &[s(&base)], &[s(&root.join("missing.txt"))]);
        assert_eq!(
            (other.roots.len(), other.files.len(), other.ignored),
            (0, 0, 2)
        );
        assert!(other.aliases.is_empty());
        // Through a symbolic link: the given path and its canonical form.
        #[cfg(unix)]
        {
            let link = base.join("link");
            std::os::unix::fs::symlink(&root, &link).unwrap();
            let via = in_scope(&scope, &[s(&link)], &[s(&link.join("a.txt"))]);
            assert_eq!((via.roots.len(), via.files.len(), via.ignored), (1, 1, 0));
            assert_eq!(
                via.aliases,
                vec![
                    (s(&link), s(&root)),
                    (s(&link.join("a.txt")), s(&root.join("a.txt"))),
                ]
            );
        }
    }
}
