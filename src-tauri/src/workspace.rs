//! Workspace folders and the explorer's listing (m1-explorer-multiroot, THINK decisions 1-3, 5):
//! `list_dir` one level at a time, `.semola-workspace` files (JSON with comments, like VS Code's
//! `.code-workspace`) read and written atomically, and the command-line paths sorted into a
//! workspace file, folders and files.

use crate::files::{canonical, Scope};
use crate::fsutil::atomic_write;
use crate::ipc_error::{IpcError, IpcErrorCode};
use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Extension of workspace files.
pub const WORKSPACE_EXTENSION: &str = "semola-workspace";

/// What an entry is; a symbolic link is listed as such, with what it points to in `target`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    File,
    Dir,
    Symlink,
    Other,
}

/// What a symbolic link points to: a file or folder inside the workspace folders, nothing, or
/// something outside them (shown, never opened or expanded).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkTarget {
    File,
    Dir,
    Missing,
    Outside,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub target: Option<LinkTarget>,
    pub hidden: bool,
}

impl Entry {
    /// Folders, and links to folders, come first.
    fn is_folder(&self) -> bool {
        self.kind == EntryKind::Dir || self.target == Some(LinkTarget::Dir)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub path: String,
    pub entries: Vec<Entry>,
    /// Entries that could not be read (permissions, vanished meanwhile).
    pub skipped: u32,
}

/// Hidden: the name starts with a dot, or (Windows) the hidden attribute is set.
fn is_hidden(name: &str, meta: Option<&fs::Metadata>) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if let Some(meta) = meta {
            return meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0;
        }
    }
    let _ = meta;
    false
}

/// Folders first, then by name ignoring case, ties by the exact name.
pub fn sort_entries(entries: &mut [Entry]) {
    entries.sort_by(|a, b| {
        b.is_folder()
            .cmp(&a.is_folder())
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
}

/// One level of a folder inside the workspace folders (or otherwise in scope), sorted.
pub fn list_dir(scope: &Scope, path: &Path) -> Result<Listing, IpcError> {
    let dir = scope.check(path)?;
    if !scope.in_roots(&dir) {
        return Err(
            IpcError::new(IpcErrorCode::OutOfScope, "not inside a workspace folder")
                .with_path(path),
        );
    }
    let read = fs::read_dir(&dir).map_err(|e| IpcError::from_io(&e, &dir))?;
    let mut entries = Vec::new();
    let mut skipped = 0;
    for item in read {
        let Ok(item) = item else {
            skipped += 1;
            continue;
        };
        let Ok(file_type) = item.file_type() else {
            skipped += 1;
            continue;
        };
        let name = item.file_name().to_string_lossy().into_owned();
        let full = dir.join(item.file_name());
        let meta = item.metadata().ok();
        let (kind, target) = if file_type.is_symlink() {
            let target = match fs::canonicalize(&full) {
                Err(_) => LinkTarget::Missing,
                Ok(resolved) if !scope.in_roots(&resolved) => LinkTarget::Outside,
                Ok(resolved) if resolved.is_dir() => LinkTarget::Dir,
                Ok(_) => LinkTarget::File,
            };
            (EntryKind::Symlink, Some(target))
        } else if file_type.is_dir() {
            (EntryKind::Dir, None)
        } else if file_type.is_file() {
            (EntryKind::File, None)
        } else {
            (EntryKind::Other, None)
        };
        entries.push(Entry {
            hidden: is_hidden(&name, meta.as_ref()),
            name,
            path: full.display().to_string(),
            kind,
            target,
        });
    }
    sort_entries(&mut entries);
    Ok(Listing {
        path: dir.display().to_string(),
        entries,
        skipped,
    })
}

/// JSON with `//` and `/* */` comments and trailing commas, as VS Code writes workspace and
/// settings files, turned into plain JSON. Strings are left untouched.
pub fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '"' {
            out.push(c);
            i += 1;
            while i < chars.len() {
                out.push(chars[i]);
                if chars[i] == '\\' && i + 1 < chars.len() {
                    out.push(chars[i + 1]);
                    i += 2;
                    continue;
                }
                i += 1;
                if chars[i - 1] == '"' {
                    break;
                }
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
            out.push(' ');
        } else if c == ',' {
            // A comma followed only by blanks and comments before } or ] is dropped.
            let mut j = i + 1;
            loop {
                while j < chars.len() && chars[j].is_whitespace() {
                    j += 1;
                }
                if chars.get(j) == Some(&'/') && chars.get(j + 1) == Some(&'/') {
                    while j < chars.len() && chars[j] != '\n' {
                        j += 1;
                    }
                } else if chars.get(j) == Some(&'/') && chars.get(j + 1) == Some(&'*') {
                    j += 2;
                    while j < chars.len() && !(chars[j] == '*' && chars.get(j + 1) == Some(&'/')) {
                        j += 1;
                    }
                    j += 2;
                } else {
                    break;
                }
            }
            if !matches!(chars.get(j), Some('}') | Some(']')) {
                out.push(c);
            }
            i += 1;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// A folder of a workspace file: its absolute path (canonical when it exists), the optional
/// display name, and whether it exists as a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFolder {
    pub path: String,
    pub name: Option<String>,
    pub exists: bool,
}

/// A workspace file as read: the file, its folders, its `settings` (an object, or null when
/// missing) and the whole object, whose other keys the front end keeps on save.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub path: String,
    pub folders: Vec<WorkspaceFolder>,
    pub settings: Value,
    pub raw: Value,
}

fn invalid(path: &Path, why: impl Into<String>) -> IpcError {
    IpcError::new(IpcErrorCode::Io, why).with_path(path)
}

/// Joins a path written in a workspace file (relative to the file's folder, `/` or `\`) to that
/// folder.
fn resolve_folder(base: &Path, written: &str) -> PathBuf {
    let normalized: PathBuf = if cfg!(windows) {
        PathBuf::from(written.replace('/', "\\"))
    } else {
        PathBuf::from(written)
    };
    if normalized.is_absolute() {
        normalized
    } else {
        base.join(normalized)
    }
}

/// Parses a workspace file; every existing folder is returned canonical. Nothing is added to the
/// scope here.
pub fn parse_workspace(path: &Path, text: &str) -> Result<Workspace, IpcError> {
    let raw: Value = serde_json::from_str(&strip_jsonc(text))
        .map_err(|e| invalid(path, format!("invalid workspace file: {e}")))?;
    let object = raw
        .as_object()
        .ok_or_else(|| invalid(path, "invalid workspace file: not a JSON object"))?;
    let base = path.parent().unwrap_or(Path::new(""));
    let mut folders = Vec::new();
    if let Some(list) = object.get("folders") {
        let list = list
            .as_array()
            .ok_or_else(|| invalid(path, "invalid workspace file: \"folders\" is not a list"))?;
        for item in list {
            let Some(written) = item.get("path").and_then(Value::as_str) else {
                continue;
            };
            let joined = resolve_folder(base, written);
            let (resolved, exists) = match fs::canonicalize(&joined) {
                Ok(c) if c.is_dir() => (c, true),
                _ => (joined, false),
            };
            folders.push(WorkspaceFolder {
                path: resolved.display().to_string(),
                name: item.get("name").and_then(Value::as_str).map(str::to_string),
                exists,
            });
        }
    }
    let settings = match object.get("settings") {
        None => Value::Null,
        Some(value) => value.clone(),
    };
    Ok(Workspace {
        path: path.display().to_string(),
        folders,
        settings,
        raw,
    })
}

/// Reads a workspace file in scope and adds its existing folders as roots.
pub fn read_workspace(scope: &Scope, path: &Path) -> Result<Workspace, IpcError> {
    let path = scope.check(path)?;
    let text = fs::read_to_string(&path).map_err(|e| IpcError::from_io(&e, &path))?;
    let workspace = parse_workspace(&path, &text)?;
    for folder in workspace.folders.iter().filter(|f| f.exists) {
        scope.add_root(Path::new(&folder.path))?;
    }
    Ok(workspace)
}

/// `target` relative to the folder `base` (both canonical), with `/` separators; None when they
/// do not share a root (another drive on Windows).
pub fn relative_path(base: &Path, target: &Path) -> Option<String> {
    let base: Vec<Component> = base.components().collect();
    let target: Vec<Component> = target.components().collect();
    let same_root = |a: &[Component], b: &[Component]| match (a.first(), b.first()) {
        (Some(Component::Prefix(x)), Some(Component::Prefix(y))) => x == y,
        (Some(Component::Prefix(_)), _) | (_, Some(Component::Prefix(_))) => false,
        _ => true,
    };
    if !same_root(&base, &target) {
        return None;
    }
    let common = base
        .iter()
        .zip(target.iter())
        .take_while(|(a, b)| a == b)
        .count();
    let mut parts: Vec<String> = vec!["..".to_string(); base.len() - common];
    parts.extend(
        target[common..]
            .iter()
            .map(|c| c.as_os_str().to_string_lossy().into_owned()),
    );
    Some(if parts.is_empty() {
        ".".to_string()
    } else {
        parts.join("/")
    })
}

/// The folders a workspace file on disk lists that do not exist now: their resolved path (as
/// `parse_workspace` reports it) to the text written in the file.
fn missing_folders(path: &Path) -> std::collections::HashMap<String, String> {
    let mut missing = std::collections::HashMap::new();
    let Ok(text) = fs::read_to_string(path) else {
        return missing;
    };
    let Ok(raw) = serde_json::from_str::<Value>(&strip_jsonc(text.as_str())) else {
        return missing;
    };
    let base = path.parent().unwrap_or(Path::new(""));
    for item in raw
        .get("folders")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(written) = item.get("path").and_then(Value::as_str) {
            let joined = resolve_folder(base, written);
            if !fs::canonicalize(&joined).is_ok_and(|c| c.is_dir()) {
                missing.insert(joined.display().to_string(), written.to_string());
            }
        }
    }
    missing
}

/// Writes a workspace file atomically, as pretty JSON. `json` is the whole object (other keys
/// kept); every `folders[].path` must be a current root folder (absolute, or relative to the
/// file), written relative to the file's folder when possible, or a folder that the file
/// already lists and that does not exist now (a disconnected drive), written as it was
/// (owner decision, plan r2).
pub fn write_workspace(scope: &Scope, path: &Path, json: &Value) -> Result<(), IpcError> {
    let path = scope.check(path)?;
    let missing = missing_folders(&path);
    let mut object: Map<String, Value> = json
        .as_object()
        .cloned()
        .ok_or_else(|| IpcError::new(IpcErrorCode::InvalidName, "a workspace is a JSON object"))?;
    let base = path.parent().unwrap_or(Path::new("")).to_path_buf();
    if let Some(list) = object.get_mut("folders") {
        let list = list
            .as_array_mut()
            .ok_or_else(|| IpcError::new(IpcErrorCode::InvalidName, "\"folders\" is not a list"))?;
        let roots = scope.roots();
        for item in list.iter_mut() {
            let written = item
                .get("path")
                .and_then(Value::as_str)
                .ok_or_else(|| IpcError::new(IpcErrorCode::InvalidName, "a folder has no path"))?;
            let joined = resolve_folder(&base, written);
            if let Some(original) = missing.get(&joined.display().to_string()) {
                if !fs::canonicalize(&joined).is_ok_and(|c| c.is_dir()) {
                    let original = Value::String(original.clone());
                    if let Some(entry) = item.as_object_mut() {
                        entry.insert("path".into(), original);
                    }
                    continue;
                }
            }
            let folder = canonical(&joined)?;
            if !roots.contains(&folder) {
                return Err(IpcError::new(
                    IpcErrorCode::OutOfScope,
                    "a workspace can only list its open folders",
                )
                .with_path(&folder));
            }
            let stored =
                relative_path(&base, &folder).unwrap_or_else(|| folder.display().to_string());
            if let Some(entry) = item.as_object_mut() {
                entry.insert("path".into(), Value::String(stored));
            }
        }
    }
    let mut text = serde_json::to_string_pretty(&Value::Object(object))
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))?;
    text.push('\n');
    atomic_write(&path, text.as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

/// Command-line paths sorted (THINK decision 5): the first `.semola-workspace` file opens that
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
    use serde_json::json;

    fn scope_with(tmp: &TempDir, roots: &[&str]) -> Scope {
        let data = tmp.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let scope = Scope::new(&data);
        for root in roots {
            scope.add_root(&tmp.path().join(root)).unwrap();
        }
        scope
    }

    fn names(listing: &Listing) -> Vec<String> {
        listing.entries.iter().map(|e| e.name.clone()).collect()
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "x").unwrap();
    }

    #[test]
    fn roots_widen_the_scope_and_dot_dot_cannot_leave_them() {
        let tmp = TempDir::new("ws-scope");
        touch(&tmp.path().join("a/inside.txt"));
        touch(&tmp.path().join("secret.txt"));
        touch(&tmp.path().join("b/other.txt"));
        let scope = scope_with(&tmp, &["a"]);
        assert!(scope.check(&tmp.path().join("a/inside.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("a/new.txt")).is_ok()); // a Save target
        for outside in [
            "a/../secret.txt",
            "a/../b/other.txt",
            "secret.txt",
            "a/../b/new.txt",
        ] {
            let err = scope.check(&tmp.path().join(outside)).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::OutOfScope, "{outside}");
        }
        // A folder whose name starts like the root's is not inside it.
        touch(&tmp.path().join("ab/x.txt"));
        assert!(scope.check(&tmp.path().join("ab/x.txt")).is_err());
        assert_eq!(
            scope
                .add_root(&tmp.path().join("secret.txt"))
                .unwrap_err()
                .code,
            IpcErrorCode::InvalidName
        );
        assert!(scope.add_root(&tmp.path().join("missing")).is_err());
    }

    #[test]
    fn removing_a_root_keeps_the_files_opened_from_it() {
        let tmp = TempDir::new("ws-remove");
        touch(&tmp.path().join("a/opened.txt"));
        touch(&tmp.path().join("a/never.txt"));
        let scope = scope_with(&tmp, &["a"]);
        let opened = scope.check(&tmp.path().join("a/opened.txt")).unwrap();
        scope.keep(&opened);
        assert_eq!(scope.roots().len(), 1);
        assert!(scope.remove_root(&tmp.path().join("a")));
        assert!(!scope.remove_root(&tmp.path().join("a")));
        assert!(scope.roots().is_empty());
        assert!(scope.check(&tmp.path().join("a/opened.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("a/never.txt")).is_err());
        assert!(list_dir(&scope, &tmp.path().join("a")).is_err());
        scope.add_root(&tmp.path().join("a")).unwrap();
        scope.add_root(&tmp.path().join("a")).unwrap(); // once
        assert_eq!(scope.roots().len(), 1);
        scope.clear_roots();
        assert!(scope.roots().is_empty());
    }

    #[test]
    fn lists_folders_first_ignoring_case_with_hidden_flags() {
        let tmp = TempDir::new("ws-list");
        let root = tmp.path().join("r");
        for file in [
            "b.txt",
            "A.txt",
            "a.txt",
            ".env",
            "Makefile",
            "zeta/x",
            "Alpha/y",
            ".git/HEAD",
        ] {
            touch(&root.join(file));
        }
        let scope = scope_with(&tmp, &["r"]);
        let listing = list_dir(&scope, &root).unwrap();
        let mut expected = vec![
            ".git", "Alpha", "zeta", ".env", "A.txt", "a.txt", "b.txt", "Makefile",
        ];
        // On a case-insensitive file system (macOS and Windows by default) writing a.txt opened
        // A.txt: the folder holds one file, still named A.txt.
        let has_lower = fs::read_dir(&root)
            .unwrap()
            .any(|e| e.unwrap().file_name() == "a.txt");
        if !has_lower {
            expected.retain(|n| *n != "a.txt");
        }
        assert_eq!(names(&listing), expected);
        let env = &listing.entries[3];
        assert_eq!(
            (env.kind, env.hidden, env.target),
            (EntryKind::File, true, None)
        );
        assert_eq!(listing.entries[0].kind, EntryKind::Dir);
        assert!(listing.entries[0].hidden);
        assert!(!listing.entries[1].hidden);
        assert_eq!(listing.skipped, 0);
        assert_eq!(
            PathBuf::from(&listing.entries[1].path),
            fs::canonicalize(root.join("Alpha")).unwrap()
        );
        // Out of the roots, or a file.
        assert_eq!(
            list_dir(&scope, tmp.path()).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        assert!(list_dir(&scope, &root.join("b.txt")).is_err());
        // The data dir is in scope but not a workspace folder.
        assert_eq!(
            list_dir(&scope, &tmp.path().join("data")).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_are_listed_and_cannot_escape_the_roots() {
        use std::os::unix::fs::symlink;
        let tmp = TempDir::new("ws-links");
        let root = tmp.path().join("r");
        touch(&root.join("sub/file.txt"));
        touch(&tmp.path().join("outside/secret.txt"));
        symlink(root.join("sub"), root.join("to-sub")).unwrap();
        symlink(root.join("sub/file.txt"), root.join("to-file")).unwrap();
        symlink(tmp.path().join("outside"), root.join("escape")).unwrap();
        symlink(
            tmp.path().join("outside/secret.txt"),
            root.join("escape-file"),
        )
        .unwrap();
        symlink(root.join("gone"), root.join("broken")).unwrap();
        let scope = scope_with(&tmp, &["r"]);
        let listing = list_dir(&scope, &root).unwrap();
        let find = |name: &str| listing.entries.iter().find(|e| e.name == name).unwrap();
        assert_eq!(names(&listing)[..2], ["sub", "to-sub"]);
        assert_eq!(find("to-sub").target, Some(LinkTarget::Dir));
        assert_eq!(find("to-file").target, Some(LinkTarget::File));
        assert_eq!(find("escape").target, Some(LinkTarget::Outside));
        assert_eq!(find("escape-file").target, Some(LinkTarget::Outside));
        assert_eq!(find("broken").target, Some(LinkTarget::Missing));
        assert_eq!(find("escape").kind, EntryKind::Symlink);
        // Through a link inside the root, the target is what counts.
        assert!(scope.check(&root.join("to-file")).is_ok());
        for escape in ["escape/secret.txt", "escape-file", "escape/new.txt"] {
            assert_eq!(
                scope.check(&root.join(escape)).unwrap_err().code,
                IpcErrorCode::OutOfScope,
                "{escape}"
            );
        }
        assert_eq!(
            list_dir(&scope, &root.join("escape")).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(
            names(&list_dir(&scope, &root.join("to-sub")).unwrap()),
            ["file.txt"]
        );
        // A root given through a link is stored as its target.
        let scope2 = scope_with(&tmp, &[]);
        assert_eq!(
            scope2.add_root(&root.join("to-sub")).unwrap(),
            fs::canonicalize(root.join("sub")).unwrap()
        );
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_folders_report_an_error() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new("ws-perm");
        let locked = tmp.path().join("r/locked");
        touch(&locked.join("x"));
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let scope = scope_with(&tmp, &["r"]);
        let result = list_dir(&scope, &locked);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        // root ignores permissions; anyone else gets PermissionDenied.
        if let Err(e) = result {
            assert_eq!(e.code, IpcErrorCode::PermissionDenied);
        }
    }

    #[test]
    fn jsonc_comments_and_trailing_commas() {
        let text = r#"{
  // folders
  "folders": [ { "path": "a" }, /* two */ { "path": "b//c", }, ],
  "settings": { "x": "/* not a comment */", "y": "a,]" , // end
  },
}"#;
        let value: Value = serde_json::from_str(&strip_jsonc(text)).unwrap();
        assert_eq!(
            value,
            json!({"folders": [{"path": "a"}, {"path": "b//c"}], "settings": {"x": "/* not a comment */", "y": "a,]"}})
        );
        assert_eq!(strip_jsonc(r#"{"a": "q\"//x"}"#), r#"{"a": "q\"//x"}"#);
        assert_eq!(strip_jsonc("[1,2]"), "[1,2]");
    }

    #[test]
    fn reads_a_workspace_with_relative_absolute_and_missing_folders() {
        let tmp = TempDir::new("ws-read");
        fs::create_dir_all(tmp.path().join("proj/app")).unwrap();
        fs::create_dir_all(tmp.path().join("lib")).unwrap();
        let file = tmp.path().join("proj/team.semola-workspace");
        let lib = fs::canonicalize(tmp.path().join("lib")).unwrap();
        let text = format!(
            r#"{{
  "folders": [
    {{ "path": "app" }},
    {{ "path": "../lib", "name": "Library" }},
    {{ "path": "{}" }},
    {{ "path": "gone" }},
    {{ "name": "no path" }}
  ],
  "settings": {{ "explorer.showHiddenFiles": false }},
  "extensions": {{ "keep": true }}, // other keys are kept
}}"#,
            lib.display().to_string().replace('\\', "\\\\")
        );
        fs::write(&file, text).unwrap();
        let scope = scope_with(&tmp, &[]);
        assert_eq!(
            read_workspace(&scope, &file).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        scope.allow(&file).unwrap();
        let ws = read_workspace(&scope, &file).unwrap();
        let app = fs::canonicalize(tmp.path().join("proj/app")).unwrap();
        assert_eq!(ws.folders.len(), 4);
        assert_eq!(ws.folders[0].path, app.display().to_string());
        assert_eq!(ws.folders[1].name.as_deref(), Some("Library"));
        assert_eq!(ws.folders[1].path, lib.display().to_string());
        assert!(ws.folders[..3].iter().all(|f| f.exists));
        assert!(!ws.folders[3].exists);
        assert_eq!(ws.settings, json!({"explorer.showHiddenFiles": false}));
        assert_eq!(ws.raw["extensions"], json!({"keep": true}));
        // Existing folders became roots, once each.
        assert_eq!(scope.roots(), vec![app, lib]);
        // Not an object, or folders not a list.
        for bad in ["[]", "{\"folders\": 3}", "{"] {
            fs::write(&file, bad).unwrap();
            assert_eq!(
                read_workspace(&scope, &file).unwrap_err().code,
                IpcErrorCode::Io
            );
        }
        fs::write(&file, "{}").unwrap();
        let empty = read_workspace(&scope, &file).unwrap();
        assert!(empty.folders.is_empty());
        assert_eq!(empty.settings, Value::Null);
    }

    #[test]
    fn writes_relative_paths_keeps_other_keys_and_only_lists_open_folders() {
        let tmp = TempDir::new("ws-write");
        for dir in ["w/inner", "sibling", "secret"] {
            fs::create_dir_all(tmp.path().join(dir)).unwrap();
        }
        let scope = scope_with(&tmp, &["w/inner", "sibling"]);
        let file = tmp.path().join("w/my.semola-workspace");
        scope.allow(&file).unwrap();
        let inner = fs::canonicalize(tmp.path().join("w/inner")).unwrap();
        let sibling = fs::canonicalize(tmp.path().join("sibling")).unwrap();
        let json = json!({
            "folders": [
                {"path": inner.display().to_string()},
                {"path": sibling.display().to_string(), "name": "Sib"}
            ],
            "settings": {"explorer.showHiddenFiles": false},
            "extensions": {"keep": 1}
        });
        write_workspace(&scope, &file, &json).unwrap();
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.ends_with("}\n"));
        let saved: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            saved["folders"],
            json!([{"path": "inner"}, {"path": "../sibling", "name": "Sib"}])
        );
        assert_eq!(saved["extensions"], json!({"keep": 1}));
        // What was written reads back to the same folders.
        let back = read_workspace(&scope, &file).unwrap();
        assert_eq!(back.folders[1].path, sibling.display().to_string());
        // A folder that is not open is refused, and nothing is written.
        let secret = tmp.path().join("secret").display().to_string();
        let err =
            write_workspace(&scope, &file, &json!({"folders": [{"path": secret}]})).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
        // Only files in scope; only objects.
        let other = tmp.path().join("other.semola-workspace");
        assert_eq!(
            write_workspace(&scope, &other, &json!({}))
                .unwrap_err()
                .code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(
            write_workspace(&scope, &file, &json!([])).unwrap_err().code,
            IpcErrorCode::InvalidName
        );
        let leftovers: Vec<_> = fs::read_dir(tmp.path().join("w"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn missing_folders_already_in_the_file_are_kept_as_written() {
        let tmp = TempDir::new("ws-missing");
        fs::create_dir_all(tmp.path().join("w/app")).unwrap();
        let file = tmp.path().join("w/team.semola-workspace");
        fs::write(
            &file,
            r#"{"folders": [{"path": "app"}, {"path": "../usb/data", "name": "USB"}], // c
               "settings": {}}"#,
        )
        .unwrap();
        let scope = scope_with(&tmp, &[]);
        scope.allow(&file).unwrap();
        let ws = read_workspace(&scope, &file).unwrap();
        assert!(!ws.folders[1].exists);
        // The front end sends back what it read, the missing folder included.
        let json = json!({
            "folders": [
                {"path": ws.folders[0].path},
                {"path": ws.folders[1].path, "name": "USB"}
            ],
            "settings": {}
        });
        write_workspace(&scope, &file, &json).unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(
            saved["folders"],
            json!([{"path": "app"}, {"path": "../usb/data", "name": "USB"}])
        );
        // A missing folder the file does not list (another file, or made up) is refused.
        let other = tmp.path().join("w/other.semola-workspace");
        scope.allow(&other).unwrap();
        let err = write_workspace(&scope, &other, &json).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::NotFound);
        let made_up =
            json!({"folders": [{"path": tmp.path().join("nowhere/x").display().to_string()}]});
        assert!(write_workspace(&scope, &file, &made_up).is_err());
        // Once the folder is back, it must be an open folder like any other.
        fs::create_dir_all(tmp.path().join("usb/data")).unwrap();
        let err = write_workspace(
            &scope,
            &file,
            &json!({"folders": [{"path": "../usb/data"}]}),
        )
        .unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
    }

    #[test]
    fn relative_paths() {
        let p = |s: &str| PathBuf::from(s);
        if cfg!(windows) {
            assert_eq!(
                relative_path(&p(r"C:\a\b"), &p(r"C:\a\c")).as_deref(),
                Some("../c")
            );
            assert_eq!(relative_path(&p(r"C:\a"), &p(r"D:\a")), None);
        } else {
            assert_eq!(
                relative_path(&p("/a/b"), &p("/a/b/c/d")).as_deref(),
                Some("c/d")
            );
            assert_eq!(
                relative_path(&p("/a/b"), &p("/a/c")).as_deref(),
                Some("../c")
            );
            assert_eq!(relative_path(&p("/a/b"), &p("/a/b")).as_deref(), Some("."));
            assert_eq!(
                relative_path(&p("/a/b"), &p("/x")).as_deref(),
                Some("../../x")
            );
        }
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
