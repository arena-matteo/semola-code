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

/** Line-break style of a document (encoding.rs `Eol`). */
export type Eol = "lf" | "crlf" | "cr";

/** WHATWG encoding name as `list_encodings` gives it (`UTF-8`, `UTF-16LE`, `windows-1252`…). */
export type Encoding = string;

/**
 * Text of a file from `read_file`, with the file's own line breaks. `isBinary` files (NUL bytes
 * near the start) come as UTF-8 with U+FFFD for invalid bytes and are shown read-only.
 */
export interface FileText {
  text: string;
  encoding: Encoding;
  hadBom: boolean;
  /** Bytes that could not be decoded were replaced with U+FFFD. */
  hadErrors: boolean;
  /** The most frequent line break. */
  eol: Eol;
  /** More than one kind of line break was found; saving writes `eol` everywhere. */
  mixedEol: boolean;
  isBinary: boolean;
  size: number;
}

/**
 * `read_file` result above the large-file threshold (m1-large-file-mode): read the text with
 * `read_file_chunk(id)`.
 */
export interface LargeOpen {
  large: true;
  id: number;
  size: number;
  encoding: Encoding;
  hadBom: boolean;
  isBinary: boolean;
}

/** `read_file` result above the maximum size: nothing was read. */
export interface TooLarge {
  tooLarge: true;
  size: number;
  /** The maximum, in bytes. */
  limit: number;
}

export type ReadResult = FileText | LargeOpen | TooLarge;

/** The two size settings, in MB (`files.largeFileThresholdMB`, `files.maxFileSizeMB`). */
export interface Limits {
  largeMb: number;
  maxMb: number;
}

/** One chunk of a large file, LF line breaks; the last one (`done`) has the file's line breaks. */
export interface Chunk {
  text: string;
  done: boolean;
  bytesRead: number;
  size: number;
  eol: Eol | null;
  mixedEol: boolean | null;
  hadErrors: boolean;
}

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

/** An explorer entry (m1-explorer-multiroot, `list_dir`). */
export type EntryKind = "file" | "dir" | "symlink" | "other";
/** What a symbolic link points to; "outside" the workspace folders is shown, never opened. */
export type LinkTarget = "file" | "dir" | "missing" | "outside";
export interface DirEntry {
  name: string;
  path: string;
  kind: EntryKind;
  target: LinkTarget | null;
  hidden: boolean;
}
export interface Listing {
  path: string;
  entries: DirEntry[];
  /** Entries that could not be read. */
  skipped: number;
}

/** A folder of a workspace file: absolute (canonical when it exists). */
export interface WorkspaceFolder {
  path: string;
  name: string | null;
  exists: boolean;
}
/** A `.semola-workspace` file as read: folders, `settings` (null when absent), the whole object. */
export interface WorkspaceFile {
  path: string;
  folders: WorkspaceFolder[];
  settings: unknown;
  raw: Record<string, unknown>;
}
/** The command line's workspace file (or the error reading it) and folders. */
export interface StartupWorkspace {
  workspace: WorkspaceFile | null;
  error: IpcError | null;
  folders: string[];
}
