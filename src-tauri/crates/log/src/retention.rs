//! Log retention at startup (THINK decision 7): remove `.log` files older than 14 days, then
//! the oldest session logs beyond 20, then the oldest logs until `logs/` (terminal included)
//! holds at most 500 MB. Files of the current launch are never removed, nor anything that is
//! not a regular `.log` file directly in `logs/` or `logs/terminal/`.

use semola_core::content::TERMINAL_DIR_NAME;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Retention limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub max_age: Duration,
    /// Session logs (`logs/*.log`) kept; terminal logs are limited by age and size only.
    pub max_session_files: usize,
    /// Total size of `logs/*.log` and `logs/terminal/*.log`.
    pub max_total_bytes: u64,
}

pub const DEFAULT_LIMITS: Limits = Limits {
    max_age: Duration::from_secs(14 * 24 * 60 * 60),
    max_session_files: 20,
    max_total_bytes: 500 * 1024 * 1024,
};

/// A log file found in the log folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogFile {
    pub path: PathBuf,
    pub modified: SystemTime,
    pub bytes: u64,
    /// True for `logs/terminal/*.log`.
    pub terminal: bool,
}

/// Outcome of a cleanup.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Outcome {
    pub removed: Vec<PathBuf>,
    pub freed_bytes: u64,
    pub errors: Vec<String>,
}

fn list(dir: &Path, terminal: bool, out: &mut Vec<LogFile>) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        // symlink_metadata: a link is never followed, so nothing outside the folder is touched.
        let meta = fs::symlink_metadata(&path)?;
        if meta.is_file() && path.extension().is_some_and(|e| e == "log") {
            out.push(LogFile {
                path,
                modified: meta.modified()?,
                bytes: meta.len(),
                terminal,
            });
        }
    }
    Ok(())
}

/// Regular `.log` files directly in `log_dir` and in `log_dir/terminal`.
pub fn collect(log_dir: &Path) -> io::Result<Vec<LogFile>> {
    let mut files = Vec::new();
    list(log_dir, false, &mut files)?;
    list(&log_dir.join(TERMINAL_DIR_NAME), true, &mut files)?;
    Ok(files)
}

/// Files to remove, oldest first. `protected` returns true for files of the current launch.
pub fn plan(
    files: &[LogFile],
    now: SystemTime,
    limits: Limits,
    protected: &dyn Fn(&Path) -> bool,
) -> Vec<PathBuf> {
    let mut candidates: Vec<&LogFile> = files.iter().filter(|f| !protected(&f.path)).collect();
    candidates.sort_by(|a, b| {
        a.modified
            .cmp(&b.modified)
            .then_with(|| a.path.cmp(&b.path))
    });
    let mut remove = vec![false; candidates.len()];

    // 1. Older than the maximum age (a modification time in the future counts as new).
    for (i, f) in candidates.iter().enumerate() {
        if now
            .duration_since(f.modified)
            .is_ok_and(|age| age > limits.max_age)
        {
            remove[i] = true;
        }
    }
    // 2. Session logs beyond the count, oldest first; the current one counts as kept.
    let current_sessions = files
        .iter()
        .filter(|f| !f.terminal && protected(&f.path))
        .count();
    let mut sessions_left = current_sessions
        + candidates
            .iter()
            .zip(&remove)
            .filter(|(f, r)| !f.terminal && !**r)
            .count();
    for (i, f) in candidates.iter().enumerate() {
        if sessions_left <= limits.max_session_files {
            break;
        }
        if !f.terminal && !remove[i] {
            remove[i] = true;
            sessions_left -= 1;
        }
    }
    // 3. Total size, oldest first.
    let mut total: u64 = files.iter().map(|f| f.bytes).sum::<u64>()
        - candidates
            .iter()
            .zip(&remove)
            .filter(|(_, r)| **r)
            .map(|(f, _)| f.bytes)
            .sum::<u64>();
    for (i, f) in candidates.iter().enumerate() {
        if total <= limits.max_total_bytes {
            break;
        }
        if !remove[i] {
            remove[i] = true;
            total -= f.bytes;
        }
    }
    candidates
        .iter()
        .zip(remove)
        .filter(|(_, r)| *r)
        .map(|(f, _)| f.path.clone())
        .collect()
}

/// Removes old logs from `log_dir`; files whose name contains `launch` are kept.
pub fn clean(log_dir: &Path, launch: &str, now: SystemTime, limits: Limits) -> Outcome {
    let mut outcome = Outcome::default();
    let files = match collect(log_dir) {
        Ok(files) => files,
        Err(e) => {
            outcome
                .errors
                .push(format!("cannot list {}: {e}", log_dir.display()));
            return outcome;
        }
    };
    let protected = |p: &Path| {
        !launch.is_empty()
            && p.file_name()
                .is_some_and(|n| n.to_string_lossy().contains(launch))
    };
    for path in plan(&files, now, limits, &protected) {
        let bytes = files.iter().find(|f| f.path == path).map_or(0, |f| f.bytes);
        match fs::remove_file(&path) {
            Ok(()) => {
                outcome.freed_bytes += bytes;
                outcome.removed.push(path);
            }
            Err(e) => outcome
                .errors
                .push(format!("cannot remove {}: {e}", path.display())),
        }
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::fs::File;

    const DAY: Duration = Duration::from_secs(24 * 60 * 60);
    const LAUNCH: &str = "6b142a93-1a2b";

    fn now() -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(1_796_483_731)
    }

    /// Creates `dir/name` with `bytes` bytes, modified `age` before `now()`.
    fn file(dir: &Path, name: &str, bytes: usize, age: Duration) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, vec![b'x'; bytes]).unwrap();
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(now() - age)
            .unwrap();
        path
    }

    fn names(paths: &[PathBuf]) -> Vec<String> {
        let mut v: Vec<String> = paths
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    fn remaining(dir: &Path) -> Vec<String> {
        let mut v = Vec::new();
        for d in [dir.to_path_buf(), dir.join(TERMINAL_DIR_NAME)] {
            if let Ok(entries) = fs::read_dir(&d) {
                v.extend(entries.map(|e| e.unwrap().file_name().to_string_lossy().into_owned()));
            }
        }
        v.sort();
        v
    }

    #[test]
    fn retention_removes_logs_older_than_14_days_only() {
        let tmp = TempDir::new("retention-age");
        let logs = tmp.path().join("logs");
        file(&logs, "old.log", 10, 15 * DAY);
        file(&logs, "recent.log", 10, 13 * DAY);
        file(&logs.join("terminal"), "old-t1.log", 10, 20 * DAY);
        file(&logs, "future.log", 10, Duration::ZERO);
        File::options()
            .write(true)
            .open(logs.join("future.log"))
            .unwrap()
            .set_modified(now() + DAY)
            .unwrap();
        let out = clean(&logs, LAUNCH, now(), DEFAULT_LIMITS);
        assert_eq!(names(&out.removed), ["old-t1.log", "old.log"]);
        assert_eq!(out.freed_bytes, 20);
        assert!(out.errors.is_empty());
        assert_eq!(remaining(&logs), ["future.log", "recent.log", "terminal"]);
    }

    #[test]
    fn retention_keeps_at_most_20_session_logs_counting_the_current_one() {
        let tmp = TempDir::new("retention-count");
        let logs = tmp.path().join("logs");
        for i in 0..22 {
            file(
                &logs,
                &format!("semola-{i:02}.log"),
                1,
                Duration::from_secs(1000 - i as u64),
            );
        }
        file(
            &logs,
            &format!("semola-now-{LAUNCH}.log"),
            1,
            Duration::ZERO,
        );
        for i in 0..30 {
            file(&logs.join("terminal"), &format!("t{i:02}.log"), 1, DAY);
        }
        let out = clean(&logs, LAUNCH, now(), DEFAULT_LIMITS);
        // 23 session logs, 20 kept: the 3 oldest go; terminal logs are not counted.
        assert_eq!(
            names(&out.removed),
            ["semola-00.log", "semola-01.log", "semola-02.log"]
        );
        assert_eq!(
            collect(&logs)
                .unwrap()
                .iter()
                .filter(|f| !f.terminal)
                .count(),
            20
        );
        assert_eq!(
            collect(&logs)
                .unwrap()
                .iter()
                .filter(|f| f.terminal)
                .count(),
            30
        );
    }

    #[test]
    fn retention_trims_the_total_size_oldest_first_terminal_included() {
        let tmp = TempDir::new("retention-size");
        let logs = tmp.path().join("logs");
        file(&logs, "a.log", 400, 5 * DAY);
        file(&logs.join("terminal"), "b.log", 300, 4 * DAY);
        file(&logs, "c.log", 200, 3 * DAY);
        file(&logs, &format!("current-{LAUNCH}.log"), 500, 6 * DAY);
        let limits = Limits {
            max_total_bytes: 1000,
            ..DEFAULT_LIMITS
        };
        let out = clean(&logs, LAUNCH, now(), limits);
        // 1400 bytes: a (oldest removable) goes -> 1000, within the limit.
        assert_eq!(names(&out.removed), ["a.log"]);
        let limits = Limits {
            max_total_bytes: 600,
            ..DEFAULT_LIMITS
        };
        let out = clean(&logs, LAUNCH, now(), limits);
        assert_eq!(names(&out.removed), ["b.log", "c.log"]);
        // Only the current launch's file is left, even though it alone is over the limit.
        assert_eq!(
            remaining(&logs),
            [format!("current-{LAUNCH}.log"), "terminal".into()]
        );
    }

    #[test]
    fn retention_never_removes_the_current_launch_files() {
        let tmp = TempDir::new("retention-current");
        let logs = tmp.path().join("logs");
        file(&logs, &format!("semola-x-{LAUNCH}.log"), 10, 100 * DAY);
        file(
            &logs,
            &format!("semola-x-{LAUNCH}_2026-12-05_16-00-00.log"),
            10,
            100 * DAY,
        );
        file(
            &logs.join("terminal"),
            &format!("{LAUNCH}-t1.log"),
            10,
            100 * DAY,
        );
        let limits = Limits {
            max_age: DAY,
            max_session_files: 0,
            max_total_bytes: 0,
        };
        let out = clean(&logs, LAUNCH, now(), limits);
        assert!(out.removed.is_empty());
        assert_eq!(
            remaining(&logs),
            [
                format!("{LAUNCH}-t1.log"),
                format!("semola-x-{LAUNCH}.log"),
                format!("semola-x-{LAUNCH}_2026-12-05_16-00-00.log"),
                "terminal".to_string(),
            ]
        );
        // An empty launch id protects nothing.
        assert_eq!(clean(&logs, "", now(), limits).removed.len(), 3);
    }

    #[test]
    fn retention_ignores_anything_that_is_not_a_log_file() {
        let tmp = TempDir::new("retention-other");
        let logs = tmp.path().join("logs");
        file(&logs, "notes.txt", 10, 100 * DAY);
        file(&logs, "settings.json", 10, 100 * DAY);
        file(&logs.join("sub"), "deep.log", 10, 100 * DAY);
        fs::create_dir_all(logs.join("dir.log")).unwrap();
        file(&logs, "old.log", 10, 100 * DAY);
        let out = clean(&logs, LAUNCH, now(), DEFAULT_LIMITS);
        assert_eq!(names(&out.removed), ["old.log"]);
        assert!(logs.join("sub/deep.log").exists() && logs.join("dir.log").is_dir());
        assert!(logs.join("notes.txt").exists() && logs.join("settings.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn retention_does_not_follow_symlinks() {
        let tmp = TempDir::new("retention-link");
        let outside = file(&tmp.path().join("outside"), "precious.log", 10, 100 * DAY);
        let logs = tmp.path().join("logs");
        fs::create_dir_all(&logs).unwrap();
        std::os::unix::fs::symlink(&outside, logs.join("link.log")).unwrap();
        let out = clean(&logs, LAUNCH, now(), DEFAULT_LIMITS);
        assert!(out.removed.is_empty());
        assert!(outside.exists() && fs::symlink_metadata(logs.join("link.log")).is_ok());
    }

    #[test]
    fn retention_missing_log_folder_is_not_an_error() {
        let tmp = TempDir::new("retention-missing");
        let out = clean(&tmp.path().join("absent"), LAUNCH, now(), DEFAULT_LIMITS);
        assert_eq!(out, Outcome::default());
        assert!(!tmp.path().join("absent").exists());
    }
}
