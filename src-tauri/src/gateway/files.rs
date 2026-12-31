//! Text files: whole reads and saves, and the chunked reads and saves of large files.

use semola_core::ipc_error::{self, IpcError};
use semola_core::{content, encoding, logging, Session};
use serde_json::Value;
use tauri::State;

/// Fields of a `file.open`/`file.save` event: outcome, timing and, on error, the code.
pub(crate) fn file_event_fields(
    path: &str,
    started: std::time::Instant,
    error: Option<&IpcError>,
) -> serde_json::Map<String, Value> {
    let mut fields = serde_json::Map::new();
    fields.insert("path".into(), path.into());
    fields.insert(
        "outcome".into(),
        if error.is_some() { "error" } else { "ok" }.into(),
    );
    fields.insert("ms".into(), (started.elapsed().as_millis() as u64).into());
    if let Some(e) = error {
        fields.insert(
            "code".into(),
            serde_json::to_value(e.code).unwrap_or_default(),
        );
        fields.insert("error".into(), e.message.clone().into());
    }
    fields
}

pub(crate) fn log_file_event(name: &str, fields: serde_json::Map<String, Value>, failed: bool) {
    let line = logging::event(name, &Value::Object(fields));
    if failed {
        log::warn!(target: logging::EVENT_TARGET, "{line}");
    } else {
        log::info!(target: logging::EVENT_TARGET, "{line}");
    }
}

/// Reads a text file in scope (`file.open` event; the text goes to the content API). Above
/// the large-file threshold only a chunked read is opened (`read_file_chunk`); above the
/// maximum nothing is read (m1-large-file-mode).
#[tauri::command]
pub async fn read_file(
    state: State<'_, Session>,
    large: State<'_, semola_files::large::Sessions>,
    path: String,
    encoding: Option<String>,
    limits: Option<semola_files::large::Limits>,
) -> Result<semola_files::ReadResult, IpcError> {
    let started = std::time::Instant::now();
    let result = semola_files::read_file(
        &state.scope,
        std::path::Path::new(&path),
        encoding.as_deref(),
        limits.unwrap_or_default(),
        &large,
    );
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    match &result {
        Ok(semola_files::ReadResult::Text(t)) => {
            fields.insert("size".into(), t.size.into());
            fields.insert(
                "eol".into(),
                serde_json::to_value(t.eol).unwrap_or_default(),
            );
            fields.insert("bom".into(), t.had_bom.into());
            fields.insert("binary".into(), t.is_binary.into());
            fields.insert("encoding".into(), t.encoding.into());
            fields.insert("forced".into(), encoding.is_some().into());
            fields.insert("mixedEol".into(), t.mixed_eol.into());
            fields.insert("decodeErrors".into(), t.had_errors.into());
        }
        Ok(semola_files::ReadResult::Large(l)) => {
            fields.insert("mode".into(), "large".into());
            fields.insert("size".into(), l.size.into());
            fields.insert("bom".into(), l.had_bom.into());
            fields.insert("binary".into(), l.is_binary.into());
            fields.insert("encoding".into(), l.encoding.into());
            fields.insert("forced".into(), encoding.is_some().into());
        }
        Ok(semola_files::ReadResult::TooLarge(t)) => {
            fields.insert("size".into(), t.size.into());
            fields.insert("tooLarge".into(), true.into());
            fields.insert("limit".into(), t.limit.into());
        }
        Err(_) => {}
    }
    log_file_event("file.open", fields, result.is_err());
    if let Ok(semola_files::ReadResult::Text(t)) = &result {
        if !t.is_binary {
            content::log_content(&state.log, content::ContentKind::File, &path, &t.text);
        }
    }
    result
}

/// Saves editor text atomically (`file.save` event; the text goes to the content API). With no
/// `eol` the text stands for bytes (m1-text-conversions): written as it is, and not in that API.
#[tauri::command]
pub async fn write_file(
    state: State<'_, Session>,
    path: String,
    text: String,
    encoding: String,
    bom: bool,
    eol: Option<semola_files::Eol>,
) -> Result<semola_files::WriteResult, IpcError> {
    let started = std::time::Instant::now();
    let result = semola_files::write_file(
        &state.scope,
        std::path::Path::new(&path),
        &text,
        &encoding,
        bom,
        eol,
    );
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    if let Ok(w) = &result {
        fields.insert("size".into(), w.size.into());
        fields.insert("eol".into(), serde_json::to_value(eol).unwrap_or_default());
        fields.insert("bom".into(), bom.into());
    }
    fields.insert("encoding".into(), encoding.clone().into());
    log_file_event("file.save", fields, result.is_err());
    if result.is_ok() && eol.is_some() {
        content::log_content(&state.log, content::ContentKind::File, &path, &text);
    }
    result
}

pub(crate) fn no_session(id: u64) -> IpcError {
    IpcError::new(
        ipc_error::IpcErrorCode::Internal,
        format!("no open large-file session {id}"),
    )
}

/// The next chunk of a large file opened by `read_file`; the session ends with the last one.
/// Only the first chunk goes to the content API (its 1 MB cap applies).
#[tauri::command]
pub async fn read_file_chunk(
    state: State<'_, Session>,
    large: State<'_, semola_files::large::Sessions>,
    id: u64,
) -> Result<semola_files::large::Chunk, IpcError> {
    let mut reader = large
        .reads
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    let chunk = reader
        .next_chunk(semola_files::large::CHUNK_BYTES)
        .map_err(|e| IpcError::from_io(&e, std::path::Path::new(&reader.source)))?;
    if reader.chunks == 1 {
        content::log_content(
            &state.log,
            content::ContentKind::File,
            &reader.source,
            &chunk.text,
        );
    }
    if !chunk.done {
        large
            .reads
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, reader);
    }
    Ok(chunk)
}

/// Drops an unfinished chunked read (the tab was closed while loading).
#[tauri::command]
pub fn close_large_read(large: State<'_, semola_files::large::Sessions>, id: u64) {
    large
        .reads
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
}

/// Starts a chunked save of a large document into a temporary file beside `path`.
#[tauri::command]
pub async fn write_begin(
    state: State<'_, Session>,
    large: State<'_, semola_files::large::Sessions>,
    path: String,
    encoding: String,
    bom: bool,
    eol: semola_files::Eol,
) -> Result<u64, IpcError> {
    let target = state.scope.check(std::path::Path::new(&path))?;
    let encoding = semola_files::encoding_for(&encoding, &target)?;
    if target.is_dir() {
        return Err(IpcError::new(ipc_error::IpcErrorCode::Io, "is a directory").with_path(&target));
    }
    let id = large.next_id();
    let writer = semola_files::large::LargeWriter::begin(
        &target,
        encoding,
        bom,
        eol,
        &id.to_string(),
        &path,
    )
    .map_err(|e| IpcError::from_io(&e, &target))?;
    large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, writer);
    Ok(id)
}

pub(crate) fn save_fields(
    writer: &semola_files::large::LargeWriter,
    error: Option<&IpcError>,
) -> serde_json::Map<String, Value> {
    let mut fields = file_event_fields(&writer.source, writer.started, error);
    fields.insert("mode".into(), "large".into());
    fields.insert("chunks".into(), writer.chunks.into());
    fields.insert("encoding".into(), writer.encoding.name().into());
    fields.insert("bom".into(), writer.bom.into());
    fields.insert(
        "eol".into(),
        serde_json::to_value(writer.eol).unwrap_or_default(),
    );
    fields
}

pub(crate) fn write_error(
    writer: &semola_files::large::LargeWriter,
    error: semola_files::large::WriteError,
) -> IpcError {
    let path = std::path::Path::new(&writer.source);
    match error {
        semola_files::large::WriteError::Io(e) => IpcError::from_io(&e, path),
        semola_files::large::WriteError::Unmappable(u) => IpcError::new(
            ipc_error::IpcErrorCode::Encoding,
            format!("{u} in {}", writer.encoding.name()),
        )
        .with_path(path),
    }
}

/// Writes one chunk of LF text. On an error the save is dropped (the file stays as it was) and
/// `file.save` is logged as failed. Only the first chunk goes to the content API.
#[tauri::command]
pub async fn write_chunk(
    state: State<'_, Session>,
    large: State<'_, semola_files::large::Sessions>,
    id: u64,
    text: String,
) -> Result<(), IpcError> {
    let mut writer = large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    if let Err(e) = writer.write(&text) {
        let error = write_error(&writer, e);
        log_file_event("file.save", save_fields(&writer, Some(&error)), true);
        return Err(error);
    }
    if writer.chunks == 1 {
        content::log_content(
            &state.log,
            content::ContentKind::File,
            &writer.source,
            &text,
        );
    }
    large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, writer);
    Ok(())
}

/// Finishes a chunked save: the temporary file replaces the target (`file.save` event).
#[tauri::command]
pub async fn write_commit(
    large: State<'_, semola_files::large::Sessions>,
    id: u64,
) -> Result<semola_files::WriteResult, IpcError> {
    let writer = large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    let mut fields = save_fields(&writer, None);
    let source = writer.source.clone();
    let path = std::path::PathBuf::from(&source);
    let started = writer.started;
    let encoding = writer.encoding;
    let result = match writer.commit() {
        Ok(size) => std::fs::metadata(&path)
            .map(|meta| semola_files::WriteResult {
                size,
                mtime: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64),
            })
            .map_err(|e| IpcError::from_io(&e, &path)),
        Err(semola_files::large::WriteError::Io(e)) => Err(IpcError::from_io(&e, &path)),
        Err(semola_files::large::WriteError::Unmappable(u)) => Err(IpcError::new(
            ipc_error::IpcErrorCode::Encoding,
            format!("{u} in {}", encoding.name()),
        )
        .with_path(&path)),
    };
    let base = file_event_fields(&source, started, result.as_ref().err());
    fields.extend(base);
    if let Ok(w) = &result {
        fields.insert("size".into(), w.size.into());
    }
    log_file_event("file.save", fields, result.is_err());
    result
}

/// Drops an unfinished chunked save; the target stays as it was.
#[tauri::command]
pub fn write_abort(large: State<'_, semola_files::large::Sessions>, id: u64) {
    large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
}

/// The encodings the user can pick (WHATWG names, common ones first; m1-encoding-eol).
#[tauri::command]
pub fn list_encodings() -> Vec<&'static str> {
    encoding::encoding_names()
}
