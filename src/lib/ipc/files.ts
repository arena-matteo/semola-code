// Files and native dialogs (src-tauri/src/files.rs, dialog.rs). Dialogs are opened by Rust;
// a path picked there is the only kind of user path read_file/write_file accept.
import { invoke } from "@tauri-apps/api/core";
import type {
  DiscardPrompt,
  Encoding,
  Eol,
  LargeFile,
  ReadResult,
  SaveChoice,
  SavePrompt,
  WriteResult,
} from "./types";

export function isLargeFile(result: ReadResult): result is LargeFile {
  return "largeFile" in result && result.largeFile === true;
}

/** Reads a file, detecting its encoding unless one is given (Reopen with Encoding). */
export function readFile(path: string, encoding?: Encoding): Promise<ReadResult> {
  return invoke<ReadResult>("read_file", { path, encoding });
}

/** The encodings that can be picked, WHATWG names, common ones first. */
export function listEncodings(): Promise<Encoding[]> {
  return invoke<Encoding[]>("list_encodings");
}

export function writeFile(
  path: string,
  text: string,
  options: { encoding: Encoding; bom: boolean; eol: Eol },
): Promise<WriteResult> {
  return invoke<WriteResult>("write_file", { path, text, ...options });
}

/** The Open dialog; the picked file's path, or null if cancelled. */
export function pickOpenFile(title?: string): Promise<string | null> {
  return invoke<string | null>("pick_open_file", { title });
}

/** The Save dialog; the chosen path, or null if cancelled. */
export function pickSaveFile(title?: string, suggestedName?: string): Promise<string | null> {
  return invoke<string | null>("pick_save_file", { title, suggestedName });
}

/** Asks whether to save a document before its tab closes: Save, Don't Save or Cancel. */
export function confirmSave(prompt: SavePrompt): Promise<SaveChoice> {
  return invoke<SaveChoice>("confirm_save", { prompt });
}

/** Tells Rust whether closing the window must ask first, and with which texts. */
export function setDirty(dirty: boolean, prompt?: DiscardPrompt): Promise<void> {
  return invoke<void>("set_dirty", { dirty, prompt });
}
