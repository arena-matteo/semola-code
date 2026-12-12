//! Watching for changes made outside the app (m1-file-watching, THINK decision 1).
//!
//! [`Watches::set`] makes the watched set equal to the one given: each workspace folder with its
//! subfolders, and each open file outside them through its folder (not the subfolders), keeping
//! only that file's events. Events are debounced and handed to a callback as one [`Batch`].
//!
//! - **Exclusions** are folder names (`.git`, `node_modules`, `target` by default, from the
//!   setting `files.watcherExclude`): an event whose path has one as a segment under a workspace
//!   folder is dropped. On Linux, where inotify watches one folder at a time, each folder is
//!   watched on its own and the excluded ones are never watched, so `target/` does not use up
//!   the inotify limit; new folders are watched as they appear.
//! - **Fallback**: a folder the native watcher cannot watch (or every folder, when the native
//!   watcher cannot start) is polled instead, and [`SetReport::polled`] says why.

use notify::{PollWatcher, RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::notify::event::{EventKind, ModifyKind, RenameMode};
use notify_debouncer_full::{new_debouncer_opt, Config, DebounceEventResult, Debouncer, NoCache};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

/// The folder names excluded by default (the setting `files.watcherExclude`).
pub const DEFAULT_EXCLUDE: [&str; 3] = [".git", "node_modules", "target"];

/// What happened to a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Created,
    Modified,
    Removed,
}

/// One changed path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    pub kind: ChangeKind,
}

/// The changes of one debounce window, one per path; `rescan` when the system dropped events,
/// so anything may have changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub changes: Vec<Change>,
    pub rescan: bool,
}

/// What the gateway's `set_watched` answers: how many workspace folders and outside files are
/// watched, how many paths were ignored (not in scope), and how many folders are polled.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WatchSummary {
    pub roots: usize,
    pub files: usize,
    pub ignored: usize,
    pub polled: usize,
    /// `[given, canonical]` for each accepted path whose canonical form differs: batches carry
    /// the canonical form, the front end holds the given one (m1-file-watching, THINK 7).
    pub aliases: Vec<(String, String)>,
}

/// What [`Watches::set`] did: the folders polled instead of watched, and why.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SetReport {
    pub polled: Vec<(PathBuf, String)>,
}

/// How the watches work; [`Options::default`] is the app's.
#[derive(Debug, Clone)]
pub struct Options {
    pub debounce: Duration,
    pub poll_interval: Duration,
    /// Poll everything (tests of the fallback).
    pub force_poll: bool,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            debounce: Duration::from_millis(300),
            poll_interval: Duration::from_secs(2),
            force_poll: false,
        }
    }
}

type Handler = Box<dyn Fn(Batch) + Send + Sync>;
type Native = Debouncer<RecommendedWatcher, NoCache>;
type Poll = Debouncer<PollWatcher, NoCache>;

/// One watched folder (or root on systems that watch a tree at once).
#[derive(Debug, Clone, Copy)]
struct Reg {
    recursive: bool,
    polled: bool,
    refs: usize,
}

#[derive(Default)]
struct State {
    roots: BTreeSet<PathBuf>,
    files: BTreeSet<PathBuf>,
    exclude: Vec<String>,
    /// The folders each root registered (on Linux every folder of its tree, else the root).
    root_dirs: BTreeMap<PathBuf, BTreeSet<PathBuf>>,
    regs: BTreeMap<PathBuf, Reg>,
}

struct Shared {
    /// For the poll watcher's handler, started later.
    me: Weak<Shared>,
    state: Mutex<State>,
    native: Mutex<Option<Native>>,
    native_error: Option<String>,
    poll: Mutex<Option<Poll>>,
    options: Options,
    handler: Handler,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Watching per folder on Linux (inotify), whole trees elsewhere (FSEvents, ReadDirectoryChanges).
const PER_FOLDER: bool = cfg!(target_os = "linux");

/// The watched set and its watchers. Dropping it stops them.
pub struct Watches {
    shared: Arc<Shared>,
}

impl Watches {
    /// Starts with nothing watched; `on_batch` gets every batch, on the watcher's thread.
    pub fn new(options: Options, on_batch: impl Fn(Batch) + Send + Sync + 'static) -> Self {
        let shared = Arc::new_cyclic(|weak: &Weak<Shared>| {
            let (native, native_error) = if options.force_poll {
                (None, Some("polling forced".to_string()))
            } else {
                let w = weak.clone();
                let config = Config::default().with_timeout(options.debounce);
                match new_debouncer_opt::<_, RecommendedWatcher, NoCache>(
                    config,
                    move |r: DebounceEventResult| on_events(&w, r),
                    NoCache,
                ) {
                    Ok(d) => (Some(d), None),
                    Err(e) => (None, Some(e.to_string())),
                }
            };
            Shared {
                me: weak.clone(),
                state: Mutex::new(State::default()),
                native: Mutex::new(native),
                native_error,
                poll: Mutex::new(None),
                options,
                handler: Box::new(on_batch),
            }
        });
        Watches { shared }
    }

    /// Makes the watched set `roots` (with their subfolders) and `files` (alone), excluding the
    /// folder names in `exclude`. Paths should be canonical, as the scope gives them.
    pub fn set(&self, roots: &[PathBuf], files: &[PathBuf], exclude: &[String]) -> SetReport {
        let shared = &self.shared;
        let mut report = SetReport::default();
        let mut state = lock(&shared.state);
        let roots: BTreeSet<PathBuf> = roots.iter().cloned().collect();
        // Files inside a root are covered by it.
        let files: BTreeSet<PathBuf> = files
            .iter()
            .filter(|f| !roots.iter().any(|r| f.starts_with(r)))
            .cloned()
            .collect();
        let exclude_changed = state.exclude != exclude;
        let old_roots: Vec<PathBuf> = state.roots.iter().cloned().collect();
        for root in &old_roots {
            if exclude_changed || !roots.contains(root) {
                for dir in state.root_dirs.remove(root).unwrap_or_default() {
                    unref(shared, &mut state, &dir);
                }
                state.roots.remove(root);
            }
        }
        let old_files: Vec<PathBuf> = state.files.iter().cloned().collect();
        for file in old_files.iter().filter(|f| !files.contains(*f)) {
            if let Some(dir) = file.parent() {
                unref(shared, &mut state, dir);
            }
            state.files.remove(file);
        }
        state.exclude = exclude.to_vec();
        for root in &roots {
            if state.roots.contains(root) {
                continue;
            }
            let dirs = if PER_FOLDER {
                folders_of(root, &state.exclude)
            } else {
                vec![root.clone()]
            };
            let mut mine = BTreeSet::new();
            for dir in dirs {
                if add_ref(shared, &mut state, &dir, !PER_FOLDER, &mut report) {
                    mine.insert(dir);
                }
            }
            state.root_dirs.insert(root.clone(), mine);
            state.roots.insert(root.clone());
        }
        for file in &files {
            if state.files.contains(file) {
                continue;
            }
            if let Some(dir) = file.parent() {
                if add_ref(shared, &mut state, dir, false, &mut report) {
                    state.files.insert(file.clone());
                }
            }
        }
        report
    }

    /// The folders watched now, with whether each is polled (tests and logs).
    pub fn watched(&self) -> Vec<(PathBuf, bool)> {
        lock(&self.shared.state)
            .regs
            .iter()
            .map(|(p, r)| (p.clone(), r.polled))
            .collect()
    }
}

impl Drop for Watches {
    fn drop(&mut self) {
        // Dropped here, never by the event thread that may still hold a clone of `shared`.
        drop(lock(&self.shared.native).take());
        drop(lock(&self.shared.poll).take());
    }
}

/// Every folder of `root`'s tree, `root` first, skipping excluded names and links.
fn folders_of(root: &Path, exclude: &[String]) -> Vec<PathBuf> {
    let mut out = vec![root.to_path_buf()];
    let mut i = 0;
    while i < out.len() {
        if let Ok(read) = std::fs::read_dir(&out[i]) {
            for item in read.flatten() {
                let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
                let name = item.file_name().to_string_lossy().into_owned();
                if is_dir && !exclude.contains(&name) {
                    out.push(item.path());
                }
            }
        }
        i += 1;
    }
    out
}

fn mode(recursive: bool) -> RecursiveMode {
    if recursive {
        RecursiveMode::Recursive
    } else {
        RecursiveMode::NonRecursive
    }
}

/// Watches `dir` (once, counted); false when it can be watched neither natively nor by polling.
fn add_ref(
    shared: &Shared,
    state: &mut State,
    dir: &Path,
    recursive: bool,
    report: &mut SetReport,
) -> bool {
    if let Some(reg) = state.regs.get_mut(dir) {
        reg.refs += 1;
        if recursive && !reg.recursive {
            let polled = reg.polled;
            reg.recursive = true;
            rewatch(shared, dir, true, polled);
        }
        return true;
    }
    let native_error = {
        let mut native = lock(&shared.native);
        match native.as_mut() {
            Some(n) => n.watch(dir, mode(recursive)).err().map(|e| e.to_string()),
            None => Some(shared.native_error.clone().unwrap_or_default()),
        }
    };
    let polled = match native_error {
        None => false,
        Some(why) => {
            if !poll_watch(shared, dir, recursive) {
                return false;
            }
            report.polled.push((dir.to_path_buf(), why));
            true
        }
    };
    state.regs.insert(
        dir.to_path_buf(),
        Reg {
            recursive,
            polled,
            refs: 1,
        },
    );
    true
}

fn rewatch(shared: &Shared, dir: &Path, recursive: bool, polled: bool) {
    if polled {
        if let Some(p) = lock(&shared.poll).as_mut() {
            let _ = p.unwatch(dir);
            let _ = p.watch(dir, mode(recursive));
        }
    } else if let Some(n) = lock(&shared.native).as_mut() {
        let _ = n.unwatch(dir);
        let _ = n.watch(dir, mode(recursive));
    }
}

/// Polls `dir`, starting the poll watcher the first time; false when that fails too.
fn poll_watch(shared: &Shared, dir: &Path, recursive: bool) -> bool {
    let mut poll = lock(&shared.poll);
    if poll.is_none() {
        let weak = shared.me.clone();
        let notify_config =
            notify::Config::default().with_poll_interval(shared.options.poll_interval);
        let config = Config::default()
            .with_timeout(shared.options.debounce)
            .with_notify_config(notify_config);
        match new_debouncer_opt::<_, PollWatcher, NoCache>(
            config,
            move |r: DebounceEventResult| on_events(&weak, r),
            NoCache,
        ) {
            Ok(d) => *poll = Some(d),
            Err(_) => return false,
        }
    }
    poll.as_mut()
        .is_some_and(|p| p.watch(dir, mode(recursive)).is_ok())
}

/// Stops watching `dir` when nothing else needs it.
fn unref(shared: &Shared, state: &mut State, dir: &Path) {
    let Some(reg) = state.regs.get_mut(dir) else {
        return;
    };
    reg.refs -= 1;
    if reg.refs > 0 {
        return;
    }
    let polled = reg.polled;
    state.regs.remove(dir);
    if polled {
        if let Some(p) = lock(&shared.poll).as_mut() {
            let _ = p.unwatch(dir);
        }
    } else if let Some(n) = lock(&shared.native).as_mut() {
        let _ = n.unwatch(dir);
    }
}

/// Whether `path` is one to report, and under which root (`None` for a watched file).
fn wanted(state: &State, path: &Path) -> Option<Option<PathBuf>> {
    if state.files.contains(path) {
        return Some(None);
    }
    let root = state.roots.iter().find(|r| path.starts_with(r))?;
    let rest = path.strip_prefix(root).ok()?;
    let excluded = rest
        .components()
        .any(|c| state.exclude.iter().any(|x| c.as_os_str() == x.as_str()));
    if excluded {
        None
    } else {
        Some(Some(root.clone()))
    }
}

fn on_events(weak: &Weak<Shared>, result: DebounceEventResult) {
    let Some(shared) = weak.upgrade() else {
        return;
    };
    let Ok(events) = result else {
        return;
    };
    let mut batch = Batch::default();
    let mut changes: BTreeMap<PathBuf, ChangeKind> = BTreeMap::new();
    let mut new_dirs: Vec<(PathBuf, PathBuf)> = Vec::new();
    {
        let state = lock(&shared.state);
        for event in events.iter() {
            if event.need_rescan() {
                batch.rescan = true;
            }
            let mut record = |path: &Path, kind: ChangeKind| {
                let Some(root) = wanted(&state, path) else {
                    return;
                };
                let merged = match (changes.get(path), kind) {
                    (Some(ChangeKind::Created), ChangeKind::Modified) => ChangeKind::Created,
                    _ => kind,
                };
                changes.insert(path.to_path_buf(), merged);
                if PER_FOLDER && kind == ChangeKind::Created && path.is_dir() {
                    if let Some(root) = root {
                        new_dirs.push((root, path.to_path_buf()));
                    }
                }
            };
            match event.kind {
                EventKind::Access(_) => {}
                EventKind::Create(_) => event
                    .paths
                    .iter()
                    .for_each(|p| record(p, ChangeKind::Created)),
                EventKind::Remove(_) => event
                    .paths
                    .iter()
                    .for_each(|p| record(p, ChangeKind::Removed)),
                EventKind::Modify(ModifyKind::Name(rename)) => match rename {
                    RenameMode::Both if event.paths.len() == 2 => {
                        record(&event.paths[0], ChangeKind::Removed);
                        record(&event.paths[1], ChangeKind::Created);
                    }
                    RenameMode::From => event
                        .paths
                        .iter()
                        .for_each(|p| record(p, ChangeKind::Removed)),
                    RenameMode::To => event
                        .paths
                        .iter()
                        .for_each(|p| record(p, ChangeKind::Created)),
                    // Which side is unknown: what is there now decides.
                    _ => event.paths.iter().for_each(|p| {
                        let kind = if p.exists() {
                            ChangeKind::Created
                        } else {
                            ChangeKind::Removed
                        };
                        record(p, kind)
                    }),
                },
                _ => event
                    .paths
                    .iter()
                    .for_each(|p| record(p, ChangeKind::Modified)),
            }
        }
    }
    if !new_dirs.is_empty() {
        // A new folder under a root, on Linux: watch it and its subfolders.
        let mut state = lock(&shared.state);
        let mut report = SetReport::default();
        for (root, dir) in new_dirs {
            let exclude = state.exclude.clone();
            for sub in folders_of(&dir, &exclude) {
                let known = state.root_dirs.get(&root).is_some_and(|d| d.contains(&sub));
                if !known && add_ref(&shared, &mut state, &sub, false, &mut report) {
                    state.root_dirs.entry(root.clone()).or_default().insert(sub);
                }
            }
        }
    }
    batch.changes = changes
        .into_iter()
        .map(|(path, kind)| Change {
            path: path.display().to_string(),
            kind,
        })
        .collect();
    if !batch.changes.is_empty() || batch.rescan {
        (shared.handler)(batch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::fs;
    use std::sync::mpsc;
    use std::time::Instant;

    const WAIT: Duration = Duration::from_secs(10);

    fn exclude() -> Vec<String> {
        DEFAULT_EXCLUDE.iter().map(|s| s.to_string()).collect()
    }

    /// A temporary folder by its canonical path (macOS: /private/var), as the scope gives it.
    fn temp(tag: &str) -> (TempDir, PathBuf) {
        let tmp = TempDir::new(tag);
        let path = fs::canonicalize(tmp.path()).unwrap();
        (tmp, path)
    }

    fn watches(options: Options) -> (Watches, mpsc::Receiver<Batch>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let w = Watches::new(options, move |b| {
            let _ = lock(&tx).send(b);
        });
        (w, rx)
    }

    /// Changes seen until `done` holds for them all, or the wait ends.
    fn until(rx: &mpsc::Receiver<Batch>, done: impl Fn(&[Change]) -> bool) -> Vec<Change> {
        let end = Instant::now() + WAIT;
        let mut seen = Vec::new();
        while !done(&seen) {
            let left = end.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(b) => seen.extend(b.changes),
                Err(_) => break,
            }
        }
        seen
    }

    fn has(seen: &[Change], path: &Path, kind: ChangeKind) -> bool {
        let path = path.display().to_string();
        seen.iter().any(|c| c.path == path && c.kind == kind)
    }

    /// A write to an existing file. macOS's FSEvents keeps a path's flags for a while, so a file
    /// created moments earlier and written again can arrive as created (CR-001); the app treats
    /// both the same. Elsewhere a write must be reported as modified.
    fn written(seen: &[Change], path: &Path) -> bool {
        has(seen, path, ChangeKind::Modified)
            || (cfg!(target_os = "macos") && has(seen, path, ChangeKind::Created))
    }

    /// Lets the watchers settle after `set`, then drops what came meanwhile.
    fn settle(rx: &mpsc::Receiver<Batch>) {
        std::thread::sleep(Duration::from_millis(500));
        while rx.try_recv().is_ok() {}
    }

    #[test]
    fn watch_reports_created_modified_and_removed_inside_a_root() {
        let (_tmp, root) = temp("watch-root");
        fs::create_dir(root.join("sub")).unwrap();
        let (w, rx) = watches(Options::default());
        let report = w.set(std::slice::from_ref(&root), &[], &exclude());
        assert!(report.polled.is_empty(), "{report:?}");
        settle(&rx);
        let a = root.join("sub").join("a.txt");
        fs::write(&a, "1").unwrap();
        let seen = until(&rx, |s| has(s, &a, ChangeKind::Created));
        assert!(has(&seen, &a, ChangeKind::Created), "{seen:?}");
        settle(&rx);
        fs::write(&a, "22").unwrap();
        let seen = until(&rx, |s| written(s, &a));
        assert!(written(&seen, &a), "{seen:?}");
        fs::remove_file(&a).unwrap();
        let seen = until(&rx, |s| has(s, &a, ChangeKind::Removed));
        assert!(has(&seen, &a, ChangeKind::Removed), "{seen:?}");
    }

    #[test]
    fn watch_drops_excluded_folders_and_follows_new_folders() {
        let (_tmp, root) = temp("watch-exclude");
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        let (w, rx) = watches(Options::default());
        w.set(std::slice::from_ref(&root), &[], &exclude());
        if PER_FOLDER {
            // Excluded folders are not even watched on Linux.
            let dirs: Vec<PathBuf> = w.watched().into_iter().map(|(p, _)| p).collect();
            assert_eq!(dirs, vec![root.clone()]);
        }
        settle(&rx);
        fs::write(root.join("node_modules").join("pkg").join("x.js"), "x").unwrap();
        fs::write(root.join(".git").join("index"), "x").unwrap();
        // A new folder, then a file inside it: seen too (watched as it appears on Linux).
        let fresh = root.join("fresh");
        fs::create_dir(&fresh).unwrap();
        let seen = until(&rx, |s| has(s, &fresh, ChangeKind::Created));
        assert!(has(&seen, &fresh, ChangeKind::Created), "{seen:?}");
        std::thread::sleep(Duration::from_millis(200));
        let inner = fresh.join("inner.txt");
        fs::write(&inner, "i").unwrap();
        let mut all = seen;
        all.extend(until(&rx, |s| {
            has(s, &inner, ChangeKind::Created) || has(s, &inner, ChangeKind::Modified)
        }));
        assert!(
            has(&all, &inner, ChangeKind::Created) || has(&all, &inner, ChangeKind::Modified),
            "{all:?}"
        );
        assert!(
            !all.iter()
                .any(|c| c.path.contains("node_modules") || c.path.contains(".git")),
            "{all:?}"
        );
    }

    #[test]
    fn watch_an_outside_file_alone_and_change_the_set() {
        let (_tmp, dir) = temp("watch-file");
        let (f, g) = (dir.join("f.txt"), dir.join("g.txt"));
        fs::write(&f, "f").unwrap();
        fs::write(&g, "g").unwrap();
        let (w, rx) = watches(Options::default());
        w.set(&[], std::slice::from_ref(&f), &exclude());
        settle(&rx);
        fs::write(&g, "g2").unwrap();
        fs::write(&f, "f2").unwrap();
        let seen = until(&rx, |s| written(s, &f));
        assert!(written(&seen, &f), "{seen:?}");
        assert!(
            !seen.iter().any(|c| c.path == g.display().to_string()),
            "{seen:?}"
        );
        // The set changes in place: nothing watched now.
        w.set(&[], &[], &exclude());
        assert!(w.watched().is_empty());
        settle(&rx);
        fs::write(&f, "f3").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_err());
        // A file inside a root is covered by the root: one watch.
        w.set(
            std::slice::from_ref(&dir),
            std::slice::from_ref(&f),
            &exclude(),
        );
        assert_eq!(w.watched().len(), 1);
    }

    #[test]
    fn watch_falls_back_to_polling() {
        let (_tmp, root) = temp("watch-poll");
        let options = Options {
            debounce: Duration::from_millis(100),
            poll_interval: Duration::from_millis(200),
            force_poll: true,
        };
        let (w, rx) = watches(options);
        let report = w.set(std::slice::from_ref(&root), &[], &exclude());
        assert!(!report.polled.is_empty());
        assert!(w.watched().iter().all(|(_, polled)| *polled));
        assert_eq!(report.polled[0].1, "polling forced");
        settle(&rx);
        let a = root.join("a.txt");
        fs::write(&a, "1").unwrap();
        let seen = until(&rx, |s| has(s, &a, ChangeKind::Created));
        assert!(has(&seen, &a, ChangeKind::Created), "{seen:?}");
    }

    #[test]
    fn a_change_of_exclusions_watches_again() {
        let (_tmp, root) = temp("watch-reexclude");
        fs::create_dir(root.join("target")).unwrap();
        let (w, rx) = watches(Options::default());
        w.set(std::slice::from_ref(&root), &[], &exclude());
        settle(&rx);
        w.set(std::slice::from_ref(&root), &[], &[]);
        if PER_FOLDER {
            assert_eq!(w.watched().len(), 2);
        }
        settle(&rx);
        let t = root.join("target").join("t.o");
        fs::write(&t, "t").unwrap();
        let seen = until(&rx, |s| has(s, &t, ChangeKind::Created));
        assert!(has(&seen, &t, ChangeKind::Created), "{seen:?}");
    }
}
