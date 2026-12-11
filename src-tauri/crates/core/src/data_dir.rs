//! Portable data directory resolution (docs/ROADMAP.md §Portable settings layout).
//!
//! Order, first usable wins:
//! 1. `--data-dir <path>` on the command line;
//! 2. the `SEMOLA_DATA_DIR` environment variable;
//! 3. the portable directory next to the executable: `data/` beside the executable,
//!    beside the `.AppImage` file on Linux, or `semola-code-data/` beside the `.app` on macOS;
//! 4. the OS config directory (`SemolaCode`, or `semola-code` on Linux), which is not portable
//!    and always comes with a warning.
//!
//! [`resolve_data_dir`] is pure: every input, including the usability check, is passed in, so
//! each branch can be tested on any OS. [`resolve_from_env`] feeds it the real environment.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

/// Command-line option that selects the data directory.
pub const CLI_OPTION: &str = "--data-dir";
/// Environment variable that selects the data directory.
pub const ENV_VAR: &str = "SEMOLA_DATA_DIR";

/// Operating system whose layout rules apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetOs {
    Linux,
    MacOs,
    Windows,
}

impl TargetOs {
    /// The OS this binary was built for.
    pub fn current() -> Self {
        if cfg!(target_os = "macos") {
            TargetOs::MacOs
        } else if cfg!(windows) {
            TargetOs::Windows
        } else {
            TargetOs::Linux
        }
    }
}

/// Where the chosen directory came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    CliArg,
    EnvVar,
    Portable,
    OsFallback,
}

/// The chosen data directory, with warnings about any rejected candidate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resolved {
    pub path: PathBuf,
    pub source: Source,
    pub warnings: Vec<String>,
}

impl Resolved {
    /// False only for the OS fallback, which stores data in the user profile.
    pub fn is_portable(&self) -> bool {
        self.source != Source::OsFallback
    }
}

/// Everything the resolution depends on.
#[derive(Debug, Clone, Default)]
pub struct Inputs {
    /// Value of `--data-dir`, if given.
    pub cli: Option<PathBuf>,
    /// Value of `SEMOLA_DATA_DIR`, if set and not empty.
    pub env: Option<PathBuf>,
    /// Path of the running executable.
    pub exe: Option<PathBuf>,
    /// Value of `APPIMAGE` (absolute path of the `.AppImage` file), Linux only.
    pub appimage: Option<PathBuf>,
    /// OS config base directory (Tauri `PathResolver::config_dir`).
    pub config_base: Option<PathBuf>,
    /// Working directory, used to make relative explicit paths absolute.
    pub cwd: PathBuf,
}

/// Picks the data directory. `usable` says whether a directory exists or can be created and
/// written; it may create the directory. Errors only when no candidate is usable.
pub fn resolve_data_dir(
    inputs: &Inputs,
    os: TargetOs,
    usable: &dyn Fn(&Path) -> bool,
) -> Result<Resolved, String> {
    let mut warnings = Vec::new();

    let explicit = [
        (inputs.cli.as_ref(), Source::CliArg, CLI_OPTION),
        (inputs.env.as_ref(), Source::EnvVar, ENV_VAR),
    ];
    for (value, source, name) in explicit {
        if let Some(raw) = value {
            let path = absolute(raw, &inputs.cwd);
            if usable(&path) {
                return Ok(Resolved {
                    path,
                    source,
                    warnings,
                });
            }
            warnings.push(format!(
                "{name} points to {}, which cannot be created or written; ignored",
                path.display()
            ));
        }
    }

    if let Some(path) = portable_candidate(inputs, os) {
        if usable(&path) {
            return Ok(Resolved {
                path,
                source: Source::Portable,
                warnings,
            });
        }
        warnings.push(format!(
            "The portable data directory {} cannot be created or written",
            path.display()
        ));
    }

    if let Some(base) = &inputs.config_base {
        let path = base.join(fallback_name(os));
        if usable(&path) {
            warnings.push(format!(
                "Not portable: settings are stored in {}",
                path.display()
            ));
            return Ok(Resolved {
                path,
                source: Source::OsFallback,
                warnings,
            });
        }
    }

    Err(format!(
        "No usable data directory. {}",
        if warnings.is_empty() {
            "No candidate was available.".to_string()
        } else {
            warnings.join(". ")
        }
    ))
}

/// The portable directory for this executable, if its location is known.
pub fn portable_candidate(inputs: &Inputs, os: TargetOs) -> Option<PathBuf> {
    if os == TargetOs::Linux {
        if let Some(appimage) = &inputs.appimage {
            return appimage.parent().map(|dir| dir.join("data"));
        }
    }
    let exe = inputs.exe.as_ref()?;
    let exe_dir = exe.parent()?;
    if os == TargetOs::MacOs {
        if let Some(app) = enclosing_app_bundle(exe_dir) {
            return app.parent().map(|dir| dir.join("semola-code-data"));
        }
    }
    Some(exe_dir.join("data"))
}

/// `X.app` when `exe_dir` is `X.app/Contents/MacOS`.
fn enclosing_app_bundle(exe_dir: &Path) -> Option<&Path> {
    if exe_dir.file_name()? != "MacOS" {
        return None;
    }
    let contents = exe_dir.parent()?;
    if contents.file_name()? != "Contents" {
        return None;
    }
    let app = contents.parent()?;
    (app.extension()? == "app").then_some(app)
}

fn fallback_name(os: TargetOs) -> &'static str {
    match os {
        TargetOs::Linux => "semola-code",
        TargetOs::MacOs | TargetOs::Windows => "SemolaCode",
    }
}

fn absolute(path: &Path, cwd: &Path) -> PathBuf {
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    }
}

/// Value of `--data-dir <path>` or `--data-dir=<path>`; the first argument (the program) is
/// skipped, and an empty value counts as absent.
pub fn cli_value<I>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = OsString>,
{
    let mut args = args.into_iter().skip(1);
    while let Some(arg) = args.next() {
        let text = arg.to_string_lossy();
        if text == CLI_OPTION {
            return args.next().filter(|v| !v.is_empty()).map(PathBuf::from);
        }
        if let Some(value) = text
            .strip_prefix(CLI_OPTION)
            .and_then(|r| r.strip_prefix('='))
        {
            return (!value.is_empty()).then(|| PathBuf::from(value));
        }
    }
    None
}

/// True when `dir` exists or can be created, and a probe file can be written and removed in it.
pub fn usable_dir(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() || !dir.is_dir() {
        return false;
    }
    let probe = dir.join(format!(".semola-write-probe-{}", std::process::id()));
    let written = fs::write(&probe, b"probe").is_ok();
    let removed = fs::remove_file(&probe).is_ok();
    written && removed
}

/// Inputs read from the real process environment.
pub fn inputs_from_env(config_base: Option<PathBuf>) -> Inputs {
    let non_empty = |name: &str| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    Inputs {
        cli: cli_value(std::env::args_os()),
        env: non_empty(ENV_VAR),
        exe: std::env::current_exe().ok(),
        appimage: non_empty("APPIMAGE"),
        config_base,
        cwd: std::env::current_dir().unwrap_or_default(),
    }
}

/// Resolves against the real environment and file system, returning a canonical path.
pub fn resolve_from_env(config_base: Option<PathBuf>) -> Result<Resolved, String> {
    let inputs = inputs_from_env(config_base);
    let mut resolved = resolve_data_dir(&inputs, TargetOs::current(), &usable_dir)?;
    if let Ok(canonical) = fs::canonicalize(&resolved.path) {
        resolved.path = canonical;
    }
    Ok(resolved)
}

/// Test helpers, also for the tests of the crates that use the core (feature `test-support`).
#[cfg(any(test, feature = "test-support"))]
pub mod test_support {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    /// A unique temporary directory, removed when dropped.
    pub struct TempDir(PathBuf);

    impl TempDir {
        pub fn new(tag: &str) -> Self {
            let n = COUNTER.fetch_add(1, Ordering::SeqCst);
            let path =
                std::env::temp_dir().join(format!("semola-test-{tag}-{}-{n}", std::process::id()));
            std::fs::create_dir_all(&path).expect("create temp dir");
            TempDir(path)
        }

        pub fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::TempDir;
    use super::*;

    fn always(_: &Path) -> bool {
        true
    }

    fn inputs() -> Inputs {
        Inputs {
            exe: Some(PathBuf::from("/opt/semola/semola-code")),
            config_base: Some(PathBuf::from("/home/u/.config")),
            cwd: PathBuf::from("/work"),
            ..Inputs::default()
        }
    }

    #[test]
    fn data_dir_cli_wins_over_everything() {
        let i = Inputs {
            cli: Some("/cli".into()),
            env: Some("/env".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Linux, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/cli"));
        assert_eq!(r.source, Source::CliArg);
        assert!(r.is_portable());
        assert!(r.warnings.is_empty());
    }

    #[test]
    fn data_dir_relative_cli_is_resolved_against_cwd() {
        let i = Inputs {
            cli: Some("mydata".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Linux, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/work/mydata"));
    }

    #[test]
    fn data_dir_env_is_used_without_cli() {
        let i = Inputs {
            env: Some("/env".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Windows, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/env"));
        assert_eq!(r.source, Source::EnvVar);
    }

    #[test]
    fn data_dir_unusable_cli_warns_and_falls_through_to_env() {
        let i = Inputs {
            cli: Some("/bad".into()),
            env: Some("/env".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Linux, &|p| p != Path::new("/bad")).unwrap();
        assert_eq!(r.source, Source::EnvVar);
        assert_eq!(r.warnings.len(), 1);
        assert!(r.warnings[0].contains("--data-dir") && r.warnings[0].contains("/bad"));
    }

    #[test]
    fn data_dir_unusable_env_warns_and_uses_portable() {
        let i = Inputs {
            env: Some("/bad".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Linux, &|p| p != Path::new("/bad")).unwrap();
        assert_eq!(r.source, Source::Portable);
        assert_eq!(r.path, PathBuf::from("/opt/semola/data"));
        assert!(r.warnings[0].contains("SEMOLA_DATA_DIR"));
    }

    #[test]
    fn data_dir_portable_beside_executable_on_linux_and_windows() {
        for os in [TargetOs::Linux, TargetOs::Windows] {
            let r = resolve_data_dir(&inputs(), os, &always).unwrap();
            assert_eq!(r.path, PathBuf::from("/opt/semola/data"));
            assert_eq!(r.source, Source::Portable);
        }
    }

    #[test]
    fn data_dir_appimage_uses_the_directory_of_the_appimage_file() {
        let i = Inputs {
            exe: Some("/tmp/.mount_Semola/usr/bin/semola-code".into()),
            appimage: Some("/home/u/Apps/Semola_Code.AppImage".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::Linux, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/home/u/Apps/data"));
        // APPIMAGE is a Linux-only signal.
        let r = resolve_data_dir(&i, TargetOs::Windows, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/tmp/.mount_Semola/usr/bin/data"));
    }

    #[test]
    fn data_dir_macos_uses_semola_code_data_beside_the_app_bundle() {
        let i = Inputs {
            exe: Some("/Users/u/Tools/Semola Code.app/Contents/MacOS/semola-code".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::MacOs, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/Users/u/Tools/semola-code-data"));
    }

    #[test]
    fn data_dir_macos_outside_a_bundle_uses_data_beside_the_executable() {
        let i = Inputs {
            exe: Some("/Users/u/src/target/debug/semola-code".into()),
            ..inputs()
        };
        let r = resolve_data_dir(&i, TargetOs::MacOs, &always).unwrap();
        assert_eq!(r.path, PathBuf::from("/Users/u/src/target/debug/data"));
    }

    #[test]
    fn data_dir_read_only_portable_dir_falls_back_to_os_config_with_warning() {
        let portable = Path::new("/opt/semola/data");
        let cases = [
            (TargetOs::Linux, "/home/u/.config/semola-code"),
            (TargetOs::MacOs, "/home/u/.config/SemolaCode"),
            (TargetOs::Windows, "/home/u/.config/SemolaCode"),
        ];
        for (os, expected) in cases {
            let r = resolve_data_dir(&inputs(), os, &|p| p != portable).unwrap();
            assert_eq!(r.path, PathBuf::from(expected));
            assert_eq!(r.source, Source::OsFallback);
            assert!(!r.is_portable());
            assert_eq!(r.warnings.len(), 2);
            // The warning shows the path as the host formats it (backslash separators on Windows).
            let shown = r.path.display().to_string();
            assert!(r.warnings[1].starts_with("Not portable") && r.warnings[1].contains(&shown));
        }
    }

    #[test]
    fn data_dir_nothing_usable_is_an_error() {
        let err = resolve_data_dir(&inputs(), TargetOs::Linux, &|_| false).unwrap_err();
        assert!(err.contains("No usable data directory"));
    }

    #[test]
    fn data_dir_cli_value_parsing() {
        let args = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            cli_value(args(&["app", "--data-dir", "/a"])),
            Some("/a".into())
        );
        assert_eq!(
            cli_value(args(&["app", "--data-dir=/b"])),
            Some("/b".into())
        );
        assert_eq!(cli_value(args(&["app", "--data-dir"])), None);
        assert_eq!(cli_value(args(&["app", "--data-dir="])), None);
        assert_eq!(
            cli_value(args(&["--data-dir", "/program-name-is-skipped"])),
            None
        );
        assert_eq!(cli_value(args(&["app", "--other", "x"])), None);
    }

    #[test]
    fn data_dir_usable_dir_creates_nested_dirs_and_leaves_no_probe() {
        let tmp = TempDir::new("usable");
        let dir = tmp.path().join("a").join("b");
        assert!(usable_dir(&dir));
        assert!(dir.is_dir());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }

    #[test]
    fn data_dir_usable_dir_rejects_a_path_below_a_file() {
        let tmp = TempDir::new("blocked");
        let file = tmp.path().join("blocker");
        std::fs::write(&file, b"x").unwrap();
        assert!(!usable_dir(&file.join("data")));
        assert!(!usable_dir(&file));
    }

    #[test]
    fn data_dir_real_probe_picks_the_portable_dir_beside_the_executable() {
        let tmp = TempDir::new("portable");
        let i = Inputs {
            exe: Some(tmp.path().join("semola-code")),
            config_base: Some(tmp.path().join("config")),
            cwd: tmp.path().to_path_buf(),
            ..Inputs::default()
        };
        let r = resolve_data_dir(&i, TargetOs::current(), &usable_dir).unwrap();
        assert_eq!(r.path, tmp.path().join("data"));
        assert!(r.path.is_dir());
        assert!(!tmp.path().join("config").exists());
    }
}
