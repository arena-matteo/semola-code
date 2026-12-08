// Open documents and the editor tabs (docs/ROADMAP.md §State management, m1-tabs-documents).
//
// The store keeps the tabs in order and the active one. A tab is a document or a special tab
// (the Settings tab). Each document keeps the text last saved and the latest text the editor
// reported, so `dirty` is per document: undoing back to the saved text makes it clean again.
// Rust is told whether any document is dirty, so it can ask before the window closes.
//
// A preview tab (italic) is replaced by the next preview instead of adding a tab; an edit, a
// save or `pin` keeps it. Closing a dirty document asks Save / Don't Save / Cancel.
import { get, writable, type Readable } from "svelte/store";
import { t } from "../i18n";
import { isIpcError } from "../ipc/app";
import * as files from "../ipc/files";
import type {
  DiscardPrompt,
  Encoding,
  Eol,
  IpcErrorCode,
  SaveChoice,
  SavePrompt,
} from "../ipc/types";
import { logEvent } from "../log";

export interface OpenDocument {
  /** Unique per open document; the editor keeps one state per id. */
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
  /** A preview tab: replaced by the next preview until it is edited, saved or pinned. */
  preview: boolean;
}

/** Tabs that are not documents. */
export type SpecialTab = "settings";

/** A tab of the strip: a document (by id) or a special tab. */
export type TabKey = number | SpecialTab;

export type Tab =
  { kind: "document"; key: number; doc: OpenDocument } | { kind: SpecialTab; key: SpecialTab };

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
  /** The tabs in strip order. */
  tabs: Tab[];
  /** The active tab, or null when no tab is open. */
  active: TabKey | null;
  /** The active tab's document; null when the active tab is special or none is open. */
  current: OpenDocument | null;
  notice: DocumentNotice | null;
  error: DocumentError | null;
}

export type OpenOutcome = "opened" | "cancelled" | "notShown" | "failed";
export type SaveOutcome = "saved" | "cancelled" | "failed" | "nothing";
export type CloseOutcome = "closed" | "cancelled";

export interface OpenOptions {
  /** Open as a preview tab. */
  preview?: boolean;
}

export interface DocumentsStore extends Readable<DocumentsState> {
  current(): OpenDocument | null;
  /** The document with this id, if open. */
  document(id: number): OpenDocument | null;
  /** Shows the Open dialog and opens the file in a tab (or activates its tab). */
  open(options?: OpenOptions): Promise<OpenOutcome>;
  /**
   * Like `open` without the dialog. When the file does not exist and `create` is given, calls
   * it once and reads again.
   */
  openPath(
    path: string,
    options?: OpenOptions & { create?: () => Promise<void> },
  ): Promise<OpenOutcome>;
  /** Saves `text` to the active document's file. */
  save(text: string): Promise<SaveOutcome>;
  /** Asks for a new path, then saves the active document there. */
  saveAs(text: string): Promise<SaveOutcome>;
  /** The editor reports the active document's text after a change; updates `dirty`. */
  edited(text: string): void;
  dismissError(): void;
  /** Opens (if needed) and activates a special tab. */
  showSpecial(tab: SpecialTab): void;
  activate(key: TabKey): void;
  /** Activates the next or previous tab, wrapping around. */
  next(): void;
  previous(): void;
  /** Moves a tab to `index` (clamped) in the strip. */
  move(key: TabKey, index: number): void;
  /** Moves a tab one place left (-1) or right (+1). */
  moveBy(key: TabKey, delta: -1 | 1): void;
  /** Keeps a preview tab open (no longer replaced). */
  pin(id: number): void;
  /** Closes a tab; a dirty document asks Save / Don't Save / Cancel first. */
  close(key: TabKey): Promise<CloseOutcome>;
  /** Closes every other tab, asking for each dirty document in order; stops at Cancel. */
  closeOthers(key: TabKey): Promise<CloseOutcome>;
  closeAll(): Promise<CloseOutcome>;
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

/** Texts of the window-close question for the dirty documents' names. */
export function discardPrompt(names: string | string[]): DiscardPrompt {
  const list = typeof names === "string" ? [names] : names;
  return {
    title: t("file.unsaved.title"),
    message:
      list.length === 1
        ? t("file.unsaved.message", { name: list[0]! })
        : t("file.unsaved.messageMany", { count: list.length }),
    discard: t("file.unsaved.discard"),
    cancel: t("file.unsaved.cancel"),
  };
}

/** Texts of the question asked when a dirty document's tab closes. */
export function savePrompt(name: string): SavePrompt {
  return {
    title: t("file.unsaved.title"),
    message: t("file.close.message", { name }),
    save: t("file.close.save"),
    discard: t("file.close.discard"),
    cancel: t("file.unsaved.cancel"),
  };
}

function toError(action: DocumentError["action"], name: string, reason: unknown): DocumentError {
  if (isIpcError(reason)) return { action, name, code: reason.code, message: reason.message };
  const message = reason instanceof Error ? reason.message : String(reason);
  return { action, name, code: "Internal", message };
}

const documentOf = (tab: Tab | undefined) => (tab?.kind === "document" ? tab.doc : null);

export function createDocumentsStore(): DocumentsStore {
  const state = writable<DocumentsState>({
    tabs: [],
    active: null,
    current: null,
    notice: null,
    error: null,
  });
  let nextId = 1;
  /** Per document: last text written to (or read from) disk, and latest text from the editor. */
  const texts = new Map<number, { saved: string; latest: string }>();
  /** Last dirty flag and message sent to Rust. */
  let reported = { dirty: false, message: "" };

  /** Applies a change and keeps `current` in step with `tabs` and `active`. */
  function patch(change: Partial<Omit<DocumentsState, "current">>) {
    state.update((s) => {
      const next = { ...s, ...change };
      next.current = documentOf(next.tabs.find((tab) => tab.key === next.active));
      return next;
    });
    reportDirty();
  }

  function reportDirty() {
    const names = get(state)
      .tabs.map(documentOf)
      .filter((doc): doc is OpenDocument => doc?.dirty === true)
      .map((doc) => doc.name);
    const dirty = names.length > 0;
    const prompt = dirty ? discardPrompt(names) : undefined;
    const message = prompt?.message ?? "";
    if (dirty === reported.dirty && message === reported.message) return;
    const wasDirty = reported.dirty;
    reported = { dirty, message };
    // The texts are sent while something is dirty; "clean" needs none (the guard keeps the last).
    if (dirty || wasDirty) files.setDirty(dirty, prompt).catch(() => undefined);
  }

  const tabs = () => get(state).tabs;
  const indexOf = (key: TabKey) => tabs().findIndex((tab) => tab.key === key);

  function updateDocument(id: number, change: Partial<OpenDocument>) {
    patch({
      tabs: tabs().map((tab) =>
        tab.kind === "document" && tab.key === id
          ? { ...tab, doc: { ...tab.doc, ...change } }
          : tab,
      ),
    });
  }

  function document(id: number): OpenDocument | null {
    return documentOf(tabs().find((tab) => tab.key === id));
  }

  function setDirty(id: number) {
    const doc = document(id);
    const text = texts.get(id);
    if (!doc || !text) return;
    const dirty = text.latest !== text.saved;
    // Editing a preview keeps it.
    if (doc.dirty !== dirty || (dirty && doc.preview)) {
      updateDocument(id, { dirty, preview: dirty ? false : doc.preview });
    }
  }

  async function writeTo(id: number, path: string, text: string): Promise<SaveOutcome> {
    const doc = document(id)!;
    const name = baseName(path);
    try {
      const result = await files.writeFile(path, text, {
        encoding: doc.encoding,
        bom: doc.bom,
        eol: doc.eol,
      });
      const entry = texts.get(id);
      if (!entry) return "saved"; // closed meanwhile
      entry.saved = text;
      updateDocument(id, { path, name, size: result.size, preview: false });
      patch({ error: null });
      // Typing may have continued while the write was in flight.
      setDirty(id);
      return "saved";
    } catch (reason) {
      patch({ error: toError("save", name, reason) });
      return "failed";
    }
  }

  /** Where a new tab goes: right of the active tab, or at the end. */
  function insertIndex(): number {
    const active = get(state).active;
    const index = active === null ? -1 : indexOf(active);
    return index === -1 ? tabs().length : index + 1;
  }

  function openTab(path: string): boolean {
    const existing = tabs().find((tab) => tab.kind === "document" && tab.doc.path === path);
    if (!existing) return false;
    patch({ active: existing.key, notice: null, error: null });
    return true;
  }

  /** Reads `path` into a new tab (or the preview tab it replaces). */
  async function readInto(
    path: string,
    options: OpenOptions & { create?: () => Promise<void> } = {},
  ): Promise<OpenOutcome> {
    if (openTab(path)) return "opened";
    const name = baseName(path);
    try {
      let result: Awaited<ReturnType<typeof files.readFile>>;
      try {
        result = await files.readFile(path);
      } catch (reason) {
        if (!options.create || !isIpcError(reason) || reason.code !== "NotFound") throw reason;
        await options.create();
        result = await files.readFile(path);
      }
      if (files.isLargeFile(result) || result.isBinary) {
        patch({
          notice: { kind: files.isLargeFile(result) ? "largeFile" : "binary", name },
          error: null,
        });
        return "notShown";
      }
      // Opened twice at once: the first read won.
      if (openTab(path)) return "opened";
      // The editor works with LF; the file's own style is restored on save.
      const text = result.text.replace(/\r\n/g, "\n");
      const doc: OpenDocument = {
        id: nextId++,
        path,
        name,
        encoding: result.encoding,
        bom: result.hadBom,
        eol: result.eol,
        size: result.size,
        text,
        dirty: false,
        preview: options.preview === true,
      };
      texts.set(doc.id, { saved: text, latest: text });
      const tab: Tab = { kind: "document", key: doc.id, doc };
      const list = [...tabs()];
      const previewIndex = options.preview
        ? list.findIndex((t) => t.kind === "document" && t.doc.preview)
        : -1;
      if (previewIndex !== -1) {
        texts.delete(list[previewIndex]!.key as number);
        list[previewIndex] = tab;
      } else {
        list.splice(insertIndex(), 0, tab);
      }
      patch({ tabs: list, active: doc.id, notice: null, error: null });
      return "opened";
    } catch (reason) {
      patch({ error: toError("open", name, reason) });
      return "failed";
    }
  }

  /** Removes a tab without asking; the right neighbour (else the left one) becomes active. */
  function remove(key: TabKey) {
    const list = tabs();
    const index = list.findIndex((tab) => tab.key === key);
    if (index === -1) return;
    const rest = list.filter((tab) => tab.key !== key);
    let active = get(state).active;
    if (active === key) active = (rest[index] ?? rest[index - 1])?.key ?? null;
    if (typeof key === "number") texts.delete(key);
    patch({ tabs: rest, active });
  }

  async function close(key: TabKey): Promise<CloseOutcome> {
    const doc = typeof key === "number" ? document(key) : null;
    if (doc?.dirty) {
      const choice: SaveChoice = await files
        .confirmSave(savePrompt(doc.name))
        .catch((): SaveChoice => "cancel");
      void logEvent("tab.close", { choice });
      if (choice === "cancel") return "cancelled";
      if (choice === "save") {
        const latest = texts.get(key as number)?.latest ?? doc.text;
        if ((await writeTo(doc.id, doc.path, latest)) !== "saved") return "cancelled";
      }
    }
    remove(key);
    return "closed";
  }

  async function closeEach(keys: TabKey[]): Promise<CloseOutcome> {
    for (const key of keys) {
      if (indexOf(key) === -1) continue;
      if ((await close(key)) === "cancelled") return "cancelled";
    }
    return "closed";
  }

  function step(delta: -1 | 1) {
    const list = tabs();
    const active = get(state).active;
    if (list.length === 0 || active === null) return;
    const index = indexOf(active);
    patch({ active: list[(index + delta + list.length) % list.length]!.key });
  }

  function move(key: TabKey, index: number) {
    const list = [...tabs()];
    const from = list.findIndex((tab) => tab.key === key);
    if (from === -1) return;
    const to = Math.max(0, Math.min(list.length - 1, index));
    if (to === from) return;
    const [tab] = list.splice(from, 1);
    list.splice(to, 0, tab!);
    patch({ tabs: list });
  }

  return {
    subscribe: state.subscribe,
    current: () => get(state).current,
    document,

    async open(options) {
      let path: string | null;
      try {
        path = await files.pickOpenFile(t("file.open.title"));
      } catch (reason) {
        patch({ error: toError("open", t("file.untitled"), reason) });
        return "failed";
      }
      void logEvent("file.dialog", { kind: "open", outcome: path ? "picked" : "cancelled" });
      if (!path) return "cancelled";
      return readInto(path, options);
    },

    openPath(path, options) {
      return readInto(path, options);
    },

    async save(text) {
      const doc = get(state).current;
      if (!doc) return "nothing";
      texts.get(doc.id)!.latest = text;
      return writeTo(doc.id, doc.path, text);
    },

    async saveAs(text) {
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
      const entry = texts.get(doc.id);
      if (!entry) return "nothing";
      entry.latest = text;
      return writeTo(doc.id, path, text);
    },

    edited(text) {
      const doc = get(state).current;
      if (!doc) return;
      texts.get(doc.id)!.latest = text;
      setDirty(doc.id);
    },

    dismissError() {
      patch({ error: null });
    },

    showSpecial(tab) {
      if (indexOf(tab) === -1) {
        const list = [...tabs()];
        list.splice(insertIndex(), 0, { kind: tab, key: tab });
        patch({ tabs: list, active: tab });
      } else {
        patch({ active: tab });
      }
    },

    activate(key) {
      if (indexOf(key) !== -1) patch({ active: key });
    },

    next: () => step(1),
    previous: () => step(-1),
    move,

    moveBy(key, delta) {
      const index = indexOf(key);
      if (index !== -1) move(key, index + delta);
    },

    pin(id) {
      if (document(id)?.preview) updateDocument(id, { preview: false });
    },

    close,

    closeOthers(key) {
      return closeEach(
        tabs()
          .map((tab) => tab.key)
          .filter((k) => k !== key),
      );
    },

    closeAll() {
      return closeEach(tabs().map((tab) => tab.key));
    },
  };
}

/** The app's document store. */
export const documents = createDocumentsStore();
