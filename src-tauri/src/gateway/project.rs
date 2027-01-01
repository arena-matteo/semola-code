//! The open project (m1-layout-persistence, THINK decisions 9 to 15): what the commands opened and
//! closed, remembered in `recent.json` at every change and opened again at the next start.

use super::app::StartupWorkspace;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::jsonc::strip_jsonc;
use semola_core::scope::{canonical, place_of, Scope};
use semola_core::startup::StartupPaths;
use semola_core::{logging, Session};
use semola_workspace::recent::{
    find_project, of_the_user, project_written, read_ids, read_recent, write_recent, Project,
    Remembered,
};
use semola_workspace::renamed::{find_renamed, folder_id, FolderIds, RenamedFolder};
use semola_workspace::Workspace;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{Runtime, State, WebviewWindow};

/// The user's setting; anything but `false` opens the last project again.
pub const REOPEN_SETTING: &str = "workbench.reopenLastWorkspace";

/// What is open now (managed state).
#[derive(Default)]
pub struct OpenProject(Mutex<Open>);

#[derive(Default)]
struct Open {
    project: Project,
    /// The marks of its folders: see [`OpenProject::note_folders`].
    ids: FolderIds,
    /// Something was opened or closed since the start: the last project comes too late.
    touched: bool,
    /// Changes when another project takes the place of the open one, or it gets another file.
    turn: u64,
    /// How many times the user chose what to open.
    choices: u64,
    /// The last of them that could be followed: a workspace file chosen before it does not open.
    asked: u64,
    /// How many times the open file was asked to be read again: the last one counts.
    again: u64,
    /// By workspace file picked in its dialog and not opened yet: which choice it was.
    picked: HashMap<PathBuf, u64>,
    /// By workspace file: held while it is written, and while what was just read of it takes its
    /// place. A file that waits for a drive does not hold the others.
    files: HashMap<PathBuf, Arc<Mutex<()>>>,
    /// By workspace file: what the app last read from it or wrote in it. A file that holds something
    /// else has an edit that the app does not know: it is not written over.
    seen: HashMap<PathBuf, Seen>,
    /// How many times a file was read and held something else than before.
    reads: u64,
}

struct Seen {
    holds: Value,
    /// The [`Open::reads`] of when this came from the disk.
    read: u64,
}

impl Open {
    /// The folders the user chose since the project of `file` was as `was`.
    fn chosen_since(&self, was: &Project, file: &Option<String>) -> Vec<String> {
        if self.project.file != *file || was.file != *file {
            return Vec::new();
        }
        let now = self.project.folders.iter();
        now.filter(|f| !was.folders.contains(f)).cloned().collect()
    }

    fn next_choice(&mut self) -> u64 {
        self.choices += 1;
        self.choices
    }

    /// The choice `at` is followed: those made before it are not, any more.
    fn follow(&mut self, at: u64) {
        self.asked = self.asked.max(at);
    }

    fn is_current(&self, opening: Opening) -> bool {
        match opening {
            Opening::Choice(at) => at >= self.asked,
            Opening::Again { turn, again } => (turn, again) == (self.turn, self.again),
        }
    }

    fn has_read(&mut self, file: &Path, holds: &Value) {
        if self.seen.get(file).is_some_and(|seen| seen.holds == *holds) {
            return;
        }
        self.reads += 1;
        let (holds, read) = (holds.clone(), self.reads);
        self.seen.insert(file.into(), Seen { holds, read });
    }
}

/// When a save was asked: which project was open, and what had been read until then.
#[derive(Clone, Copy)]
pub struct Turn {
    turn: u64,
    reads: u64,
    /// Which choice it is, when it gives the project another file.
    at: u64,
}

/// A workspace file that is being opened, when it is read.
#[derive(Clone, Copy)]
pub enum Opening {
    /// The user chose it, unless by then a later choice was followed.
    Choice(u64),
    /// The open one is read after an edit, unless by then another project is open or it was asked
    /// again. It is not a choice: a file chosen before it opens all the same.
    Again { turn: u64, again: u64 },
}

impl OpenProject {
    fn lock(&self) -> MutexGuard<'_, Open> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The user asks for a workspace file now.
    pub fn begin(&self) -> Opening {
        let mut open = self.lock();
        let at = open.next_choice();
        open.follow(at);
        Opening::Choice(at)
    }

    /// The number of a choice, taken as soon as its dialog closes: what follows may wait for a drive,
    /// and only the order of the choices counts. It is followed when it can be opened.
    pub fn next_choice(&self) -> u64 {
        self.lock().next_choice()
    }

    /// The file picked at `at` was found, and may be opened now.
    pub fn picked(&self, file: &Path, at: u64) {
        let mut open = self.lock();
        open.follow(at);
        let last = open.picked.entry(file.into()).or_insert(at);
        *last = at.max(*last);
    }

    /// The opening of `file`: since its dialog, if it was picked there. `reload`: the open one is read
    /// again.
    pub fn opening(&self, file: &Path, reload: bool) -> Opening {
        let mut open = self.lock();
        if reload {
            open.again += 1;
            return Opening::Again {
                turn: open.turn,
                again: open.again,
            };
        }
        let picked = open.picked.remove(file);
        drop(open);
        picked.map_or_else(|| self.begin(), Opening::Choice)
    }

    fn is_current(&self, opening: Opening) -> bool {
        self.lock().is_current(opening)
    }

    /// What the app has just written in the file.
    fn has_written(&self, file: &Path, holds: Value) {
        let mut open = self.lock();
        let read = open.seen.get(file).map_or(0, |seen| seen.read);
        open.seen.insert(file.into(), Seen { holds, read });
    }

    /// Refuses to write over an edit that the app had not read when the save was asked, at `asked`
    /// (m1-page-limits): what it writes does not have it.
    fn check_seen(&self, file: &Path, asked: Turn) -> Result<(), IpcError> {
        let why = "the workspace file changed on the disk and was not read";
        let changed = || Err(IpcError::new(IpcErrorCode::Exists, why).with_path(file));
        let seen = match self.lock().seen.get(file) {
            None => return Ok(()),
            Some(seen) if seen.read > asked.reads => return changed(),
            Some(seen) => seen.holds.clone(),
        };
        let text = match std::fs::read_to_string(file) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(IpcError::from_io(&e, file)),
        };
        match serde_json::from_str::<Value>(&strip_jsonc(&text)) {
            Ok(now) if now == seen => Ok(()),
            _ => changed(),
        }
    }

    /// Which project is open, for a save that ends later: [`Self::save_file`].
    pub fn turn(&self) -> Turn {
        let mut open = self.lock();
        Turn {
            turn: open.turn,
            reads: open.reads,
            at: open.next_choice(),
        }
    }

    /// Changes the open project and remembers it, if it is another one. `change` must not touch
    /// the disk. A failure to write is logged only: the project is open all the same.
    pub fn change(&self, data_dir: &Path, change: impl FnOnce(&mut Project)) {
        Self::apply(self.lock(), data_dir, change);
    }

    /// A folder the user chose in its dialog, `at` [`Self::next_choice`], joins the project. A workspace file may open it from now
    /// on, also if it lists it already, or cannot be saved. Without a file, where only the window has
    /// it, a workspace file asked for before does not take its place.
    pub fn choose_folder(&self, data_dir: &Path, scope: &Scope, folder: &Path, at: u64) {
        let path = folder.display().to_string();
        let mut open = self.lock();
        if open.project.file.is_none() && !open.project.folders.contains(&path) {
            open.follow(at);
        }
        Self::apply(open, data_dir, |project| match &project.file {
            None => project.add_folder(&path),
            Some(file) => {
                scope.add_listed(Path::new(file), [folder.to_path_buf()]);
                if !project.folders.contains(&path) {
                    project.folders.push(path);
                }
            }
        });
    }

    /// As [`Self::change`], when another project, chosen `at` [`Self::next_choice`], takes the place of
    /// the open one. Returns its [`Open::turn`].
    pub fn replace(&self, data_dir: &Path, at: u64, change: impl FnOnce(&mut Project)) -> u64 {
        let mut open = self.lock();
        open.follow(at);
        open.turn += 1;
        let turn = open.turn;
        Self::apply(open, data_dir, change);
        turn
    }

    /// The answer about a folder that took the place of the open project at `turn`: None when by now
    /// another one is open, and the window shows that one. Its drive may be slow to give the mark.
    fn folder_answer(&self, data_dir: &Path, turn: u64, path: String) -> Option<String> {
        self.note_folders(data_dir, std::slice::from_ref(&path));
        (self.lock().turn == turn).then_some(path)
    }

    /// Opens a workspace file in the place of the open project; None, and nothing changes, if it came
    /// too late. Its folders may be on a slow drive: if the file is written while they are looked
    /// for, it is read again.
    pub fn open_file(
        &self,
        data_dir: &Path,
        scope: &Scope,
        opening: Opening,
        file: &Path,
        mut read: impl FnMut() -> Result<Workspace, IpcError>,
        mut text: impl FnMut() -> Result<String, IpcError>,
    ) -> Result<Option<Workspace>, IpcError> {
        let one = self.lock().files.entry(file.into()).or_default().clone();
        let mut before = text()?;
        while self.is_current(opening) {
            let was = self.lock().project.clone();
            let workspace = read()?;
            // Its drive may be slow: asked before anything is held.
            let mut remembered = workspace.remembered(&scope.listed(Path::new(&workspace.path)));
            let _writing = one.lock().unwrap_or_else(|e| e.into_inner());
            let now = text()?;
            if now != before {
                before = now;
                continue;
            }
            let mut open = self.lock();
            if !open.is_current(opening) {
                break;
            }
            // Read again after an edit it is the same project, also for a Save As that is ending.
            if open.project.file.as_ref() != Some(&workspace.path) {
                // The window asked for it before it knew that another project is open.
                if matches!(opening, Opening::Again { .. }) {
                    break;
                }
                open.turn += 1;
            }
            // Nor is a folder forgotten that the user chose while the file was read.
            let chosen = open.chosen_since(&was, &remembered.file);
            remembered.folders.extend(chosen);
            scope.clear_roots();
            workspace.grant(scope);
            open.has_read(file, &workspace.raw);
            Self::apply(open, data_dir, |project| *project = remembered);
            return Ok(Some(workspace));
        }
        Ok(None)
    }

    /// Writes a workspace file, one save at a time, and remembers what it lists now. Another file
    /// than the open one is a Save As of the project of `turn`; it changes nothing here if by now
    /// another project is open, or that one was saved elsewhere: this save ended late.
    pub fn save_file(
        &self,
        data_dir: &Path,
        turn: Turn,
        file: &Path,
        write: impl FnOnce() -> Result<Project, IpcError>,
    ) -> Result<(), IpcError> {
        // Before anything that waits: what the user chooses from now on stays.
        let was = self.lock().project.clone();
        let one = self.lock().files.entry(file.into()).or_default().clone();
        let _writing = one.lock().unwrap_or_else(|e| e.into_inner());
        let mut saved = write()?;
        let mut open = self.lock();
        let chosen = open.chosen_since(&was, &saved.file);
        let new = |folder: &String| !saved.folders.contains(folder);
        let chosen: Vec<_> = chosen.into_iter().filter(new).collect();
        saved.folders.extend(chosen);
        if open.project.file != saved.file {
            if open.turn != turn.turn {
                return Ok(());
            }
            open.follow(turn.at);
            open.turn += 1;
        }
        Self::apply(open, data_dir, |project| *project = saved);
        Ok(())
    }

    /// Nothing is open, as in the window of a page loaded again. What was open stays in
    /// `recent.json`, for the next start.
    pub fn start_over(&self, scope: &Scope) {
        let mut open = self.lock();
        let now = open.next_choice();
        open.follow(now);
        open.turn += 1;
        open.touched = true;
        open.project = Project::default();
        open.ids.clear();
        scope.clear_roots();
    }

    fn apply(mut open: MutexGuard<'_, Open>, data_dir: &Path, change: impl FnOnce(&mut Project)) {
        open.touched = true;
        let before = open.project.clone();
        change(&mut open.project);
        if open.project != before {
            let Open { project, ids, .. } = &mut *open;
            ids.retain(|path, _| project.file.is_none() && project.folders.contains(path));
            Self::write(&open, data_dir);
        }
    }

    fn write(open: &Open, data_dir: &Path) {
        if let Err(e) = write_recent(data_dir, &open.project, &open.ids) {
            warn("workspace.remember", &json!({ "error": e.code }));
        }
    }

    /// Remembers the marks of folders just opened, by which one is found again when only its name
    /// changed. The disk is asked with nothing locked, and only for these: another may be on a
    /// drive that does not answer.
    pub fn note_folders(&self, data_dir: &Path, opened: &[String]) {
        let found: Vec<_> = opened
            .iter()
            .filter_map(|path| folder_id(Path::new(path)).map(|id| (path.clone(), id)))
            .collect();
        let mut open = self.lock();
        let before = open.ids.clone();
        for (path, id) in found {
            if open.project.file.is_none() && open.project.folders.contains(&path) {
                open.ids.insert(path, id);
            }
        }
        if open.ids != before {
            Self::write(&open, data_dir);
        }
    }

    /// Follows the project's folders that only got another name on the disk, and says which. Not
    /// those of a workspace file: its list is the user's, and is not written over by itself.
    pub fn follow_renamed(&self, data_dir: &Path, scope: &Scope) -> Vec<RenamedFolder> {
        let (turn, folders, ids) = {
            let open = self.lock();
            if open.project.file.is_some() {
                return Vec::new();
            }
            (open.turn, open.project.folders.clone(), open.ids.clone())
        };
        let mut found = Vec::new();
        let mut present = Vec::new();
        for from in folders {
            // One that is there may have been deleted and made again since it was opened.
            let now = folder_id(Path::new(&from));
            present.extend(now.clone().map(|id| (from.clone(), id)));
            let Some(id) = now.or_else(|| ids.get(&from).cloned()) else {
                continue;
            };
            if let Some(to) = find_renamed(Path::new(&from), &id) {
                found.push((from, to, id));
            }
        }
        let mut open = self.lock();
        // Meanwhile another project was opened, or this one was saved to a file.
        if open.turn != turn {
            return Vec::new();
        }
        let before = open.ids.clone();
        for (path, id) in present {
            if open.project.folders.contains(&path) {
                open.ids.insert(path, id);
            }
        }
        let mut followed = Vec::new();
        for (from, place, id) in found {
            let to = place.display().to_string();
            if open.project.folders.contains(&to) {
                continue;
            }
            // It may have been removed meanwhile.
            let Some(folder) = open.project.folders.iter_mut().find(|f| **f == from) else {
                continue;
            };
            folder.clone_from(&to);
            scope.rename_root(Path::new(&from), place);
            open.ids.remove(&from);
            open.ids.insert(to.clone(), id);
            followed.push(RenamedFolder { from, to });
        }
        if open.ids != before {
            Self::write(&open, data_dir);
        }
        followed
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
            if let Some(workspace) = &named.workspace {
                let file = Path::new(&workspace.path);
                open.lock().has_read(file, &workspace.raw);
            }
            // Before all that the user chooses in the window.
            open.replace(data_dir, 0, |project| {
                if let Some(workspace) = &named.workspace {
                    // The disk was asked when the file was chosen: the user may already be acting.
                    let listed = scope.listed(Path::new(&workspace.path));
                    *project = Project {
                        file: Some(workspace.path.clone()),
                        folders: listed.iter().map(|f| f.display().to_string()).collect(),
                    };
                }
                for folder in &named.folders {
                    project.add_folder(folder);
                }
            });
            open.note_folders(data_dir, &named.folders);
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
    let ids = read_ids(data_dir);
    let found = match find_project(&project, &ids) {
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
        if let Some(workspace) = &found.workspace {
            now.has_read(Path::new(&workspace.path), &workspace.raw);
        }
        now.project = found.project.clone();
        now.ids = found.ids.clone();
        // A folder came back under another name, or has a mark only now.
        if found.project.file.is_none() && (&now.project, &now.ids) != (&project, &ids) {
            OpenProject::write(&now, data_dir);
        }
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
    StartupWorkspace {
        workspace: found.workspace,
        error: None,
        folders: found.folders,
        missing: Some(found.missing).filter(|m| !m.is_empty()),
    }
}

/// Opens a workspace file the user chose; None if it came too late (see [`OpenProject::open_file`]).
pub fn open_workspace_file(
    data_dir: &Path,
    scope: &Scope,
    open: &OpenProject,
    opening: Opening,
    path: &Path,
) -> Result<Option<Workspace>, IpcError> {
    let file = scope.check_workspace(path)?;
    let text = || std::fs::read_to_string(&file).map_err(|e| IpcError::from_io(&e, &file));
    // Read first, so a broken file leaves the current folders alone.
    let read = || {
        let workspace = semola_workspace::parse_workspace(&file, &text()?)?;
        workspace.check_listed(scope)?;
        Ok(workspace)
    };
    open.open_file(data_dir, scope, opening, &file, read, text)
}

/// What is remembered of a workspace file just written with `json`, and the folders it may open now:
/// those that were open (`roots`) or that it could open `before`. A missing folder of someone else is
/// only kept in the file.
fn written_with(
    file: &Path,
    json: &Value,
    roots: &[PathBuf],
    before: &[PathBuf],
) -> (Project, Vec<PathBuf>) {
    let mut saved = project_written(file, json);
    let folders = saved.folders.iter().map(PathBuf::from);
    saved.folders = of_the_user(folders, &[roots, before].concat());
    let listed = saved.folders.iter().map(PathBuf::from).collect();
    (saved, listed)
}

/// The folders the file on the disk lists and `json` does not.
fn folders_removed(file: &Path, json: &Value) -> Vec<PathBuf> {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let old = serde_json::from_str(&strip_jsonc(&text)).unwrap_or_default();
    let places = |json: &Value| -> Vec<PathBuf> {
        let folders = project_written(file, json).folders;
        folders.iter().map(|f| place_of(Path::new(f))).collect()
    };
    let stay = places(json);
    let mut listed = places(&old);
    listed.retain(|folder| !stay.contains(folder));
    listed
}

/// Writes a workspace file the user chose; returns its path as the disk gives it.
pub fn save_workspace_file(
    data_dir: &Path,
    scope: &Scope,
    open: &OpenProject,
    turn: Turn,
    path: &Path,
    json: &Value,
) -> Result<String, IpcError> {
    let listed_before = scope.listed(path);
    let mut file = scope.check_workspace(path)?;
    open.save_file(data_dir, turn, &file.clone(), || {
        // Chosen in the dialog, the user confirmed to replace it.
        let chosen = scope.take_target(&file);
        let check = || {
            if chosen {
                Ok(())
            } else {
                open.check_seen(&file, turn)
            }
        };
        // Asked before the write: a folder removed while it lasts is in the file all the same.
        let roots = scope.roots();
        let removed = folders_removed(&file, json);
        let holds = semola_workspace::write_workspace_if(scope, &file, json, check)?;
        let mut before = scope.listed(&file);
        before.retain(|folder| !removed.contains(folder));
        // Now that it exists, the disk may write its name in another form.
        if let Ok(written) = std::fs::canonicalize(&file) {
            file = written;
        }
        let (saved, listed) = written_with(&file, json, &roots, &before);
        let gone = [listed_before.as_slice(), &removed].concat();
        scope.set_listed_since(&file, &gone, listed);
        open.has_written(&file, holds);
        Ok(saved)
    })?;
    Ok(file.display().to_string())
}

/// Puts a folder in the place of the open project; returns its canonical path, or None if by now
/// another project is open. When it cannot be opened, the present project stays.
pub fn replace_with_folder_at(
    data_dir: &Path,
    scope: &Scope,
    open: &OpenProject,
    folder: &Path,
    at: u64,
) -> Result<Option<String>, IpcError> {
    let root = canonical(folder)?;
    let meta = std::fs::metadata(&root).map_err(|e| IpcError::from_io(&e, &root))?;
    if !meta.is_dir() {
        return Err(IpcError::new(IpcErrorCode::InvalidName, "not a folder").with_path(&root));
    }
    let path = root.display().to_string();
    let turn = open.replace(data_dir, at, |project| {
        scope.clear_roots();
        scope.add_resolved_root(root);
        *project = Project::default();
        project.add_folder(&path);
    });
    Ok(open.folder_answer(data_dir, turn, path))
}

/// Shows the folder dialog; the picked folder takes the place of the open project and is returned
/// canonical, or null if cancelled or if a workspace file chosen after it is open (`explorer.root`).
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
    let at = open.next_choice();
    let path = replace_with_folder_at(&state.data_dir.path, &state.scope, &open, &picked, at)?;
    logging::log_event(
        "explorer.root",
        json!({"action": "open", "path": path, "source": "dialog"}),
    );
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use semola_core::startup::sort_startup_paths;

    fn replace_with_folder(
        data: &Path,
        scope: &Scope,
        open: &OpenProject,
        folder: &Path,
    ) -> Result<Option<String>, IpcError> {
        replace_with_folder_at(data, scope, open, folder, open.next_choice())
    }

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
        let save = |turn, project: Project| {
            let file = PathBuf::from(project.file.clone().unwrap());
            open.save_file(data, turn, &file, || Ok(project)).unwrap()
        };
        let turn = open.turn();
        // A folder added meanwhile is still the same project.
        open.change(data, |project| project.add_folder(&b));
        save(turn, of("w", &[&a, &b]));
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a, &b])));
        // What the file lists is remembered when it is written, not before, nor if it is not.
        open.change(data, |project| project.remove_folder(&b));
        let failed = || Err(IpcError::new(IpcErrorCode::PermissionDenied, "x"));
        assert!(open
            .save_file(data, open.turn(), Path::new("w"), failed)
            .is_err());
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a, &b])));
        save(open.turn(), of("w", &[&a]));
        assert_eq!(start.remembered(), Remembered::Project(of("w", &[&a])));
        // A save of that file ends after Save As.
        let turn = open.turn();
        save(turn, of("second", &[&a]));
        save(turn, of("w", &[&a]));
        assert_eq!(start.remembered(), Remembered::Project(of("second", &[&a])));
        let turn = open.turn();
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        save(turn, of("second", &[&a]));
        let now = Project {
            file: None,
            folders: vec![b],
        };
        assert_eq!(start.remembered(), Remembered::Project(now));
    }

    /// A workspace file with folder `a`, and what [`OpenProject::open_file`] does with it when
    /// `meanwhile` happens while its folders are looked for the first time.
    fn open_slowly(
        start: &Start,
        scope: &Scope,
        open: &OpenProject,
        meanwhile: impl FnOnce(&Path),
    ) -> Result<Option<Workspace>, IpcError> {
        let file = canonical(&start.user.path().join("w.semola-workspace")).unwrap();
        std::fs::write(&file, r#"{"folders": [{"path": "a"}]}"#).unwrap();
        let text = || Ok(std::fs::read_to_string(&file).unwrap());
        let mut meanwhile = Some(meanwhile);
        let read = || {
            let read = semola_workspace::parse_workspace(&file, &text()?);
            if let Some(act) = meanwhile.take() {
                act(&file);
            }
            read
        };
        open.open_file(start.data.path(), scope, open.begin(), &file, read, text)
    }

    #[test]
    fn of_two_openings_the_last_asked_wins() {
        let start = Start::new("reopen-slow");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let data = start.data.path();
        let (scope, open, _) = start.launch(vec![]);
        let opened = open_slowly(&start, &scope, &open, |file| assert!(file.exists()));
        assert_eq!(opened.unwrap().unwrap().folders[0].path, a);
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        // The same file asked for again: the first answer is not needed any more.
        let second = open_slowly(&start, &scope, &open, |_| {
            let again = open_slowly(&start, &scope, &open, |_| ()).unwrap();
            assert!(again.is_some());
        });
        assert_eq!(second.unwrap(), None);
        // Also when the first one is ready before: it does not open, and the second does.
        let file = start.user.path().join("w.semola-workspace");
        let (first, second) = (open.begin(), open.begin());
        let ready = |asked| open_workspace_file(data, &scope, &open, asked, &file).unwrap();
        assert_eq!(ready(first), None);
        assert!(ready(second).is_some());
        // A folder opened meanwhile stays.
        let late = open_slowly(&start, &scope, &open, |_| {
            replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        });
        assert_eq!(late.unwrap(), None);
        assert_eq!(scope.roots(), [PathBuf::from(&b)]);
        assert_eq!(start.launch(vec![]).2.folders, [b]);
    }

    #[test]
    fn a_file_written_while_its_folders_are_looked_for_is_read_again() {
        let start = Start::new("reopen-written");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let (scope, open, _) = start.launch(vec![]);
        let text = r#"{"folders": [{"path": "a"}, {"path": "b"}]}"#;
        let opened = open_slowly(&start, &scope, &open, |file| {
            let write = || {
                std::fs::write(file, text).unwrap();
                let json = serde_json::from_str(text).unwrap();
                Ok(project_written(file, &json))
            };
            let now = open.turn();
            let other = Turn {
                turn: now.turn + 1,
                ..now
            };
            open.save_file(start.data.path(), other, file, write)
                .unwrap();
        });
        assert_eq!(opened.unwrap().unwrap().folders.len(), 2);
        assert_eq!(scope.roots(), [PathBuf::from(&a), PathBuf::from(&b)]);
        assert_eq!(start.launch(vec![]).2.workspace.unwrap().folders.len(), 2);
    }

    #[test]
    fn a_save_that_waits_for_a_drive_does_not_hold_another_file() {
        let start = Start::new("reopen-held");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let (scope, open, _) = start.launch(vec![PathBuf::from(&b)]);
        let (held, waiting) = std::sync::mpsc::channel();
        let (done, end) = std::sync::mpsc::channel::<()>();
        std::thread::scope(|threads| {
            let (open, data) = (&open, start.data.path());
            let turn = open.turn();
            threads.spawn(move || {
                let slow = Path::new("slow");
                let write = || {
                    held.send(()).unwrap();
                    // Ends when the other file is open, or its opening failed.
                    let _ = end.recv_timeout(std::time::Duration::from_secs(5));
                    Ok(project_written(slow, &json!({})))
                };
                open.save_file(data, turn, slow, write).unwrap();
            });
            waiting.recv().unwrap();
            let before = std::time::Instant::now();
            assert!(open_slowly(&start, &scope, open, |_| ()).unwrap().is_some());
            assert!(
                before.elapsed().as_secs() < 4,
                "it waited for the other file"
            );
            drop(done);
        });
        // And that save, which ends late, does not take its place.
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        assert!(start.launch(vec![]).2.workspace.is_some());
    }

    #[test]
    fn a_wrong_file_chosen_during_a_slow_start_does_not_stop_the_last_project() {
        let start = Start::new("reopen-wrong");
        let a = start.folder("a");
        start.launch(vec![PathBuf::from(&a)]);
        let data = start.data.path();
        let scope = Scope::new(data);
        let (open, paths) = (OpenProject::default(), sort_startup_paths(vec![]));
        let wrong = || Err(IpcError::new(IpcErrorCode::Io, "x"));
        let opened = open.open_file(data, &scope, open.begin(), Path::new("w"), wrong, || {
            Ok("{".into())
        });
        assert!(opened.is_err());
        // Another one is still being read when the last project comes: it opens after it.
        let asked = open.begin();
        let shown = project_at_start(data, &scope, &open, &paths, StartupWorkspace::default());
        assert_eq!(shown.folders, std::slice::from_ref(&a));
        assert!(open.is_current(asked));
    }

    #[test]
    fn the_last_workspace_picked_opens_also_when_an_earlier_one_waited_for_its_folders() {
        let start = Start::new("picked");
        let data = start.data.path();
        let (last, z) = (start.folder("last"), start.folder("z"));
        start.launch(vec![PathBuf::from(&last)]);
        let (scope, open) = (Scope::new(data), OpenProject::default());
        let [a, b] = ["a", "b"].map(|name| {
            let file = start
                .user
                .path()
                .join(name)
                .with_extension("semola-workspace");
            std::fs::write(&file, r#"{"folders": []}"#).unwrap();
            let file = canonical(&file).unwrap();
            scope.choose_workspace(&file);
            file
        });
        let opens = |file: &Path| {
            let opening = open.opening(file, false);
            let opened = open_workspace_file(data, &scope, &open, opening, file);
            opened.unwrap().is_some()
        };
        // Picked while the last project is still looked for: it comes first, and the file opens.
        let first = open.next_choice();
        let paths = sort_startup_paths(vec![]);
        let shown = project_at_start(data, &scope, &open, &paths, StartupWorkspace::default());
        assert_eq!(shown.folders, [last]);
        open.picked(&a, first);
        assert!(opens(&a));
        // A second one is picked while the first waits, and is given first.
        let (first, second) = (open.next_choice(), open.next_choice());
        open.picked(&b, second);
        let opening = open.opening(&b, false);
        open.picked(&a, first);
        assert!(!opens(&a));
        assert!(open_workspace_file(data, &scope, &open, opening, &b)
            .unwrap()
            .is_some());
        // The same file picked twice: the later time counts.
        let (first, second) = (open.next_choice(), open.next_choice());
        open.picked(&a, second);
        open.picked(&a, first);
        assert!(opens(&a));
        // A reading of the open file does not use up what was picked.
        open.picked(&b, open.next_choice());
        let again = open.opening(&b, true);
        assert!(open.lock().picked.contains_key(&b));
        // Nor does it stop it, and the open file is read until the other one opens.
        assert!(open.is_current(again) && opens(&b) && !open.is_current(again));
        // What was chosen before and is ready after: a folder, a Save As.
        let (at, turn, later) = (open.next_choice(), open.turn(), open.next_choice());
        replace_with_folder_at(data, &scope, &open, Path::new(&z), at).unwrap();
        let now = Turn {
            turn: open.turn().turn,
            ..turn
        };
        let written = || Ok(project_written(&b, &json!({ "folders": [] })));
        open.save_file(data, now, &b, written).unwrap();
        open.picked(&a, later);
        assert!(opens(&a));
        // The window is not told of the folder when the file opened before it was answered.
        let folder = |project: &mut Project| *project = Project::default();
        let turn = open.replace(data, open.next_choice(), folder);
        assert_eq!(open.folder_answer(data, turn, z.clone()), Some(z.clone()));
        open.picked(&a, open.next_choice());
        assert!(opens(&a));
        assert_eq!(open.folder_answer(data, turn, z.clone()), None);
        // Nor does a file come back that the window wanted to read again before it knew.
        let again = |file: &Path| {
            let opening = open.opening(file, true);
            let opened = open_workspace_file(data, &scope, &open, opening, file);
            opened.unwrap().is_some()
        };
        assert!(!again(&b) && again(&a));
        // Chosen after, they stay.
        for save in [false, true] {
            let first = open.next_choice();
            if save {
                open.save_file(data, open.turn(), &b, written).unwrap();
            } else {
                let at = open.next_choice();
                replace_with_folder_at(data, &scope, &open, Path::new(&z), at).unwrap();
            }
            open.picked(&a, first);
            assert!(!opens(&a), "{save}");
        }
        // A folder added to a project without a file stays.
        open.start_over(&scope);
        let first = open.next_choice();
        open.choose_folder(data, &scope, Path::new(&z), open.next_choice());
        open.picked(&a, first);
        assert!(!opens(&a));
        assert_eq!(open.lock().project.folders, std::slice::from_ref(&z));
        // Also when it waited for its drive; but a file picked after it opens, and so does one picked
        // before a folder that could not be opened.
        open.start_over(&scope);
        let (at, later) = (open.next_choice(), open.next_choice());
        open.choose_folder(data, &scope, Path::new(&z), at);
        open.picked(&a, later);
        open.next_choice();
        assert!(opens(&a));
    }

    #[test]
    fn a_page_loaded_again_starts_with_nothing_open() {
        let start = Start::new("reopen-page");
        let (a, b) = (start.folder("a"), start.folder("b"));
        let data = start.data.path();
        let (scope, open, _) = start.launch(vec![PathBuf::from(&a)]);
        let asked = open.begin();
        open.start_over(&scope);
        assert!(scope.roots().is_empty() && !open.is_current(asked));
        // Still the last project, until another one is opened: only what the window shows.
        assert_eq!(start.launch(vec![]).2.folders, [a]);
        open.change(data, |project| project.add_folder(&b));
        assert_eq!(start.launch(vec![]).2.folders, [b]);
    }

    #[test]
    fn a_folder_renamed_on_the_disk_is_followed() {
        let start = Start::new("follow");
        let data = start.data.path();
        let (a, b) = (start.folder("a"), start.folder("b"));
        let (scope, open, _) = start.launch(vec![PathBuf::from(&a), PathBuf::from(&b)]);
        assert!(open.follow_renamed(data, &scope).is_empty());
        let named = |name: &str| Path::new(&a).with_file_name(name).display().to_string();
        let (c, d) = (named("c"), named("d"));
        std::fs::rename(&a, &c).unwrap();
        let renamed = |from: &String, to: &String| {
            let (from, to) = (from.clone(), to.clone());
            vec![RenamedFolder { from, to }]
        };
        assert_eq!(open.follow_renamed(data, &scope), renamed(&a, &c));
        let folders = |list: &[&String]| {
            Remembered::Project(Project {
                file: None,
                folders: list.iter().map(|f| f.to_string()).collect(),
            })
        };
        assert_eq!(start.remembered(), folders(&[&c, &b]));
        assert!(scope.check(&Path::new(&c).join("x")).is_ok());
        assert!(scope.check(&Path::new(&a).join("x")).is_err());
        assert!(open.follow_renamed(data, &scope).is_empty());
        // Deleted and made again, then renamed.
        std::fs::remove_dir(&c).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(60));
        std::fs::create_dir(&c).unwrap();
        assert!(open.follow_renamed(data, &scope).is_empty());
        // While the app is closed; then again, in the new session.
        std::fs::rename(&c, &d).unwrap();
        let (scope, open, shown) = start.launch(vec![]);
        assert_eq!(
            (shown.folders, shown.missing),
            (vec![d.clone(), b.clone()], None)
        );
        assert_eq!(start.remembered(), folders(&[&d, &b]));
        std::fs::rename(&d, &a).unwrap();
        assert_eq!(open.follow_renamed(data, &scope), renamed(&d, &a));
    }

    #[test]
    fn a_workspace_file_is_not_written_over_for_a_renamed_folder() {
        let start = Start::new("follow-file");
        let data = start.data.path();
        let a = start.folder("a");
        let file = start.user.path().join("w.semola-workspace");
        let text = r#"{"folders": [{"path": "a"}]} // mine"#;
        std::fs::write(&file, text).unwrap();
        // The folder is also named by itself.
        let (scope, open, _) = start.launch(vec![file.clone(), PathBuf::from(&a)]);
        assert!(read_ids(data).is_empty());
        std::fs::rename(&a, Path::new(&a).with_file_name("c")).unwrap();
        assert!(open.follow_renamed(data, &scope).is_empty());
        let (scope, open, shown) = start.launch(vec![]);
        assert!(!shown.workspace.unwrap().folders[0].exists);
        assert!(open.follow_renamed(data, &scope).is_empty());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
        assert!(read_ids(data).is_empty());
    }

    #[test]
    fn a_missing_folder_keeps_its_mark_and_a_start_as_before_writes_nothing() {
        let start = Start::new("follow-missing");
        let data = start.data.path();
        let (a, b) = (start.folder("a"), start.folder("b"));
        start.launch(vec![PathBuf::from(&a), PathBuf::from(&b)]);
        let ids = read_ids(data);
        assert_eq!(ids.len(), 2);
        // Moved elsewhere for a while, as a drive that is not there.
        let away = PathBuf::from(start.folder("away")).join("a");
        std::fs::rename(&a, &away).unwrap();
        let recent = data.join("recent.json");
        let written = || std::fs::metadata(&recent).unwrap().modified().unwrap();
        let before = (std::fs::read(&recent).unwrap(), written());
        std::thread::sleep(std::time::Duration::from_millis(60));
        let (_, _, shown) = start.launch(vec![]);
        assert_eq!(shown.missing, Some(vec![a.clone()]));
        assert_eq!((std::fs::read(&recent).unwrap(), written()), before);
        // A file of before has no marks: they are noted at the start.
        std::fs::rename(&away, &a).unwrap();
        let project = Project {
            file: None,
            folders: vec![a, b],
        };
        write_recent(data, &project, &FolderIds::new()).unwrap();
        start.launch(vec![]);
        assert_eq!(read_ids(data), ids);
    }

    #[test]
    fn a_workspace_file_that_changed_opens_only_the_folders_of_the_user() {
        let start = Start::new("reopen-listed");
        let data = start.data.path();
        let [a, b, c] = ["a", "b", "c"].map(|name| start.folder(name));
        let file = start.user.path().join("w.semola-workspace");
        let list = |names: &[&str]| {
            let folders: Vec<_> = names.iter().map(|n| json!({ "path": n })).collect();
            json!({ "folders": folders })
        };
        let write = |names: &[&str]| std::fs::write(&file, list(names).to_string()).unwrap();
        write(&["a", "gone"]);
        let (scope, open, shown) = start.launch(vec![file.clone()]);
        assert_eq!(shown.workspace.unwrap().folders.len(), 2);
        let read = || open_workspace_file(data, &scope, &open, open.begin(), &file);
        let refused = |name: &str| {
            let (roots, before) = (scope.roots(), start.remembered());
            let error = read().unwrap_err();
            assert_eq!(error.code, IpcErrorCode::OutOfScope);
            assert!(error.path.unwrap().ends_with(name));
            assert_eq!((scope.roots(), start.remembered()), (roots, before));
        };
        // Written in the file afterwards: a folder, or the parent of all.
        for name in ["b", ".."] {
            write(&["a", name]);
            let shown = canonical(&start.user.path().join(name)).unwrap();
            refused(&shown.display().to_string());
        }
        // One that is not there is shown and not remembered; once there, it is refused.
        write(&["a", "gone", "later"]);
        let remembered = start.remembered();
        assert_eq!(read().unwrap().unwrap().folders.len(), 3);
        assert_eq!(start.remembered(), remembered);
        let later = start.folder("later");
        refused("later");
        std::fs::remove_dir(&later).unwrap();
        // Without one, in another order, and with the missing one that came back.
        write(&["gone", "a"]);
        assert!(read().unwrap().is_some());
        assert_eq!(scope.roots(), [PathBuf::from(&a)]);
        let gone = start.folder("gone");
        assert!(read().unwrap().is_some());
        assert_eq!(scope.roots(), [PathBuf::from(&gone), PathBuf::from(&a)]);
        // Added with the folder dialog, then saved: it is the user's, also after the next start.
        scope.add_root(Path::new(&b)).unwrap();
        let save = |names: &[&str]| {
            save_workspace_file(data, &scope, &open, open.turn(), &file, &list(names))
        };
        save(&[&a, &b]).unwrap();
        scope.remove_root(Path::new(&b));
        assert!(read().unwrap().is_some());
        assert_eq!(scope.roots(), [PathBuf::from(&a), PathBuf::from(&b)]);
        assert!(start.launch(vec![]).2.error.is_none());
        // A missing folder that someone wrote in the file is kept by a save, and never opens.
        write(&["a", "b", "later"]);
        let later = Path::new(&a).with_file_name("later").display().to_string();
        read().unwrap();
        save(&[&a, &b, &later]).unwrap();
        start.folder("later");
        refused("later");
        assert_eq!(
            start.launch(vec![]).2.error.unwrap().code,
            IpcErrorCode::OutOfScope
        );
        // A folder open now, or that was removed from the file, is not this file's.
        write(&["a"]);
        scope.choose_workspace(&canonical(&file).unwrap());
        replace_with_folder(data, &scope, &open, Path::new(&b)).unwrap();
        write(&["a", "b"]);
        refused("b");
        write(&["a"]);
        read().unwrap();
        save(&[]).unwrap();
        write(&["a"]);
        refused("a");
        // The user chooses the file again.
        write(&["c"]);
        refused("c");
        scope.choose_workspace(&canonical(&file).unwrap());
        assert!(read().unwrap().is_some());
        assert_eq!(scope.roots(), [PathBuf::from(&c)]);
    }

    #[test]
    fn a_folder_chosen_while_a_save_waits_keeps_its_permission() {
        let start = Start::new("save-waits");
        let data = start.data.path();
        let z = PathBuf::from(start.folder("z"));
        let file = start.user.path().join("w.semola-workspace");
        std::fs::write(&file, r#"{"folders": []}"#).unwrap();
        let file = canonical(&file).unwrap();
        let (scope, open, _) = start.launch(vec![file.clone()]);
        let one = open.lock().files.entry(file.clone()).or_default().clone();
        let held = one.lock().unwrap();
        let turn = open.turn();
        std::thread::scope(|threads| {
            let save = || {
                let none = json!({ "folders": [] });
                save_workspace_file(data, &scope, &open, turn, &file, &none)
            };
            let saving = threads.spawn(save);
            // Until it waits for the file: it holds it with this test and the map.
            while Arc::strong_count(&one) < 3 {
                std::thread::yield_now();
            }
            open.choose_folder(data, &scope, &z, open.next_choice());
            drop(held);
            saving.join().unwrap().unwrap();
        });
        assert_eq!(scope.listed(&file), std::slice::from_ref(&z));
        let Remembered::Project(last) = start.remembered() else {
            panic!("nothing is remembered");
        };
        assert_eq!(last.folders, [z.display().to_string()]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_takes_the_place_of_a_missing_folder_never_opens() {
        let start = Start::new("reopen-slash");
        let data = start.data.path();
        let private = start.folder("private");
        let file = start.user.path().join("w.semola-workspace");
        for written in ["gen", "gen/", "./gen//"] {
            let text = json!({ "folders": [{ "path": written }] }).to_string();
            std::fs::write(&file, text).unwrap();
            let (scope, open, _) = start.launch(vec![file.clone()]);
            let read = || open_workspace_file(data, &scope, &open, open.begin(), &file);
            read().unwrap();
            let link = start.user.path().join("gen");
            std::os::unix::fs::symlink(&private, &link).unwrap();
            assert_eq!(
                read().unwrap_err().code,
                IpcErrorCode::OutOfScope,
                "{written}"
            );
            let (scope, _, shown) = start.launch(vec![]);
            assert!(
                shown.error.is_some() && scope.roots().is_empty(),
                "{written}"
            );
            // As an earlier version may have remembered it.
            let slash = format!("{}/", link.display());
            assert!(semola_workspace::recent::same_place(&slash).is_err());
            std::fs::remove_file(link).unwrap();
        }
    }

    /// A folder goes away and comes back, with a reload, a save and two starts without it, for each
    /// way to write it in the file.
    fn goes_away_and_comes_back(start: &Start, written: &str, x: &str) {
        let data = start.data.path();
        let w = start.folder("w");
        let file = Path::new(&w).join("p.semola-workspace");
        let text = json!({ "folders": [{ "path": "." }, { "path": written }] }).to_string();
        std::fs::write(&file, &text).unwrap();
        let (scope, open, _) = start.launch(vec![file.clone()]);
        let remembered = start.remembered();
        let cycle = |scope: &Scope, open: &OpenProject| {
            let read = open_workspace_file(data, scope, open, open.begin(), &file).unwrap();
            let shown = read.unwrap().folders;
            assert!(!shown[1].exists, "{written}");
            let list = json!({ "folders": [{ "path": w }, { "path": shown[1].path }] });
            save_workspace_file(data, scope, open, open.turn(), &file, &list).unwrap();
            let on_disk = std::fs::read_to_string(&file).unwrap();
            assert!(on_disk.contains(&json!(written).to_string()), "{on_disk}");
            assert_eq!(start.remembered(), remembered, "{written}");
        };
        std::fs::remove_dir(x).unwrap();
        cycle(&scope, &open);
        for _ in 0..2 {
            let (scope, open, shown) = start.launch(vec![]);
            assert!(shown.error.is_none());
            cycle(&scope, &open);
        }
        let (scope, open, _) = start.launch(vec![]);
        std::fs::create_dir(x).unwrap();
        for (scope, open) in [(&scope, &open), (&start.launch(vec![]).0, &open)] {
            let read = open_workspace_file(data, scope, open, open.begin(), &file).unwrap();
            assert!(read.unwrap().folders[1].exists, "{written}");
            assert_eq!(scope.roots(), [PathBuf::from(&w), PathBuf::from(x)]);
        }
        assert!(start.launch(vec![]).2.error.is_none());
    }

    #[test]
    fn a_folder_that_goes_away_and_comes_back_is_still_the_users() {
        let start = Start::new("reopen-away");
        let x = start.folder("x");
        for written in ["../x", "./../w/../x", x.as_str()] {
            goes_away_and_comes_back(&start, written, &x);
        }
        // Where the disk takes other letters for the same folder (macOS, Windows).
        if start.user.path().join("X").exists() {
            goes_away_and_comes_back(&start, "../X", &x);
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&x, start.user.path().join("link")).unwrap();
            goes_away_and_comes_back(&start, "../link", &x);
        }
    }

    #[test]
    fn a_folder_that_was_away_at_the_choice_opens_when_it_is_back() {
        let start = Start::new("reopen-away-first");
        let data = start.data.path();
        let w = start.folder("w");
        let file = Path::new(&w).join("p.semola-workspace");
        #[cfg(unix)]
        std::os::unix::fs::symlink("x", start.user.path().join("link")).unwrap();
        let names = ["../x", "../link"];
        for written in &names[..if cfg!(unix) { 2 } else { 1 }] {
            let text = json!({ "folders": [{ "path": "." }, { "path": written }] });
            std::fs::write(&file, text.to_string()).unwrap();
            let (scope, open, _) = start.launch(vec![file.clone()]);
            let x = start.folder("x");
            assert!(start.launch(vec![]).2.error.is_none(), "{written}");
            let read = open_workspace_file(data, &scope, &open, open.begin(), &file).unwrap();
            assert!(read.unwrap().folders[1].exists, "{written}");
            assert!(start.launch(vec![]).2.error.is_none());
            std::fs::remove_dir(x).unwrap();
        }
    }

    #[test]
    fn a_missing_folder_that_is_removed_is_not_the_files_any_more() {
        let start = Start::new("reopen-away-removed");
        let data = start.data.path();
        let file = start.user.path().join("p.semola-workspace");
        let text = r#"{"folders": [{"path": "x"}, {"path": "y"}]}"#;
        std::fs::write(&file, text).unwrap();
        let (scope, open, shown) = start.launch(vec![file.clone()]);
        let x = shown.workspace.unwrap().folders[0].path.clone();
        // One that nobody knows is there too: the others that are away stay, and not this one.
        let other = Path::new(&x).with_file_name("other").display().to_string();
        let list = json!({ "folders": [{ "path": x }, { "path": other }] });
        let both = text.replace("]}", r#", {"path": "other"}]}"#);
        std::fs::write(&file, both).unwrap();
        let read = || open_workspace_file(data, &scope, &open, open.begin(), &file);
        read().unwrap();
        save_workspace_file(data, &scope, &open, open.turn(), &file, &list).unwrap();
        start.folder("y");
        std::fs::write(&file, text).unwrap();
        assert_eq!(read().unwrap_err().code, IpcErrorCode::OutOfScope);
        assert!(start.launch(vec![]).2.error.is_some());
    }

    #[test]
    fn a_folder_chosen_in_its_dialog_is_the_users_before_any_save() {
        let start = Start::new("choose-folder");
        let data = start.data.path();
        let file = start.user.path().join("w.semola-workspace");
        std::fs::write(&file, r#"{"folders": []}"#).unwrap();
        let (scope, open, _) = start.launch(vec![file.clone()]);
        // Written by hand when they did not exist: shown, and of nobody.
        std::fs::write(&file, r#"{"folders": [{"path": "x"}, {"path": "y"}]}"#).unwrap();
        let read = || open_workspace_file(data, &scope, &open, open.begin(), &file);
        read().unwrap();
        for name in ["x", "y"] {
            let folder = PathBuf::from(start.folder(name));
            assert_eq!(read().unwrap_err().code, IpcErrorCode::OutOfScope);
            assert!(start.launch(vec![]).2.error.is_some());
            scope.add_root(&folder).unwrap();
            open.choose_folder(data, &scope, &folder, open.next_choice());
            open.choose_folder(data, &scope, &folder, open.next_choice());
        }
        assert_eq!(read().unwrap().unwrap().folders.len(), 2);
        assert!(start.launch(vec![]).2.error.is_none());
        // Chosen while the file, which lists it, is read.
        let three = r#"{"folders": [{"path": "x"}, {"path": "y"}, {"path": "x/../z"}]}"#;
        std::fs::write(&file, three).unwrap();
        let (scope, open, z) = (&scope, &open, start.user.path().join("z"));
        let canonical_file = canonical(&file).unwrap();
        let chosen = std::cell::Cell::new(None);
        let text = || {
            if chosen.take().is_some() {
                let folder = PathBuf::from(start.folder("z"));
                open.choose_folder(data, scope, &folder, open.next_choice());
            }
            Ok(std::fs::read_to_string(&file).unwrap())
        };
        let read = || {
            let workspace = semola_workspace::parse_workspace(&canonical_file, three);
            chosen.set(Some(()));
            workspace
        };
        let opening = open.begin();
        let opened = open.open_file(data, scope, opening, &canonical_file, read, text);
        assert!(opened.unwrap().is_some() && z.is_dir());
        assert!(start.launch(vec![]).2.error.is_none());
        // Chosen while it is written.
        let late = PathBuf::from(start.folder("late"));
        open.save_file(data, open.turn(), &canonical_file, || {
            open.choose_folder(data, scope, &late, open.next_choice());
            Ok(project_written(&canonical_file, &json!({ "folders": [] })))
        })
        .unwrap();
        let Remembered::Project(last) = start.remembered() else {
            panic!("nothing is remembered");
        };
        assert_eq!(last.folders, [late.display().to_string()]);
        // Without a file it joins the project.
        let (scope, open) = (Scope::new(data), OpenProject::default());
        let a = start.folder("a");
        open.choose_folder(data, &scope, Path::new(&a), open.next_choice());
        let Remembered::Project(last) = start.remembered() else {
            panic!("nothing is remembered");
        };
        assert_eq!((last.file, last.folders), (None, vec![a]));
    }

    #[test]
    fn a_save_never_writes_over_an_edit_that_was_not_read() {
        let start = Start::new("save-seen");
        let data = start.data.path();
        let a = start.folder("a");
        let file = start.user.path().join("w.semola-workspace");
        let text = r#"{"folders": [{"path": "a"}], "n": 0.1} // mine"#;
        std::fs::write(&file, text).unwrap();
        let list = |n: f64| json!({ "folders": [{ "path": a }], "n": n });
        for named in [vec![file.clone()], vec![]] {
            let (scope, open, _) = start.launch(named);
            let save = |n| save_workspace_file(data, &scope, &open, open.turn(), &file, &list(n));
            // As it was read, then as it was written.
            save(0.123_456_789_012_345_67).unwrap();
            save(0.3).unwrap();
            for edit in [r#"{"folders": [{"path": "a"}], "mine": 1}"#, "{"] {
                std::fs::write(&file, edit).unwrap();
                let error = save(1.0).unwrap_err();
                assert_eq!(error.code, IpcErrorCode::Exists);
                assert_eq!(std::fs::read_to_string(&file).unwrap(), edit);
            }
            // Asked before an edit was read: what it writes does not have it.
            let asked = open.turn();
            let late = |turn| save_workspace_file(data, &scope, &open, turn, &file, &list(5.0));
            std::fs::write(&file, r#"{"folders": [{"path": "a"}], "mine": 2}"#).unwrap();
            for _ in 0..2 {
                let read = open_workspace_file(data, &scope, &open, open.begin(), &file);
                assert!(read.unwrap().is_some());
            }
            assert_eq!(late(asked).unwrap_err().code, IpcErrorCode::Exists);
            // Two asked together, and one asked before the same text was read again.
            let asked = open.turn();
            late(asked).unwrap();
            open_workspace_file(data, &scope, &open, open.begin(), &file).unwrap();
            late(asked).unwrap();
            // Chosen in the dialog to be replaced; then written by another program, and read.
            scope.choose_workspace_target(&canonical(&file).unwrap());
            save(2.0).unwrap();
            std::fs::write(&file, text).unwrap();
            assert!(save(3.0).is_err());
            open_workspace_file(data, &scope, &open, open.begin(), &file).unwrap();
            save(3.0).unwrap();
            std::fs::remove_file(&file).unwrap();
            save(4.0).unwrap();
        }
    }

    #[test]
    fn a_file_is_remembered_with_the_folders_it_was_written_with() {
        let start = Start::new("reopen-written-with");
        let [a, b, gone] = ["a", "b", "gone"].map(|name| PathBuf::from(start.folder(name)));
        std::fs::remove_dir(&gone).unwrap();
        let file = a.with_file_name("w.semola-workspace");
        let json = json!({ "folders": [
            { "path": a }, { "path": "a/../b" }, { "path": "a/../gone" }, { "path": "a/../other" },
        ] });
        // `b` may have left the open folders since: what counts is that it was there.
        let roots = [a.clone(), b.clone()];
        // The missing one is written in another way: it is kept under the name it is known by.
        let (saved, listed) = written_with(&file, &json, &roots, std::slice::from_ref(&gone));
        assert_eq!(listed, [a.clone(), b, gone]);
        assert_eq!(saved.file, Some(file.display().to_string()));
        assert_eq!(saved.folders.len(), 3);
        assert_eq!(
            written_with(&file, &json, &[], &[]).1,
            Vec::<PathBuf>::new()
        );
    }

    #[test]
    fn a_missing_folder_written_while_the_app_was_closed_is_shown_and_never_opens() {
        let start = Start::new("reopen-missing");
        start.folder("a");
        let file = start.user.path().join("w.semola-workspace");
        std::fs::write(&file, r#"{"folders": [{"path": "a"}]}"#).unwrap();
        start.launch(vec![file.clone()]);
        std::fs::write(&file, r#"{"folders": [{"path": "a"}, {"path": "later"}]}"#).unwrap();
        for _ in 0..2 {
            let shown = start.launch(vec![]).2.workspace.unwrap();
            assert_eq!(shown.folders.len(), 2);
        }
        let (scope, open, _) = start.launch(vec![]);
        start.folder("later");
        let data = start.data.path();
        assert!(open_workspace_file(data, &scope, &open, open.begin(), &file).is_err());
        assert!(start.launch(vec![]).2.error.is_some());
    }

    #[test]
    fn a_save_as_that_ends_after_the_file_was_read_again_is_the_open_project() {
        let start = Start::new("reopen-reload");
        let data = start.data.path();
        start.folder("a");
        let [w1, w2] =
            ["w1", "w2"].map(|n| start.user.path().join(format!("{n}.semola-workspace")));
        let text = r#"{"folders": [{"path": "a"}]}"#;
        std::fs::write(&w1, text).unwrap();
        std::fs::write(&w2, text).unwrap();
        let (scope, open, _) = start.launch(vec![w1.clone()]);
        scope.choose_workspace(&canonical(&w2).unwrap());
        let turn = open.turn();
        let again = open_workspace_file(data, &scope, &open, open.begin(), &w1).unwrap();
        assert!(again.is_some());
        save_workspace_file(data, &scope, &open, turn, &w2, &json!({ "folders": [] })).unwrap();
        let Remembered::Project(last) = start.remembered() else {
            panic!("nothing is remembered");
        };
        assert_eq!(
            last.file,
            Some(canonical(&w2).unwrap().display().to_string())
        );
        // Another file is another project.
        let turn = open.turn();
        open_workspace_file(data, &scope, &open, open.begin(), &w1).unwrap();
        assert_ne!(open.turn().turn, turn.turn);
    }
}
