// IPC payload types. The ones the commands exchange are generated from the Rust types
// (generated/types.ts, by the `bindings` test in src-tauri/src/gateway/bindings.rs) and
// re-exported here under the names the front end uses. See docs/ROADMAP.md §IPC contract.

export type {
  AppInfo,
  Batch,
  Change,
  ChangeKind,
  Chunk,
  ContentKind,
  Created,
  RenamedFolder,
  DirEntry,
  DiscardPrompt,
  EntryKind,
  Eol,
  FileText,
  IpcError,
  IpcErrorCode,
  LargeOpen,
  Limits,
  LinkTarget,
  Listing,
  LogInfo,
  NameIssue,
  NameProblem,
  NewEntryKind,
  PaletteFile,
  PaletteFileError,
  QuestionSupport,
  ReadResult,
  SaveChoice,
  SavePrompt,
  StartupWorkspace,
  SyntaxPalettes,
  TerminalEvent,
  TooLarge,
  UserTheme,
  UserThemeError,
  UserThemes,
  WatchSummary,
  WorkspaceFile,
  WorkspaceFolder,
  WriteResult,
} from "./generated/types";

/** Settings files the backend allows (semola-settings ALLOWED_FILES). */
export type SettingsFile = "settings.json" | "language-learning.json" | "save-format.json";

/** Content of a settings file: a JSON object. */
export type Settings = Record<string, unknown>;

/** WHATWG encoding name as `list_encodings` gives it (`UTF-8`, `UTF-16LE`, `windows-1252`…). */
export type Encoding = string;
