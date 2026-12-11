//! Who shows the two questions (save before closing a tab, discard on window close) on this
//! system (xdg-portal-dialogs, THINK decision 2). On Linux and the BSDs `tauri-plugin-dialog`
//! uses the desktop portal for the file dialogs, but asks its questions through `zenity`; without
//! `zenity` it answers Cancel without showing anything, so the front end asks them itself.

use semola_core::logging;
use serde::Serialize;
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

/// The command that installs `zenity` on a distribution, from the text of `/etc/os-release`
/// (`ID`, then each `ID_LIKE`); `None` when the distribution is not known. The app never runs it.
pub fn install_command(os_release: &str) -> Option<String> {
    let field = |key: &str| {
        os_release.lines().find_map(|line| {
            let value = line.trim().strip_prefix(key)?.strip_prefix('=')?;
            Some(
                value
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'')
                    .to_lowercase(),
            )
        })
    };
    let ids = field("ID").into_iter().chain(
        field("ID_LIKE")
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_string)
            .collect::<Vec<_>>(),
    );
    for id in ids {
        let command = match id.as_str() {
            "fedora" | "rhel" | "centos" | "rocky" | "almalinux" | "nobara" => {
                "sudo dnf install zenity"
            }
            "debian" | "ubuntu" | "linuxmint" | "pop" | "elementary" | "zorin" => {
                "sudo apt install zenity"
            }
            "opensuse" | "opensuse-leap" | "opensuse-tumbleweed" | "suse" | "sles" => {
                "sudo zypper install zenity"
            }
            "arch" | "manjaro" | "endeavouros" => "sudo pacman -S zenity",
            _ => continue,
        };
        return Some(command.to_string());
    }
    None
}

/// What the front end needs before a question (xdg-portal-dialogs THINK 9): looked up again on
/// each call, so a `zenity` installed meanwhile is seen without a restart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuestionSupport {
    /// The OS can show the questions.
    pub native: bool,
    /// When not native: the command that installs what is missing, if the system is known.
    pub install_command: Option<String>,
}

/// [`QuestionSupport`] for this system now.
pub fn question_support() -> QuestionSupport {
    let native = native_questions();
    let install_command = if native {
        None
    } else {
        ["/etc/os-release", "/usr/lib/os-release"]
            .iter()
            .find_map(|p| std::fs::read_to_string(p).ok())
            .and_then(|text| install_command(&text))
    };
    QuestionSupport {
        native,
        install_command,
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
    fn the_install_command_follows_the_distribution() {
        let cmd = |text: &str| install_command(text);
        let dnf = Some("sudo dnf install zenity".to_string());
        let apt = Some("sudo apt install zenity".to_string());
        assert_eq!(
            cmd("NAME=\"Fedora Linux\"\nID=fedora\nVERSION_ID=45\n"),
            dnf
        );
        assert_eq!(cmd("ID=\"rocky\"\nID_LIKE=\"rhel centos fedora\"\n"), dnf);
        // An unknown ID falls back to the first known ID_LIKE.
        assert_eq!(cmd("ID=myrhel\nID_LIKE=\"rhel fedora\"\n"), dnf);
        assert_eq!(cmd("ID=debian\n"), apt);
        assert_eq!(cmd("ID=ubuntu\nID_LIKE=debian\n"), apt);
        assert_eq!(cmd("ID=neon\nID_LIKE=\"ubuntu debian\"\n"), apt);
        assert_eq!(
            cmd("ID=\"opensuse-tumbleweed\"\nID_LIKE=\"opensuse suse\"\n"),
            Some("sudo zypper install zenity".to_string())
        );
        assert_eq!(cmd("ID=arch\n"), Some("sudo pacman -S zenity".to_string()));
        assert_eq!(
            cmd("ID=endeavouros\nID_LIKE=arch\n"),
            Some("sudo pacman -S zenity".to_string())
        );
        // VERSION_ID or IDE-like keys are not ID.
        assert_eq!(cmd("VERSION_ID=fedora\nIDX=debian\n"), None);
        assert_eq!(cmd("ID=nixos\n"), None);
        assert_eq!(cmd(""), None);
    }

    #[test]
    fn question_support_serializes_in_camel_case() {
        let value = serde_json::to_value(QuestionSupport {
            native: false,
            install_command: Some("sudo dnf install zenity".into()),
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({"native": false, "installCommand": "sudo dnf install zenity"})
        );
    }

    #[test]
    fn the_back_end_names_are_stable() {
        assert_eq!(Questions::Native.as_str(), "native");
        assert_eq!(Questions::Zenity.as_str(), "zenity");
        assert_eq!(Questions::InApp.as_str(), "inApp");
    }
}
