// Files and native dialogs (src-tauri/src/files.rs, dialog.rs). Dialogs are opened by Rust;
// a path picked there is the only kind of user path read_file/write_file accept.
import { call } from "./call";
import type {
  Chunk,
  DiscardPrompt,
  Encoding,
  Eol,
  LargeOpen,
  Limits,
  ReadResult,
  SaveChoice,
  SavePrompt,
  TooLarge,
  WriteResult,
} from "./types";

export function isLarge(result: ReadResult): result is LargeOpen {
  return "large" in result && result.large === true;
}

export function isTooLarge(result: ReadResult): result is TooLarge {
  return "tooLarge" in result && result.tooLarge === true;
}

/**
 * Reads a file, detecting its encoding unless one is given (Reopen with Encoding). Above
 * `limits.largeMb` only a chunked read is opened; above `limits.maxMb` nothing is read.
 */
export function readFile(path: string, encoding?: Encoding, limits?: Limits): Promise<ReadResult> {
  return call("read_file", { path, encoding, limits });
}

/** The next chunk of a large file opened by `readFile`. */
export function readChunk(id: number): Promise<Chunk> {
  return call("read_file_chunk", { id });
}

/** Drops an unfinished chunked read. */
export function closeLargeRead(id: number): Promise<void> {
  return call("close_large_read", { id });
}

/** Starts a chunked save; returns its id (m1-large-file-mode). */
export function writeBegin(
  path: string,
  options: { encoding: Encoding; bom: boolean; eol: Eol },
): Promise<number> {
  return call("write_begin", { path, ...options });
}

/** Writes one chunk of LF text of a chunked save. */
export function writeChunk(id: number, text: string): Promise<void> {
  return call("write_chunk", { id, text });
}

/** Finishes a chunked save: the new file replaces the old one. */
export function writeCommit(id: number): Promise<WriteResult> {
  return call("write_commit", { id });
}

/** Drops an unfinished chunked save; the file stays as it was. */
export function writeAbort(id: number): Promise<void> {
  return call("write_abort", { id });
}

/** The files named on the command line (once). */
export function getStartupFiles(): Promise<string[]> {
  return call("get_startup_files");
}

/** The encodings that can be picked, WHATWG names, common ones first. */
export function listEncodings(): Promise<Encoding[]> {
  return call("list_encodings");
}

export function writeFile(
  path: string,
  text: string,
  options: { encoding: Encoding; bom: boolean; eol: Eol },
): Promise<WriteResult> {
  return call("write_file", { path, text, ...options });
}

/** The characters of windows-1252 for the bytes 80 to 9F; every other byte is its own code. */
const HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

/** One character for each byte, those that Rust writes back as the same bytes. */
export function bytesAsText(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    const codes = Array.from(bytes.subarray(i, i + 8192), (b) =>
      b >= 0x80 && b < 0xa0 ? HIGH.charCodeAt(b - 0x80) : b,
    );
    parts.push(String.fromCharCode(...codes));
  }
  return parts.join("");
}

/** Writes bytes that are not text (m1-text-conversions): no line ending is touched. */
export function writeBytes(path: string, bytes: Uint8Array): Promise<WriteResult> {
  const options = { encoding: "windows-1252", bom: false, eol: null };
  return call("write_file", { path, text: bytesAsText(bytes), ...options });
}

/** The Open dialog; the picked file's path, or null if cancelled. */
export function pickOpenFile(title?: string): Promise<string | null> {
  return call("pick_open_file", { title });
}

/** The Save dialog; the chosen path, or null if cancelled. */
/**
 * Renames a file in its own folder (m1-suggest-save-format): the new path. `replace` only after
 * the user chose to replace an existing file; without it an existing name fails with `Exists`.
 */
export function renameFile(path: string, newName: string, replace = false): Promise<string> {
  return call("rename_file", { path, newName, replace });
}

export function pickSaveFile(title?: string, suggestedName?: string): Promise<string | null> {
  return call("pick_save_file", { title, suggestedName });
}

/** Asks whether to save a document before its tab closes: Save, Don't Save or Cancel. */
export function confirmSave(prompt: SavePrompt): Promise<SaveChoice> {
  return call("confirm_save", { prompt });
}

/** Tells Rust whether closing the window must ask first, and with which texts. */
export function setDirty(dirty: boolean, prompt?: DiscardPrompt): Promise<void> {
  return call("set_dirty", { dirty, prompt });
}
