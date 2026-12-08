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

/** Line-break style of a document (files.rs `Eol`). */
export type Eol = "lf" | "crlf";

/** Only UTF-8 at this stage (m1-encoding-eol adds others). */
export type Encoding = "utf-8";

/** Text of a file from `read_file`; `isBinary` files come with empty text. */
export interface FileText {
  text: string;
  encoding: Encoding;
  hadBom: boolean;
  eol: Eol;
  isBinary: boolean;
  size: number;
}

/** `read_file` result for files above 10 MB, which are not read. */
export interface LargeFile {
  largeFile: true;
  size: number;
}

export type ReadResult = FileText | LargeFile;

/** Result of `write_file`: bytes written and modification time (ms since the Unix epoch). */
export interface WriteResult {
  size: number;
  mtime: number;
}

/** Texts of the window-close question, "discard unsaved changes?" (dialog.rs `Prompt`). */
export interface DiscardPrompt {
  title: string;
  message: string;
  discard: string;
  cancel: string;
}

/** Texts of the "save before closing?" question for a tab (dialog.rs `SavePrompt`). */
export interface SavePrompt {
  title: string;
  message: string;
  save: string;
  discard: string;
  cancel: string;
}

/** Answer to a SavePrompt; closing the dialog is "cancel". */
export type SaveChoice = "save" | "discard" | "cancel";

/** Result of `get_log_info` (log_access.rs `LogInfo`, m1-log-access). */
export interface LogInfo {
  /** `<data>/logs`. */
  folder: string;
  /** The file this launch writes; null when the activity log did not start. */
  file: string | null;
  /** Level in effect for this run: error, warn, info, debug, trace or off. */
  level: string;
  /** Whether content capture is on for this run (the setting applies at the next start). */
  captureContent: boolean;
}
