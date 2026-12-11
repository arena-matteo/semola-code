//! Error type returned by every IPC command (docs/ROADMAP.md §IPC contract).

use serde::Serialize;
use std::io;
use std::path::Path;

/// Error category; the UI maps each code to a translated message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
pub enum IpcErrorCode {
    NotFound,
    PermissionDenied,
    OutOfScope,
    Exists,
    InvalidName,
    Encoding,
    Io,
    Pty,
    Internal,
}

/// `{ code, message, path? }`, serialized in camelCase for the front end.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct IpcError {
    pub code: IpcErrorCode,
    pub message: String,
    #[cfg_attr(feature = "bindings", ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

impl IpcError {
    pub fn new(code: IpcErrorCode, message: impl Into<String>) -> Self {
        IpcError {
            code,
            message: message.into(),
            path: None,
        }
    }

    pub fn with_path(mut self, path: &Path) -> Self {
        self.path = Some(path.display().to_string());
        self
    }

    /// Maps an I/O error on `path` to the closest code.
    pub fn from_io(error: &io::Error, path: &Path) -> Self {
        let code = match error.kind() {
            io::ErrorKind::NotFound => IpcErrorCode::NotFound,
            io::ErrorKind::PermissionDenied => IpcErrorCode::PermissionDenied,
            io::ErrorKind::AlreadyExists => IpcErrorCode::Exists,
            _ => IpcErrorCode::Io,
        };
        IpcError::new(code, error.to_string()).with_path(path)
    }
}

impl std::fmt::Display for IpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.path {
            Some(path) => write!(f, "{:?}: {} ({path})", self.code, self.message),
            None => write!(f, "{:?}: {}", self.code, self.message),
        }
    }
}

impl std::error::Error for IpcError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipc_error_serializes_in_camel_case_and_omits_missing_path() {
        let e = IpcError::new(IpcErrorCode::OutOfScope, "nope");
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            serde_json::json!({"code": "OutOfScope", "message": "nope"})
        );
        let e = e.with_path(Path::new("/d/x"));
        assert_eq!(serde_json::to_value(&e).unwrap()["path"], "/d/x");
    }

    #[test]
    fn ipc_error_maps_io_kinds() {
        let p = Path::new("/d/f");
        let kind = |k| IpcError::from_io(&io::Error::from(k), p).code;
        assert_eq!(kind(io::ErrorKind::NotFound), IpcErrorCode::NotFound);
        assert_eq!(
            kind(io::ErrorKind::PermissionDenied),
            IpcErrorCode::PermissionDenied
        );
        assert_eq!(kind(io::ErrorKind::AlreadyExists), IpcErrorCode::Exists);
        assert_eq!(kind(io::ErrorKind::Other), IpcErrorCode::Io);
    }
}
