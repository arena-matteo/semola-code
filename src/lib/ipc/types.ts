// IPC payload types, kept in sync with the Rust side (src-tauri/src/lib.rs, ipc_error.rs).
// See docs/ROADMAP.md §IPC contract.

/** Error category returned by every command; the UI maps it to a translated message. */
export type IpcErrorCode =
  | "NotFound"
  | "PermissionDenied"
  | "OutOfScope"
  | "Exists"
  | "InvalidName"
  | "Encoding"
  | "Io"
  | "Pty"
  | "Internal";

/** Error returned by a failed command. */
export interface IpcError {
  code: IpcErrorCode;
  message: string;
  path?: string;
}

/** Result of `get_app_info`. */
export interface AppInfo {
  version: string;
  os: string;
  /** Absolute path of the data directory in use. */
  dataDir: string;
  /** False when the OS config directory is used as a fallback. */
  dataDirIsPortable: boolean;
  /** Why a configured or portable directory was not used. */
  dataDirWarnings: string[];
}

/** Settings files the backend allows (settings.rs ALLOWED_FILES). */
export type SettingsFile = "settings.json";

/** Content of a settings file: a JSON object. */
export type Settings = Record<string, unknown>;
