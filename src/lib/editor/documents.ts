// The open document (docs/ROADMAP.md §State management). One document at a time until
// m1-tabs-documents; the editor (S4) attaches its CodeMirror state to `current`.
//
// `dirty` compares the editor text with the last saved text, so undoing back to the saved
// state makes the document clean again. Rust is told about every change of `dirty`, so it can
// ask before the window closes.
import { get, writable, type Readable } from "svelte/store";
import { t } from "../i18n";
import { isIpcError } from "../ipc/app";
import * as files from "../ipc/files";
import type { DiscardPrompt, Encoding, Eol, IpcErrorCode } from "../ipc/types";
import { logEvent } from "../log";

export interface OpenDocument {
  /** Changes on every open, so the editor knows to load a new state. */
  id: number;
  path: string;
  name: string;
  encoding: Encoding;
  bom: boolean;
  eol: Eol;
  size: number;
  /** Text as read from disk, with LF line breaks; the editor's starting content. */
  text: string;
  dirty: boolean;
}

/** Why a file is not shown (it was not an error). */
export interface DocumentNotice {
  kind: "binary" | "largeFile";
  name: string;
}

export interface DocumentError {
  action: "open" | "save";
  code: IpcErrorCode;
  name: string;
  message: string;
}

export interface DocumentsState {
  current: OpenDocument | null;
  notice: DocumentNotice | null;
  error: DocumentError | null;
}

export type OpenOutcome = "opened" | "cancelled" | "notShown" | "failed";
export type SaveOutcome = "saved" | "cancelled" | "failed" | "nothing";

export interface DocumentsStore extends Readable<DocumentsState> {
  current(): OpenDocument | null;
  /** Asks to discard unsaved changes if needed, shows the Open dialog and reads the file. */
  open(): Promise<OpenOutcome>;
  /**
   * Like `open` without the dialog: asks to discard unsaved changes if needed and reads `path`.
   * When the file does not exist and `create` is given, calls it once and reads again.
   */
  openPath(path: string, options?: { create?: () => Promise<void> }): Promise<OpenOutcome>;
  /** Saves `text` to the document's file. */
  save(text: string): Promise<SaveOutcome>;
  /** Asks for a new path, then saves there. */
  saveAs(text: string): Promise<SaveOutcome>;
  /** The editor reports its text after a change; updates `dirty`. */
  edited(text: string): void;
  dismissError(): void;
}

/** File name of a path, for Windows and POSIX separators. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** The translated message for an error. */
export function errorMessage(error: DocumentError): string {
  return t(error.action === "open" ? "file.error.open" : "file.error.save", {
    name: error.name,
    reason: t(`error.${error.code}`),
  });
}

/** The translated message for a file that is not shown. */
export function noticeMessage(notice: DocumentNotice): string {
  return t(notice.kind === "binary" ? "file.binary" : "file.largeFile", { name: notice.name });
}

export function discardPrompt(name: string): DiscardPrompt {
  return {
    title: t("file.unsaved.title"),
    message: t("file.unsaved.message", { name }),
    discard: t("file.unsaved.discard"),
    cancel: t("file.unsaved.cancel"),
  };
}

function toError(action: DocumentError["action"], name: string, reason: unknown): DocumentError {
  if (isIpcError(reason)) return { action, name, code: reason.code, message: reason.message };
  const message = reason instanceof Error ? reason.message : String(reason);
  return { action, name, code: "Internal", message };
}

export function createDocumentsStore(): DocumentsStore {
  const state = writable<DocumentsState>({ current: null, notice: null, error: null });
  let nextId = 1;
  /** Last text written to (or read from) disk. */
  let savedText = "";
  /** Latest text reported by the editor. */
  let latestText = "";

  const patch = (change: Partial<DocumentsState>) => state.update((s) => ({ ...s, ...change }));

  function setDirty(dirty: boolean) {
    const doc = get(state).current;
    if (!doc || doc.dirty === dirty) return;
    patch({ current: { ...doc, dirty } });
    files.setDirty(dirty, discardPrompt(doc.name)).catch(() => undefined);
  }

  async function mayDiscard(): Promise<boolean> {
    const doc = get(state).current;
    if (!doc?.dirty) return true;
    return files.confirmDiscard(discardPrompt(doc.name)).catch(() => false);
  }

  async function writeTo(path: string, text: string): Promise<SaveOutcome> {
    const doc = get(state).current!;
    const name = baseName(path);
    try {
      const result = await files.writeFile(path, text, {
        encoding: doc.encoding,
        bom: doc.bom,
        eol: doc.eol,
      });
      savedText = text;
      const current = get(state).current!;
      patch({ current: { ...current, path, name, size: result.size }, error: null });
      // Typing may have continued while the write was in flight.
      setDirty(latestText !== savedText);
      return "saved";
    } catch (reason) {
      patch({ error: toError("save", name, reason) });
      return "failed";
    }
  }

  async function saveAs(text: string): Promise<SaveOutcome> {
    const doc = get(state).current;
    if (!doc) return "nothing";
    let path: string | null;
    try {
      path = await files.pickSaveFile(t("file.saveAs.title"), doc.name);
    } catch (reason) {
      patch({ error: toError("save", doc.name, reason) });
      return "failed";
    }
    void logEvent("file.dialog", { kind: "save", outcome: path ? "picked" : "cancelled" });
    if (!path) return "cancelled";
    latestText = text;
    return writeTo(path, text);
  }

  /** Reads `path` into the editor (the Open flow after the file is chosen). */
  async function readInto(path: string, create?: () => Promise<void>): Promise<OpenOutcome> {
    const name = baseName(path);
    try {
      let result: Awaited<ReturnType<typeof files.readFile>>;
      try {
        result = await files.readFile(path);
      } catch (reason) {
        if (!create || !isIpcError(reason) || reason.code !== "NotFound") throw reason;
        await create();
        result = await files.readFile(path);
      }
      if (files.isLargeFile(result) || result.isBinary) {
        patch({
          notice: { kind: files.isLargeFile(result) ? "largeFile" : "binary", name },
          error: null,
        });
        return "notShown";
      }
      // The editor works with LF; the file's own style is restored on save.
      const text = result.text.replace(/\r\n/g, "\n");
      savedText = latestText = text;
      const wasDirty = get(state).current?.dirty ?? false;
      patch({
        current: {
          id: nextId++,
          path,
          name,
          encoding: result.encoding,
          bom: result.hadBom,
          eol: result.eol,
          size: result.size,
          text,
          dirty: false,
        },
        notice: null,
        error: null,
      });
      // The discarded document no longer needs the close question.
      if (wasDirty) files.setDirty(false).catch(() => undefined);
      return "opened";
    } catch (reason) {
      patch({ error: toError("open", name, reason) });
      return "failed";
    }
  }

  return {
    subscribe: state.subscribe,
    current: () => get(state).current,

    async open() {
      if (!(await mayDiscard())) return "cancelled";
      let path: string | null;
      try {
        path = await files.pickOpenFile(t("file.open.title"));
      } catch (reason) {
        patch({ error: toError("open", t("file.untitled"), reason) });
        return "failed";
      }
      void logEvent("file.dialog", { kind: "open", outcome: path ? "picked" : "cancelled" });
      if (!path) return "cancelled";
      return readInto(path);
    },

    async openPath(path, options) {
      if (!(await mayDiscard())) return "cancelled";
      return readInto(path, options?.create);
    },

    async save(text) {
      const doc = get(state).current;
      if (!doc) return "nothing";
      latestText = text;
      return writeTo(doc.path, text);
    },

    saveAs,

    edited(text) {
      latestText = text;
      setDirty(text !== savedText);
    },

    dismissError() {
      patch({ error: null });
    },
  };
}

/** The app's document store. */
export const documents = createDocumentsStore();
