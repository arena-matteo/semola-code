//! What the app remembers of its last use, whatever project was open (m1-remember-session, THINK
//! decision 8): `<data>/session.json`, an object with one section per subject.

use crate::state::{read_sections, unreadable, write_section, WorkspaceState, UNREADABLE};
use semola_core::ipc_error::IpcError;
use serde_json::Value;
use std::path::Path;

/// The file, inside the data directory.
pub const SESSION_FILE: &str = "session.json";
/// The subjects it may hold.
pub const SESSION_SECTIONS: &[&str] = &["terminals", "epoch"];

/// Reads it, as [`crate::read_workspace_state`]: missing or damaged is an empty object, there but
/// not readable is an error.
pub fn read_session(data_dir: &Path) -> Result<WorkspaceState, IpcError> {
    let (sections, outcome) = read_sections(&data_dir.join(SESSION_FILE));
    if outcome == UNREADABLE {
        return Err(unreadable());
    }
    Ok(WorkspaceState {
        json: Value::Object(sections),
        outcome,
    })
}

/// Writes one section (an object), atomically; the others stay.
pub fn write_session(data_dir: &Path, section: &str, json: &Value) -> Result<(), IpcError> {
    let path = data_dir.join(SESSION_FILE);
    write_section(&path, SESSION_SECTIONS, section, json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::MAX_STATE_BYTES;
    use semola_core::data_dir::test_support::TempDir;
    use semola_core::ipc_error::IpcErrorCode;
    use serde_json::json;
    use std::fs;

    #[test]
    fn session_round_trip_keeps_the_other_sections() {
        let tmp = TempDir::new("session-round");
        let read = || read_session(tmp.path()).unwrap();
        assert_eq!((read().json, read().outcome), (json!({}), "missing"));
        write_session(tmp.path(), "terminals", &json!({ "tabs": [] })).unwrap();
        write_session(tmp.path(), "epoch", &json!({ "epoch": "0" })).unwrap();
        write_session(tmp.path(), "terminals", &json!({ "tabs": [1] })).unwrap();
        assert_eq!(
            read().json,
            json!({ "version": 1, "terminals": { "tabs": [1] }, "epoch": { "epoch": "0" } })
        );
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn session_refuses_unknown_sections_other_values_and_too_much() {
        let tmp = TempDir::new("session-refused");
        let write = |section: &str, value: Value| {
            let result = write_session(tmp.path(), section, &value);
            result.unwrap_err().code
        };
        assert_eq!(write("layout", json!({})), IpcErrorCode::OutOfScope);
        assert_eq!(write("version", json!({})), IpcErrorCode::OutOfScope);
        assert_eq!(write("epoch", json!([1])), IpcErrorCode::Io);
        let large = json!({ "x": "y".repeat(MAX_STATE_BYTES) });
        assert_eq!(write("epoch", large), IpcErrorCode::Io);
        assert!(!tmp.path().join(SESSION_FILE).exists());
    }

    #[test]
    fn session_damaged_is_replaced_and_unreadable_is_not() {
        let tmp = TempDir::new("session-damaged");
        let path = tmp.path().join(SESSION_FILE);
        fs::write(&path, "{").unwrap();
        assert_eq!(read_session(tmp.path()).unwrap().outcome, "damaged");
        write_session(tmp.path(), "epoch", &json!({})).unwrap();
        assert_eq!(read_session(tmp.path()).unwrap().outcome, "found");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(read_session(tmp.path()).is_err());
        assert!(write_session(tmp.path(), "epoch", &json!({})).is_err());
    }
}
