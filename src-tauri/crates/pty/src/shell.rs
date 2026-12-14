//! The default shell of each system (m1-terminal-backend, THINK decision 1; KB §e).
//!
//! - macOS and Linux: `$SHELL` when it is an absolute path (starting with `/`) to an existing
//!   file, else `/bin/sh`,
//!   both as a login shell (`-l`), because an app started from the desktop does not get the
//!   `PATH` of the shell's startup files.
//! - Windows: `pwsh.exe` found on `PATH`, else `powershell.exe` found on `PATH`, else
//!   `%ComSpec%`, else `cmd.exe`; without arguments.
//!
//! The front end never chooses the program or its arguments.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// A program and its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shell {
    pub program: PathBuf,
    pub args: Vec<String>,
}

impl Shell {
    /// The program's file name, for the log (never the full path, which may hold the user name).
    pub fn name(&self) -> String {
        self.program
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    }
}

/// The family of systems whose rules apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Windows,
    Unix,
}

impl Os {
    /// The system this build runs on.
    pub fn current() -> Os {
        if cfg!(windows) {
            Os::Windows
        } else {
            Os::Unix
        }
    }
}

/// The default shell for `os`, reading the environment through `var` and the disk through
/// `is_file` (so each system's rules can be tested anywhere).
pub fn default_shell(
    os: Os,
    var: impl Fn(&str) -> Option<OsString>,
    is_file: impl Fn(&Path) -> bool,
) -> Shell {
    match os {
        Os::Unix => {
            let program = var("SHELL")
                .map(PathBuf::from)
                // `/`, not `Path::is_absolute`: the rule must not depend on the system running it
                // (on Windows `/usr/bin/zsh` is not absolute), so its tests pass everywhere.
                .filter(|p| p.to_string_lossy().starts_with('/') && is_file(p))
                .unwrap_or_else(|| PathBuf::from("/bin/sh"));
            Shell {
                program,
                args: vec!["-l".to_string()],
            }
        }
        Os::Windows => {
            let path = var("PATH").unwrap_or_default();
            let path = path.to_string_lossy();
            let on_path = |exe: &str| {
                path.split(';')
                    .filter(|d| !d.trim().is_empty())
                    .map(|d| Path::new(d.trim()).join(exe))
                    .find(|p| is_file(p))
            };
            let program = on_path("pwsh.exe")
                .or_else(|| on_path("powershell.exe"))
                .or_else(|| var("ComSpec").map(PathBuf::from).filter(|p| is_file(p)))
                .unwrap_or_else(|| PathBuf::from("cmd.exe"));
            Shell {
                program,
                args: Vec::new(),
            }
        }
    }
}

/// The default shell of this system.
pub fn system_shell() -> Shell {
    default_shell(Os::current(), |k| std::env::var_os(k), |p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn shell(os: Os, env: &[(&str, &str)], files: &[&str]) -> Shell {
        let env: HashMap<String, OsString> = env
            .iter()
            .map(|(k, v)| (k.to_string(), OsString::from(v)))
            .collect();
        let files: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
        default_shell(
            os,
            |k| env.get(k).cloned(),
            |p| files.iter().any(|f| f == p),
        )
    }

    #[test]
    fn unix_uses_shell_as_a_login_shell() {
        let s = shell(Os::Unix, &[("SHELL", "/usr/bin/zsh")], &["/usr/bin/zsh"]);
        assert_eq!(s.program, PathBuf::from("/usr/bin/zsh"));
        assert_eq!(s.args, vec!["-l"]);
        assert_eq!(s.name(), "zsh");
    }

    #[test]
    fn unix_falls_back_to_bin_sh_when_shell_is_missing_relative_or_nowhere() {
        for env in [
            vec![],
            vec![("SHELL", "zsh")],
            vec![("SHELL", "/no/such/shell")],
            vec![("SHELL", "")],
        ] {
            let s = shell(Os::Unix, &env, &["zsh"]);
            assert_eq!(s.program, PathBuf::from("/bin/sh"), "{env:?}");
            assert_eq!(s.args, vec!["-l"]);
        }
    }

    // Windows paths are compared as strings joined by `Path::join`, so the expected values are
    // built the same way and the test runs on every system.
    fn win(dir: &str, exe: &str) -> String {
        Path::new(dir).join(exe).to_string_lossy().into_owned()
    }

    #[test]
    fn windows_prefers_pwsh_then_powershell_then_comspec_then_cmd() {
        let pwsh = win(r"C:\Program Files\PowerShell\7", "pwsh.exe");
        let ps = win(
            r"C:\Windows\System32\WindowsPowerShell\v1.0",
            "powershell.exe",
        );
        let path = r"C:\Windows\System32;C:\Windows\System32\WindowsPowerShell\v1.0;;C:\Program Files\PowerShell\7";
        let comspec = r"C:\Windows\System32\cmd.exe";
        let env = [("PATH", path), ("ComSpec", comspec)];

        let s = shell(Os::Windows, &env, &[&pwsh, &ps, comspec]);
        assert_eq!(s.program, PathBuf::from(&pwsh));
        assert!(s.args.is_empty());
        assert_eq!(
            shell(Os::Windows, &env, &[&ps, comspec]).program,
            PathBuf::from(&ps)
        );
        assert_eq!(
            shell(Os::Windows, &env, &[comspec]).program,
            PathBuf::from(comspec)
        );
        assert_eq!(
            shell(Os::Windows, &[("PATH", path)], &[]).program,
            PathBuf::from("cmd.exe")
        );
        assert_eq!(
            shell(Os::Windows, &[], &[]).program,
            PathBuf::from("cmd.exe")
        );
    }
}
