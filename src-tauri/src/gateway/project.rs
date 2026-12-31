//! The open project (m1-layout-persistence, THINK decisions 9 to 15): what the commands opened and
//! closed, remembered in `recent.json` at every change and opened again at the next start.

use super::app::StartupWorkspace;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::{canonical, Scope};
use semola_core::startup::StartupPaths;
use semola_core::{logging, Session};
use semola_workspace::recent::{
    find_project, read_recent, write_recent, Project, Remembered, Reopened,
};
use semola_workspace::Workspace;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use tauri::{Runtime, State, WebviewWindow};

/// The user's setting; anything but `false` opens the last project again.
pub const REOPEN_SETTING: &str = "workbench.reopenLastWorkspace";

/// What is open now (managed state).
#[derive(Default)]
pub struct OpenProject(Mutex<Open>);

#[derive(Default)]
struct Open {
    project: Project,
    /// Something was opened or closed since the start: the last project comes too late.
    touched: bool,
    /// Changes when another project takes the place of the open one, or it gets another file.
    turn: u64,
}

impl OpenProject {
    fn lock(&self) -> MutexGuard<'_, Open> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The user is opening a workspace: from now on the last project is not opened by the start any
    /// more. Returns [`Self::turn`].
    pub fn begin(&self) -> u64 {
        let mut open = self.lock();
        open.touched = true;
        open.turn
    }

    /// Which project is open, for what ends later: [`Self::open`] and [`Self::saved`].
    pub fn turn(&self) -> u64 {
        self.lock().turn
    }

    /// Changes the open project and remembers it, if it is another one. `change` must not touch
    /// the disk. A failure to write is logged only: the project is open all the same.
    pub fn change(&self, data_dir: &Path, change: impl FnOnce(&mut Project)) {
        Self::apply(self.lock(), data_dir, change);
    }

    /// As [`Self::change`], when another project takes the place of the open one.
    pub fn replace(&self, data_dir: &Path, change: impl FnOnce(&mut Project)) {
        let mut open = self.lock();
        open.turn += 1;
        Self::apply(open, data_dir, change);
    }

    /// Opens a workspace that was read since `turn`; false, and nothing changes, if another project
    /// was opened in the meantime.
    pub fn open(&self, data_dir: &Path, scope: &Scope, turn: u64, workspace: &Workspace) -> bool {
        let mut open = self.lock();
        if open.turn != turn {
            return false;
        }
        open.turn += 1;
        scope.clear_roots();
        workspace.grant(scope);
        Self::apply(open, data_dir, |project| {
            *project = Project::of_workspace(workspace)
        });
        true
    }

    /// A workspace file was written: `saved` is what it lists now. Another file than the open one is
    /// a Save As of the project of `turn`; nothing if by now another project is open, or that one was
    /// saved elsewhere: this save ended late.
    pub fn saved(&self, data_dir: &Path, turn: u64, saved: Project) {
        let mut open = self.lock();
        if open.project.file != saved.file {
            if open.turn != turn {
                return;
            }
            open.turn += 1;
        }
        Self::apply(open, data_dir, |project| *project = saved);
    }

    fn apply(mut open: MutexGuard<'_, Open>, data_dir: &Path, change: impl FnOnce(&mut Project)) {
        open.touched = true;
        let before = open.project.clone();
        change(&mut open.project);
        if open.project != before {
            if let Err(e) = write_recent(data_dir, &open.project) {
                warn("workspace.remember", &json!({ "error": e.code }));
            }
        }
    }
}

fn warn(name: &str, fields: &Value) {
    log::warn!(target: logging::EVENT_TARGET, "{}", logging::event(name, fields));
}

fn reopen_wanted(data_dir: &Path) -> bool {
    let settings = semola_settings::read_settings(data_dir, "settings.json").unwrap_or_default();
    settings.get(REOPEN_SETTING).and_then(Value::as_bool) != Some(false)
}

/// The workspace of the start: the one the command line named (`named`, already open), else the
/// last project. It may take long, on a drive that does not answer.
pub fn project_at_start(
    data_dir: &Path,
    scope: &Scope,
    open: &OpenProject,
    startup: &StartupPaths,
    named: StartupWorkspace,
) -> StartupWorkspace {
    if startup.workspace.is_some() || !startup.folders.is_empty() {
        if named.workspace.is_some() || !named.folders.is_empty() {
            open.replace(data_dir, |project| {
                if let Some(workspace) = &named.workspace {
                    *project = Project::of_workspace(workspace);
                }
                for folder in &named.folders {
                    project.add_folder(folder);
                }
            });
        }
        return named;
    }
    if !startup.files.is_empty() || !reopen_wanted(data_dir) {
        return named;
    }
    let project = match read_recent(data_dir) {
        Remembered::Project(project) => project,
        Remembered::Nothing => return named,
        Remembered::Damaged => {
            warn("workspace.reopen", &json!({ "outcome": "damaged" }));
            return named;
        }
    };
    let found = match find_project(&project) {
        Ok(found) => found,
        Err(e) => {
            if open.lock().touched {
                return named;
            }
            // `recent.json` stays: a drive connected again brings the project back.
            warn(
                "workspace.reopen",
                &json!({ "outcome": "failed", "error": e.code }),
            );
            return StartupWorkspace {
                error: Some(e),
                ..named
            };
        }
    };
    {
        let mut now = open.lock();
        if now.touched {
            logging::log_event("workspace.reopen", json!({ "outcome": "late" }));
            return named;
        }
        found.grant(scope);
        now.turn += 1;
        now.project = found.project.clone();
    }
    logging::log_event(
        "workspace.reopen",
        json!({
            "outcome": "done",
            "file": found.workspace.is_some(),
            "folders": found.folders.len(),
            "missing": found.missing.len(),
        }),
    );
    if let Some(workspace) = &found.workspace {
        super::workspace::log_workspace_open(workspace, "reopen");
    }
    shown(found)
}

fn shown(found: Reopened) -> StartupWorkspace {
    StartupWorkspace {
        workspace: found.workspace,
        error: None,
        folders: found.folders,
        missing: Some(found.missing).filter(|m| !m.is_empty()),
    }
}

/// The project that is open already, for a page that was loaded again. When it cannot be opened any
/// more it is closed, as the window shows; `recent.json` stays, as at a start.
pub fn project_shown_again(scope: &Scope, open: &OpenProject) -> StartupWorkspace {
    let (turn, project) = {
        let now = open.lock();
        (now.turn, now.project.clone())
    };
    if !project.is_open() {
        return StartupWorkspace::default();
    }
    let found = find_project(&project);
    let mut now = open.lock();
    if now.turn != turn {
        return StartupWorkspace::default();
    }
    now.turn += 1;
    scope.clear_roots();
    match found {
        Ok(found) => {
            found.grant(scope);
            now.project = found.project.clone();
            shown(found)
        }
        Err(e) => {
            now.project = Project::default();
            StartupWorkspace {
                error: Some(e),
                ..StartupWorkspace::default()
            }
        }
    }
}

/// Puts a folder in the place of the open project; returns its canonical path. When it cannot be
/// opened, the present project stays.
pub fn replace_with_folder(
    data_dir: &Path,
    scope: &Scope,
    open: &OpenProject,
    folder: &Path,
) -> Result<String, IpcError> {
    let root = canonical(folder)?;
    let meta = std::fs::metadata(&root).map_err(|e| IpcError::from_io(&e, &root))?;
    if !meta.is_dir() {
        return Err(IpcError::new(IpcErrorCode::InvalidName, "not a folder").with_path(&root));
    }
    let path = root.display().to_string();
    open.replace(data_dir, |project| {
        scope.clear_roots();
        scope.add_resolved_root(root);
        *project = Project::default();
        project.add_folder(&path);
    });
    Ok(path)
}

/// Shows the folder dialog; the picked folder takes the place of the open project and is returned
/// canonical, or null if cancelled (`explorer.root`).
#[tauri::command]
pub async fn open_folder<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    title: Option<String>,
) -> Result<Option<String>, IpcError> {
    let Some(picked) = semola_dialogs::choose_folder(&window, title)? else {
        return Ok(None);
    };
    let path = replace_with_folder(&state.data_dir.path, &state.scope, &open, &picked)?;
    logging::log_event(
        "explorer.root",
        json!({"action": "open", "path": path, "source": "dialog"}),
    );
    Ok(Some(path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use semola_core::startup::sort_startup_paths;
    use std::path::PathBuf;

    struct Start {
        data: TempDir,
        user: TempDir,
    }

    impl Start {
        fn new(tag: &str) -> Self {
            Start {
                data: TempDir::new(&format!("{tag}-data")),
                user: TempDir::new(&format!("{tag}-user")),
            }
        }

        fn folder(&self, name: &str) -> String {
            let path = self.user.path().join(name);
            std::fs::create_dir_all(&path).unwrap();
            std::fs::canonicalize(path).unwrap().display().to_string()
        }

        /// A launch with these paths on the command line.
        fn launch(&self, args: Vec<PathBuf>) -> (Scope, OpenProject, StartupWorkspace) {
            let scope = Scope::new(self.data.path());
            let paths = sort_startup_paths(args);
            let named = super::super::app::startup_workspace(&scope, &paths);
            let open = OpenProject::default();
            let shown = project_at_start(self.data.path(), &scope, &open, &paths, named);
            (scope, open, shown)
        }

        fn remembered(&self) -> Remembered {
            read_recent(self.data.path())
        }
    }

    #[test]
    fn the_last_folder_opens_again_until_the_project_is_closed() {
        let start = Start::new("reopen");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let (scope, open, shown) = start.launch(vec![]);
        assert_eq!(shown, StartupWorkspace::default());
        let data = start.data.path();
        replace_with_folder(data, &scope, &open, Path::new(&a)).unwrap();
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        let (scope, open, shown) = start.launch(vec![]);
        assert_eq!(shown.folders, std::slice::from_ref(&a));
        assert!(shown.missing.is_none() && shown.error.is_none());
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        // Another folder takes its place, a wrong one does not.
        let wrong = replace_with_folder(data, &scope, &open, &start.user.path().join("gone"));
        assert_eq!(wrong.unwrap_err().code, IpcErrorCode::NotFound);
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        assert_eq!(scope.roots(), [PathBuf::from(&b)]);
        let (_, open, shown) = start.launch(vec![]);
        assert_eq!(shown.folders, [b]);
        open.change(data, |project| *project = Project::default());
        let (scope, _, shown) = start.launch(vec![]);
        assert_eq!(shown, StartupWorkspace::default());
        assert!(scope.roots().is_empty());
    }

    #[test]
    fn the_command_line_wins_and_a_file_leaves_the_last_project_alone() {
        let start = Start::new("reopen-cli");
        let (a, b) = (start.folder("a"), start.folder("b"));
        start.launch(vec![PathBuf::from(&a)]);
        let of = |folder: &String| {
            Remembered::Project(Project {
                file: None,
                folders: vec![folder.clone()],
            })
        };
        assert_eq!(start.remembered(), of(&a));
        // A file alone, or a workspace that cannot be read.
        let file = start.user.path().join("x.txt");
        std::fs::write(&file, "x").unwrap();
        let (scope, _, shown) = start.launch(vec![file]);
        assert!(shown.folders.is_empty() && scope.roots().is_empty());
        let broken = start.user.path().join("w.semola-workspace");
        std::fs::write(&broken, "{").unwrap();
        let (scope, _, shown) = start.launch(vec![broken.clone()]);
        assert!(shown.error.is_some() && scope.roots().is_empty());
        assert_eq!(start.remembered(), of(&a));
        let (scope, _, shown) = start.launch(vec![PathBuf::from(&b)]);
        assert_eq!(shown.folders, std::slice::from_ref(&b));
        assert_eq!(scope.roots().len(), 1);
        assert_eq!(start.remembered(), of(&b));
        std::fs::write(&broken, r#"{"folders": [{"path": "a"}]}"#).unwrap();
        start.launch(vec![broken, PathBuf::from(&b)]);
        let (scope, _, shown) = start.launch(vec![]);
        assert_eq!(shown.workspace.unwrap().folders.len(), 1);
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
    }

    #[test]
    fn the_setting_turns_it_off_and_the_project_is_still_remembered() {
        let start = Start::new("reopen-off");
        let a = start.folder("a");
        let settings = start.data.path().join("settings.json");
        std::fs::write(&settings, r#"{"workbench.reopenLastWorkspace": false}"#).unwrap();
        start.launch(vec![PathBuf::from(&a)]);
        let (scope, _, shown) = start.launch(vec![]);
        assert_eq!(shown, StartupWorkspace::default());
        assert!(scope.roots().is_empty());
        // On again, also with a value that is not one.
        for text in [r#"{"workbench.reopenLastWorkspace": "x"}"#, "{"] {
            std::fs::write(&settings, text).unwrap();
            assert_eq!(start.launch(vec![]).2.folders, std::slice::from_ref(&a));
        }
    }

    #[test]
    fn a_project_that_is_gone_is_told_and_comes_back_with_its_folder() {
        let start = Start::new("reopen-gone");
        let (a, b) = (start.folder("a"), start.folder("b"));
        start.launch(vec![PathBuf::from(&a), PathBuf::from(&b)]);
        std::fs::remove_dir(&a).unwrap();
        let (scope, _, shown) = start.launch(vec![]);
        assert_eq!(shown.folders, std::slice::from_ref(&b));
        assert_eq!(shown.missing, Some(vec![a.clone()]));
        assert_eq!(scope.roots(), [PathBuf::from(&b)]);
        std::fs::remove_dir(&b).unwrap();
        let (scope, _, shown) = start.launch(vec![]);
        assert_eq!(shown.error.unwrap().code, IpcErrorCode::NotFound);
        assert!(scope.roots().is_empty());
        start.folder("a");
        start.folder("b");
        assert_eq!(start.launch(vec![]).2.folders, [a, b]);
        // A damaged file: an empty start, no error.
        std::fs::write(start.data.path().join("recent.json"), "{").unwrap();
        assert_eq!(start.launch(vec![]).2, StartupWorkspace::default());
    }

    #[test]
    fn what_the_user_opened_first_wins_over_the_last_project() {
        let start = Start::new("reopen-late");
        let (a, b) = (start.folder("a"), start.folder("b"));
        start.launch(vec![PathBuf::from(&a)]);
        let data = start.data.path();
        let scope = Scope::new(data);
        let open = OpenProject::default();
        // The user is quicker than the drive of the last project.
        std::fs::copy(data.join("recent.json"), data.join("kept.json")).unwrap();
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        std::fs::copy(data.join("kept.json"), data.join("recent.json")).unwrap();
        let paths = StartupPaths::default();
        let shown = project_at_start(data, &scope, &open, &paths, StartupWorkspace::default());
        assert_eq!(shown, StartupWorkspace::default());
        assert_eq!(scope.roots(), [PathBuf::from(&b)]);
        // Nor does it say that the last project is gone.
        std::fs::remove_dir(&a).unwrap();
        let shown = project_at_start(data, &scope, &open, &paths, StartupWorkspace::default());
        assert_eq!(shown, StartupWorkspace::default());
    }

    #[test]
    fn a_save_that_ends_after_another_project_was_opened_does_not_bring_it_back() {
        let start = Start::new("reopen-save");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let data = start.data.path();
        let (scope, open, _) = start.launch(vec![PathBuf::from(&a)]);
        let of = |name: &str, folders: &[&String]| Project {
            file: Some(start.user.path().join(name).display().to_string()),
            folders: folders.iter().map(|f| f.to_string()).collect(),
        };
        let turn = open.turn();
        // A folder added meanwhile is still the same project.
        open.change(data, |project| project.add_folder(&b));
        open.saved(data, turn, of("w", &[&a, &b]));
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a, &b])));
        // What the file lists is remembered when it is written, not before.
        open.change(data, |project| project.remove_folder(&b));
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a, &b])));
        open.saved(data, open.turn(), of("w", &[&a]));
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a])));
        // A save of that file ends after Save As.
        let turn = open.turn();
        open.saved(data, turn, of("second", &[&a]));
        open.saved(data, turn, of("w", &[&a]));
        assert_eq!(start.remembered(), Remembered::Project(of("second", &[&a])));
        let turn = open.turn();
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        open.saved(data, turn, of("second", &[&a]));
        let now = Project {
            file: None,
            folders: vec![b],
        };
        assert_eq!(start.remembered(), Remembered::Project(now));
    }

    #[test]
    fn a_workspace_read_too_late_does_not_take_the_place_of_a_folder() {
        let start = Start::new("reopen-slow");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let data = start.data.path();
        let file = canonical(start.user.path())
            .unwrap()
            .join("w.semola-workspace");
        let text = r#"{"folders": [{"path": "a"}]}"#;
        std::fs::write(&file, text).unwrap();
        let read = semola_workspace::parse_workspace(&file, text).unwrap();
        let (scope, open, _) = start.launch(vec![]);
        let turn = open.begin();
        assert!(open.open(data, &scope, turn, &read));
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        assert!(scope.check_workspace(&file).is_ok());
        let turn = open.begin();
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        assert!(!open.open(data, &scope, turn, &read));
        assert_eq!(scope.roots(), [PathBuf::from(&b)]);
        assert_eq!(start.launch(vec![]).2.folders, [b]);
    }

    #[test]
    fn a_page_loaded_again_shows_the_open_project() {
        let start = Start::new("reopen-page");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let data = start.data.path();
        let (scope, open, _) = start.launch(vec![]);
        assert_eq!(
            project_shown_again(&scope, &open),
            StartupWorkspace::default()
        );
        replace_with_folder(data, &scope, &open, Path::new(&a)).unwrap();
        open.change(data, |project| project.add_folder(&b));
        scope.add_root(Path::new(&b)).unwrap();
        let shown = project_shown_again(&scope, &open);
        assert_eq!(shown.folders, [a.clone(), b.clone()]);
        assert_eq!(scope.roots().len(), 2);
        // Gone in the meantime: closed here too, and remembered for a later start.
        std::fs::remove_dir(&a).unwrap();
        std::fs::remove_dir(&b).unwrap();
        assert!(project_shown_again(&scope, &open).error.is_some());
        assert!(scope.roots().is_empty() && !open.lock().project.is_open());
        assert!(matches!(start.remembered(), Remembered::Project(_)));
    }
}
