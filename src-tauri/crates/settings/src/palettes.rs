//! The user's syntax color palettes (m1-syntax-palettes, THINK decision 4): one JSON file per
//! palette in `<data>/syntax-palettes`, named by its id. Listed like the user's themes (bounded,
//! no subfolders or links); written atomically and deleted only by id, so nothing outside that
//! folder is ever touched.

use crate::read_json_folder;
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The folder of the palettes, inside the data directory.
pub const PALETTES_DIR: &str = "syntax-palettes";
/// At most this many palette files are read (by name order); the others are counted as skipped.
pub const MAX_PALETTES: usize = 100;
/// A palette file larger than this is neither read nor written.
pub const MAX_PALETTE_BYTES: u64 = 256 * 1024;

/// A palette file as read: its file name and its JSON object.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PaletteFile {
    pub file: String,
    #[cfg_attr(feature = "bindings", ts(type = "Record<string, unknown>"))]
    pub json: Value,
}

/// A palette file that could not be read, and why (no content).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PaletteFileError {
    pub file: String,
    pub error: String,
}

/// The palettes read, those refused, and how many were beyond [`MAX_PALETTES`].
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SyntaxPalettes {
    pub palettes: Vec<PaletteFile>,
    pub errors: Vec<PaletteFileError>,
    pub skipped: u32,
}

/// Whether `id` is a palette id: `[a-z0-9][a-z0-9-]{0,63}`, so `<id>.json` stays in the folder.
pub fn valid_palette_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn palette_path(data_dir: &Path, id: &str) -> Result<PathBuf, IpcError> {
    if valid_palette_id(id) {
        Ok(data_dir.join(PALETTES_DIR).join(format!("{id}.json")))
    } else {
        Err(IpcError::new(
            IpcErrorCode::InvalidName,
            format!("'{id}' is not a palette id"),
        ))
    }
}

/// Reads the palette files of `<data>/syntax-palettes`; a missing folder has none.
pub fn list_syntax_palettes(data_dir: &Path) -> Result<SyntaxPalettes, IpcError> {
    let found = read_json_folder(
        &data_dir.join(PALETTES_DIR),
        MAX_PALETTES,
        MAX_PALETTE_BYTES,
    )?;
    Ok(SyntaxPalettes {
        palettes: found
            .files
            .into_iter()
            .map(|(file, json)| PaletteFile { file, json })
            .collect(),
        errors: found
            .errors
            .into_iter()
            .map(|(file, error)| PaletteFileError { file, error })
            .collect(),
        skipped: found.skipped,
    })
}

/// Writes `<data>/syntax-palettes/<id>.json` atomically as pretty JSON; the folder is created if
/// missing. Only a JSON object of at most [`MAX_PALETTE_BYTES`] is written.
pub fn write_syntax_palette(data_dir: &Path, id: &str, json: &Value) -> Result<(), IpcError> {
    let path = palette_path(data_dir, id)?;
    if !json.is_object() {
        return Err(IpcError::new(IpcErrorCode::Io, "a palette is a JSON object").with_path(&path));
    }
    let mut text = serde_json::to_string_pretty(json)
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))?;
    text.push('\n');
    if text.len() as u64 > MAX_PALETTE_BYTES {
        return Err(IpcError::new(IpcErrorCode::Io, "palette too large").with_path(&path));
    }
    let dir = data_dir.join(PALETTES_DIR);
    fs::create_dir_all(&dir).map_err(|e| IpcError::from_io(&e, &dir))?;
    atomic_write(&path, text.as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

/// Deletes `<data>/syntax-palettes/<id>.json`; a palette already gone is not an error.
pub fn delete_syntax_palette(data_dir: &Path, id: &str) -> Result<(), IpcError> {
    let path = palette_path(data_dir, id)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(IpcError::from_io(&e, &path)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use serde_json::json;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn palette_ids_cannot_leave_the_folder() {
        for good in ["a", "night-owl", "0-1", &"a".repeat(64)] {
            assert!(valid_palette_id(good), "{good}");
        }
        for bad in [
            "",
            "-a",
            "A",
            "a.b",
            "../x",
            "a/b",
            "a\\b",
            "a b",
            "è",
            &"a".repeat(65),
        ] {
            assert!(!valid_palette_id(bad), "{bad}");
        }
        let tmp = TempDir::new("palette-ids");
        let e = write_syntax_palette(tmp.path(), "../evil", &json!({})).unwrap_err();
        assert_eq!(e.code, IpcErrorCode::InvalidName);
        assert_eq!(
            delete_syntax_palette(tmp.path(), "..").unwrap_err().code,
            IpcErrorCode::InvalidName
        );
        assert!(names(tmp.path()).is_empty());
    }

    #[test]
    fn write_list_and_delete_round_trip() {
        let tmp = TempDir::new("palette-rw");
        assert_eq!(
            list_syntax_palettes(tmp.path()).unwrap(),
            SyntaxPalettes::default()
        );
        let one =
            json!({"version": 1, "id": "one", "name": "One", "light": {"keyword": "#aa0000"}});
        write_syntax_palette(tmp.path(), "one", &one).unwrap();
        write_syntax_palette(tmp.path(), "two", &json!({"version": 1})).unwrap();
        // Rewritten in place: one file per id, no temporary file left behind.
        write_syntax_palette(tmp.path(), "one", &one).unwrap();
        let dir = tmp.path().join(PALETTES_DIR);
        assert_eq!(names(&dir), ["one.json", "two.json"]);
        let found = list_syntax_palettes(tmp.path()).unwrap();
        assert_eq!(found.palettes.len(), 2);
        assert_eq!(found.palettes[0].json, one);
        delete_syntax_palette(tmp.path(), "one").unwrap();
        delete_syntax_palette(tmp.path(), "one").unwrap();
        assert_eq!(names(&dir), ["two.json"]);
        // Only the palettes folder was ever touched.
        assert_eq!(names(tmp.path()), [PALETTES_DIR]);
    }

    #[test]
    fn refuses_what_is_not_a_palette_object_or_too_large() {
        let tmp = TempDir::new("palette-refuse");
        assert!(write_syntax_palette(tmp.path(), "a", &json!([1])).is_err());
        let huge = json!({"name": "x".repeat(MAX_PALETTE_BYTES as usize)});
        assert!(write_syntax_palette(tmp.path(), "b", &huge).is_err());
        let dir = tmp.path().join(PALETTES_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("broken.json"), "{").unwrap();
        fs::write(dir.join("notes.txt"), "{}").unwrap();
        let found = list_syntax_palettes(tmp.path()).unwrap();
        assert!(found.palettes.is_empty());
        assert_eq!(
            found.errors,
            vec![PaletteFileError {
                file: "broken.json".into(),
                error: "invalid JSON at line 1".into()
            }]
        );
    }
}
