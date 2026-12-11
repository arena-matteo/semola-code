//! What the command line asked to open: the file arguments, sorted into a workspace file,
//! folders and files. Read once at start and kept in the [`crate::Session`].

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Extension of workspace files.
pub const WORKSPACE_EXTENSION: &str = "semola-workspace";

/// The files named on the command line: every argument that is not an option or an option's
/// value (`--data-dir`, `--log-level`), relative ones joined to `cwd`. After `--` every
/// argument is a file. The program itself (the first argument) is skipped.
pub fn file_args<I: IntoIterator<Item = OsString>>(args: I, cwd: &Path) -> Vec<PathBuf> {
    const WITH_VALUE: [&str; 2] = [
        crate::data_dir::CLI_OPTION,
        crate::content::LEVEL_CLI_OPTION,
    ];
    let mut files = Vec::new();
    let mut args = args.into_iter().skip(1);
    let mut options = true;
    while let Some(arg) = args.next() {
        let text = arg.to_string_lossy();
        if options && text == "--" {
            options = false;
            continue;
        }
        if options && text.starts_with('-') {
            if WITH_VALUE.contains(&text.as_ref()) {
                args.next();
            }
            continue;
        }
        if text.is_empty() {
            continue;
        }
        let path = PathBuf::from(&arg);
        files.push(if path.is_absolute() {
            path
        } else {
            cwd.join(path)
        });
    }
    files
}

/// Command-line paths sorted (m1-explorer-multiroot THINK decision 5): the first `.semola-workspace` file opens that
/// workspace, folders become workspace folders, everything else opens as a file.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct StartupPaths {
    pub workspace: Option<PathBuf>,
    pub folders: Vec<PathBuf>,
    pub files: Vec<PathBuf>,
}

pub fn sort_startup_paths(paths: Vec<PathBuf>) -> StartupPaths {
    let mut out = StartupPaths::default();
    for path in paths {
        let is_workspace = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(WORKSPACE_EXTENSION))
            && path.is_file();
        if is_workspace && out.workspace.is_none() {
            out.workspace = Some(path);
        } else if path.is_dir() {
            out.folders.push(path);
        } else {
            out.files.push(path);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data_dir::test_support::TempDir;
    use std::fs;

    #[test]
    fn large_file_args_skip_options_and_values() {
        let cwd = Path::new("/work");
        let args = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            file_args(
                args(&[
                    "app",
                    "--data-dir",
                    "/d",
                    "a.txt",
                    "--log-level=debug",
                    "/abs/b.txt",
                    "-psn_0_1",
                    "--log-level",
                    "warn",
                    "--",
                    "-dash.txt"
                ]),
                cwd
            ),
            vec![
                PathBuf::from("/work/a.txt"),
                PathBuf::from("/abs/b.txt"),
                PathBuf::from("/work/-dash.txt")
            ]
        );
        assert!(file_args(args(&["app"]), cwd).is_empty());
    }

    #[test]
    fn startup_paths_are_sorted_into_workspace_folders_and_files() {
        let tmp = TempDir::new("ws-cli");
        let ws = tmp.path().join("a.semola-workspace");
        let ws2 = tmp.path().join("b.SEMOLA-WORKSPACE");
        let dir = tmp.path().join("dir");
        let file = tmp.path().join("f.txt");
        fs::write(&ws, "{}").unwrap();
        fs::write(&ws2, "{}").unwrap();
        fs::create_dir_all(&dir).unwrap();
        fs::write(&file, "x").unwrap();
        let missing = tmp.path().join("missing.semola-workspace");
        let sorted = sort_startup_paths(vec![
            file.clone(),
            ws.clone(),
            dir.clone(),
            ws2.clone(),
            missing.clone(),
        ]);
        assert_eq!(sorted.workspace, Some(ws));
        assert_eq!(sorted.folders, vec![dir]);
        // A second workspace file, and a missing one, open as files (the usual error).
        assert_eq!(sorted.files, vec![file, ws2, missing]);
    }
}
