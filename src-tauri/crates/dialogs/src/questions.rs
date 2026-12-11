//! Who shows the two questions (save before closing a tab, discard on window close) on this
//! system (xdg-portal-dialogs, THINK decision 2). On Linux and the BSDs `tauri-plugin-dialog`
//! uses the desktop portal for the file dialogs, but asks its questions through `zenity`; without
//! `zenity` it answers Cancel without showing anything, so the front end asks them itself.

use semola_core::logging;
use std::ffi::OsStr;
use std::path::Path;

/// What shows the questions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Questions {
    /// Windows and macOS: the OS's own message boxes.
    Native,
    /// Linux and the BSDs, with `zenity` on `PATH`.
    Zenity,
    /// Linux and the BSDs without `zenity`: the front end's own question (in-app).
    InApp,
}

impl Questions {
    pub fn as_str(self) -> &'static str {
        match self {
            Questions::Native => "native",
            Questions::Zenity => "zenity",
            Questions::InApp => "inApp",
        }
    }

    /// Whether a native question can be shown (the plugin's message dialog works).
    pub fn native(self) -> bool {
        self != Questions::InApp
    }
}

/// Whether an executable file named `name` is in one of the `PATH` folders.
pub fn on_path(name: &str, path: Option<&OsStr>) -> bool {
    let Some(path) = path else { return false };
    std::env::split_paths(path).any(|dir| is_executable(&dir.join(name)))
}

#[cfg(unix)]
fn is_executable(file: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    file.metadata()
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn is_executable(file: &Path) -> bool {
    file.is_file()
}

/// The questions' back end for an OS (`std::env::consts::OS`) and a `PATH`.
pub fn questions_for(os: &str, path: Option<&OsStr>) -> Questions {
    match os {
        "windows" | "macos" => Questions::Native,
        _ if on_path("zenity", path) => Questions::Zenity,
        _ => Questions::InApp,
    }
}

/// This system's questions' back end.
pub fn questions() -> Questions {
    questions_for(std::env::consts::OS, std::env::var_os("PATH").as_deref())
}

/// Whether the native questions can be shown here (`AppInfo.nativeQuestions`).
pub fn native_questions() -> bool {
    questions().native()
}

/// The file dialogs' back end for an OS: the desktop portal on Linux and the BSDs.
pub fn file_chooser_for(os: &str) -> &'static str {
    match os {
        "windows" | "macos" => "native",
        _ => "portal",
    }
}

/// `dialog.backend` at start, and a warning naming the package when `zenity` is missing.
pub fn log_backend() {
    let questions = questions();
    logging::log_event(
        "dialog.backend",
        serde_json::json!({
            "fileChooser": file_chooser_for(std::env::consts::OS),
            "questions": questions.as_str(),
        }),
    );
    if questions == Questions::InApp {
        log::warn!(
            target: logging::EVENT_TARGET,
            "{}",
            logging::event(
                "dialog.zenityMissing",
                &serde_json::json!({
                    "package": "zenity",
                    "effect": "the save and close questions are shown inside the app",
                }),
            )
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::ffi::OsString;

    fn path_of(dirs: &[&Path]) -> OsString {
        std::env::join_paths(dirs).unwrap()
    }

    #[test]
    fn windows_and_macos_always_have_native_questions() {
        assert_eq!(questions_for("windows", None), Questions::Native);
        assert_eq!(questions_for("macos", None), Questions::Native);
        assert_eq!(file_chooser_for("windows"), "native");
        assert_eq!(file_chooser_for("linux"), "portal");
        assert!(Questions::Native.native() && Questions::Zenity.native());
        assert!(!Questions::InApp.native());
    }

    #[test]
    fn linux_uses_zenity_only_when_an_executable_is_on_path() {
        let empty = TempDir::new("questions-empty");
        let bin = TempDir::new("questions-bin");
        let zenity = bin.path().join("zenity");
        assert_eq!(questions_for("linux", None), Questions::InApp);
        let path = path_of(&[empty.path(), bin.path()]);
        assert_eq!(questions_for("linux", Some(&path)), Questions::InApp);
        std::fs::write(&zenity, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // A file that cannot run does not count.
            std::fs::set_permissions(&zenity, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert_eq!(questions_for("linux", Some(&path)), Questions::InApp);
            std::fs::set_permissions(&zenity, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(questions_for("linux", Some(&path)), Questions::Zenity);
        assert_eq!(questions_for("freebsd", Some(&path)), Questions::Zenity);
        // A folder named zenity does not count either.
        let only_dir = TempDir::new("questions-dir");
        std::fs::create_dir(only_dir.path().join("zenity")).unwrap();
        let path = path_of(&[only_dir.path()]);
        assert_eq!(questions_for("linux", Some(&path)), Questions::InApp);
    }

    #[test]
    fn the_back_end_names_are_stable() {
        assert_eq!(Questions::Native.as_str(), "native");
        assert_eq!(Questions::Zenity.as_str(), "zenity");
        assert_eq!(Questions::InApp.as_str(), "inApp");
    }
}
