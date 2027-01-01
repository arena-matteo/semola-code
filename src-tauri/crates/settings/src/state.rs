//! What the app remembers of each workspace (m1-layout-persistence, THINK decisions 1 and 2):
//! `<data>/state/<hash>.json`, an object with one section per subject. The name is made here from
//! the paths of the workspace, so no name of a file comes from the front end, and no path is
//! written in the file.

use semola_core::content::sha256_hex;
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use serde_json::{Map, Value};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The folder of the state files, inside the data directory.
pub const STATE_DIR: &str = "state";
/// The subjects a state file may hold.
pub const SECTIONS: &[&str] = &["layout"];
/// A state file larger than this is neither read nor written.
pub const MAX_STATE_BYTES: usize = 64 * 1024;

/// A write reads the file first, to keep the other sections: one at a time.
static WRITING: Mutex<()> = Mutex::new(());

/// The file is there, but not now: another program holds it, or a drive does not answer.
pub(crate) const UNREADABLE: &str = "unreadable";

pub(crate) fn unreadable() -> IpcError {
    IpcError::new(IpcErrorCode::Io, "the state cannot be read now")
}

/// The state read: its sections, and how the reading went (for the log).
#[derive(Debug, Clone, PartialEq)]
pub struct WorkspaceState {
    pub json: Value,
    pub outcome: &'static str,
}

/// The state file of a workspace: from the path of its file, else from its folders in any order,
/// else the one of a window without a workspace.
pub fn state_path(data_dir: &Path, file: Option<&str>, folders: &[String]) -> PathBuf {
    // The first word keeps the three cases apart; a path never holds a NUL.
    let key = match file {
        Some(file) => format!("file\0{file}"),
        None if folders.is_empty() => "none".to_string(),
        None => {
            let mut sorted: Vec<&str> = folders.iter().map(String::as_str).collect();
            sorted.sort_unstable();
            sorted.dedup();
            format!("folders\0{}", sorted.join("\0"))
        }
    };
    let hash = sha256_hex(key.as_bytes());
    data_dir
        .join(STATE_DIR)
        .join(format!("{}.json", &hash[..32]))
}

pub(crate) fn read_sections(path: &Path) -> (Map<String, Value>, &'static str) {
    let empty = |outcome| (Map::new(), outcome);
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return empty("missing"),
        Err(_) => return empty(UNREADABLE),
    };
    let mut bytes = Vec::new();
    let limit = MAX_STATE_BYTES as u64 + 1;
    if file.take(limit).read_to_end(&mut bytes).is_err() {
        return empty(UNREADABLE);
    }
    if bytes.len() > MAX_STATE_BYTES {
        return empty("damaged");
    }
    match serde_json::from_slice(&bytes) {
        Ok(Value::Object(sections)) => (sections, "found"),
        _ => empty("damaged"),
    }
}

/// Reads the state of a workspace. A file that is missing or damaged is an empty object, with the
/// reason in `outcome`; one that is there and cannot be read is an error, so that nobody writes over
/// it what they show in its place.
pub fn read_workspace_state(
    data_dir: &Path,
    file: Option<&str>,
    folders: &[String],
) -> Result<WorkspaceState, IpcError> {
    let (sections, outcome) = read_sections(&state_path(data_dir, file, folders));
    if outcome == UNREADABLE {
        return Err(unreadable());
    }
    Ok(WorkspaceState {
        json: Value::Object(sections),
        outcome,
    })
}

/// Writes one section (an object) of the state of a workspace, atomically; the others stay.
pub fn write_workspace_state(
    data_dir: &Path,
    file: Option<&str>,
    folders: &[String],
    section: &str,
    json: &Value,
) -> Result<(), IpcError> {
    write_section(
        &state_path(data_dir, file, folders),
        SECTIONS,
        section,
        json,
    )
}

/// Writes one section, among `known`, of the state file at `path`; its folder is made when missing.
pub(crate) fn write_section(
    path: &Path,
    known: &[&str],
    section: &str,
    json: &Value,
) -> Result<(), IpcError> {
    if !known.contains(&section) {
        return Err(IpcError::new(
            IpcErrorCode::OutOfScope,
            format!("'{section}' is not a section of this state"),
        ));
    }
    if !json.is_object() {
        return Err(IpcError::new(IpcErrorCode::Io, "not an object"));
    }
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let (mut sections, outcome) = read_sections(path);
    if outcome == UNREADABLE {
        return Err(unreadable());
    }
    sections.insert("version".into(), 1.into());
    sections.insert(section.into(), json.clone());
    let mut text = serde_json::to_string_pretty(&Value::Object(sections))
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))?;
    text.push('\n');
    if text.len() > MAX_STATE_BYTES {
        return Err(IpcError::new(IpcErrorCode::Io, "the state is too large"));
    }
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| IpcError::from_io(&e, dir))?;
    }
    atomic_write(path, text.as_bytes()).map_err(|e| IpcError::from_io(&e, path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use serde_json::json;

    fn list(folders: &[&str]) -> Vec<String> {
        folders.iter().map(|f| f.to_string()).collect()
    }

    #[test]
    fn state_name_depends_on_the_file_else_on_the_folders_in_any_order() {
        let data = Path::new("/data");
        let of = |file, folders: &[&str]| state_path(data, file, &list(folders));
        let names = [
            of(None, &[]),
            of(None, &["/a"]),
            of(None, &["/a", "/b"]),
            of(Some("/a"), &[]),
        ];
        for (i, name) in names.iter().enumerate() {
            assert_eq!(name.parent(), Some(Path::new("/data/state")));
            let file = name.file_name().unwrap().to_str().unwrap();
            let hash = file.strip_suffix(".json").unwrap();
            assert_eq!(hash.len(), 32);
            assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(!names[..i].contains(name));
        }
        assert_eq!(of(None, &["/a", "/b"]), of(None, &["/b", "/a", "/b"]));
        // With a file, its folders do not matter.
        assert_eq!(of(Some("/a"), &[]), of(Some("/a"), &["/x"]));
        // A name that tries to leave the folder is only a text to hash.
        assert_eq!(
            of(Some("../../x"), &[]).parent(),
            Some(Path::new("/data/state"))
        );
    }

    #[test]
    fn state_round_trip_keeps_the_other_sections_and_holds_no_path() {
        let tmp = TempDir::new("state-round");
        let folders = list(&["/home/u/secret-project"]);
        let read = || read_workspace_state(tmp.path(), None, &folders).unwrap();
        assert_eq!((read().json, read().outcome), (json!({}), "missing"));
        assert!(!tmp.path().join(STATE_DIR).exists());
        let write = |value| write_workspace_state(tmp.path(), None, &folders, "layout", &value);
        write(json!({ "sidebar": 300 })).unwrap();
        assert_eq!(read().json["layout"], json!({ "sidebar": 300 }));
        // A section of a later version of the app.
        let path = state_path(tmp.path(), None, &folders);
        fs::write(&path, r#"{"tabs": [1], "layout": {"sidebar": 1}}"#).unwrap();
        write(json!({ "sidebar": 200 })).unwrap();
        assert_eq!(
            read().json,
            json!({ "version": 1, "tabs": [1], "layout": { "sidebar": 200 } })
        );
        assert!(!fs::read_to_string(&path)
            .unwrap()
            .contains("secret-project"));
        // Only the state file: no temporary file stays.
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        // Another workspace has its own.
        assert_eq!(
            read_workspace_state(tmp.path(), None, &[]).unwrap().outcome,
            "missing"
        );
    }

    #[test]
    fn state_damaged_files_read_as_empty_and_the_next_write_replaces_them() {
        let tmp = TempDir::new("state-damaged");
        let path = state_path(tmp.path(), None, &[]);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let large = format!(r#"{{"layout": "{}"}}"#, "x".repeat(MAX_STATE_BYTES));
        for text in ["", "{", "[1]", "null", large.as_str()] {
            fs::write(&path, text).unwrap();
            let state = read_workspace_state(tmp.path(), None, &[]).unwrap();
            assert_eq!((state.json, state.outcome), (json!({}), "damaged"));
        }
        write_workspace_state(tmp.path(), None, &[], "layout", &json!({ "a": 1 })).unwrap();
        let state = read_workspace_state(tmp.path(), None, &[]).unwrap();
        assert_eq!(state.outcome, "found");
    }

    #[test]
    fn state_refuses_unknown_sections_other_values_and_too_much() {
        let tmp = TempDir::new("state-refused");
        let write = |section: &str, value: Value| {
            write_workspace_state(tmp.path(), None, &[], section, &value)
                .unwrap_err()
                .code
        };
        assert_eq!(write("tabs", json!({})), IpcErrorCode::OutOfScope);
        assert_eq!(write("version", json!({})), IpcErrorCode::OutOfScope);
        assert_eq!(write("layout", json!([1])), IpcErrorCode::Io);
        let large = json!({ "x": "y".repeat(MAX_STATE_BYTES) });
        assert_eq!(write("layout", large), IpcErrorCode::Io);
        assert!(!tmp.path().join(STATE_DIR).exists());
    }

    #[test]
    fn state_that_cannot_be_read_is_an_error_and_is_not_written_over() {
        let tmp = TempDir::new("state-unreadable");
        let path = state_path(tmp.path(), None, &[]);
        // A folder in its place: there, and not readable, on every system.
        fs::create_dir_all(&path).unwrap();
        let read = read_workspace_state(tmp.path(), None, &[]);
        assert_eq!(read.unwrap_err().code, IpcErrorCode::Io);
        let write = write_workspace_state(tmp.path(), None, &[], "layout", &json!({}));
        assert_eq!(write.unwrap_err().message, "the state cannot be read now");
    }
}
