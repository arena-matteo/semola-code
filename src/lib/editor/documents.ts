// Open documents and the editor tabs (docs/ROADMAP.md §State management, m1-tabs-documents).
//
// The store keeps the tabs in order and the active one. A tab is a document or a special tab
// (the Settings tab). Each document keeps the text last saved and the latest text the editor
// reported, so `dirty` is per document: undoing back to the saved text makes it clean again.
// Rust is told whether any document is dirty, so it can ask before the window closes.
//
// A preview tab (italic) is replaced by the next preview instead of adding a tab; an edit, a
// save or `pin` keeps it. Closing a dirty document asks Save / Don't Save / Cancel.
//
// Encoding and line breaks (m1-encoding-eol): a document keeps the encoding, BOM and EOL it was
// read with; it is dirty when its text or any of them differ from what was last saved. The
// editor always works with LF. Binary files open read-only.
//
// Large files (m1-large-file-mode): above `files.largeFileThresholdMB` the tab opens at once and
// the text arrives in chunks, one per task, into a CodeMirror `Text` (`content`); when the last
// chunk is in, the document gets a new id so the editor starts from the full text. Such a
// document reports its `Text`, not a string, and is saved in chunks. Above `files.maxFileSizeMB`
// the file is not opened.
//
// Untitled documents (m1-untitled-files): a document with no file yet has the path "". It is not
// watched, read again or renamed; its language is detected while typing; every save asks for the
// file first, and its text is never written anywhere before that.
import { get, writable, type Readable } from "svelte/store";
import { Text } from "@codemirror/state";
import { t } from "../i18n";
import { isIpcError } from "../ipc/app";
import * as files from "../ipc/files";
import type {
  DiscardPrompt,
  Encoding,
  Eol,
  FileText,
  IpcErrorCode,
  LargeOpen,
  Limits,
  SaveChoice,
  SavePrompt,
  Change,
} from "../ipc/types";
import { logEvent } from "../log";
import { askSave } from "../ipc/questions";
import {
  associations,
  detectLanguage,
  languageById,
  learning,
  learningKey,
  type DetectedBy,
} from "../languages";
import {
  DEFAULT_INDENTATION,
  detectIndentation,
  sameIndentation,
  type Indentation,
} from "./indentation";
import {
  SAMPLE_CHARS,
  appendChunk,
  formatSize,
  startStallMonitor,
  textChunks,
  yieldToUi,
} from "./large";
import { suggestName, suggestSaveFormat } from "./save-format";

export interface OpenDocument {
  /** Unique per open document; the editor keeps one state per id. */
  id: number;
  /** The file's path; "" for an untitled document (`isUntitled`). */
  path: string;
  name: string;
  encoding: Encoding;
  bom: boolean;
  eol: Eol;
  /** The file had more than one kind of line break (saving writes `eol` everywhere). */
  mixedEol: boolean;
  /** Bytes that could not be decoded were replaced with U+FFFD when the file was read. */
  hadErrors: boolean;
  /** A binary file: shown, never edited or saved. */
  readOnly: boolean;
  /** Detected on open, changed from the status bar; never saved, never makes it modified. */
  indentation: Indentation;
  size: number;
  /** Text as read from disk, with LF line breaks; the editor's starting content. */
  text: string;
  /**
   * Large-file mode (m1-large-file-mode): null for files read whole. While `loading`, the
   * chunks arrive (`loaded` bytes of `size`) and the editor stays read-only.
   */
  large: { loading: boolean; loaded: number } | null;
  /** A large document's text (then `text` is ""). */
  content: Text | null;
  dirty: boolean;
  /** A preview tab: replaced by the next preview until it is edited, saved or pinned. */
  preview: boolean;
  /**
   * The file on disk (m1-file-watching): "changed" when it differs and the document was not
   * read again (dirty or large), "deleted" when it is gone; null when in step.
   */
  disk: "changed" | "deleted" | null;
  /** The bar about `disk` is shown; Keep mine and Dismiss hide it. */
  diskBar: boolean;
  /** The document this one replaced when read again from disk: the editor keeps its cursor. */
  replaces: number | null;
  /** The language's registry id (m1-language-registry), detected when read and on Save As. */
  language: string;
  /** The detection step that decided `language`. */
  languageBy: DetectedBy;
  /**
   * The language chosen with Change Language Mode for this session only ("Only now",
   * m1-language-picker); kept on reload, dropped on Save As to another path. Null: none.
   */
  languageOverride: string | null;
}

/** A document with no file yet (m1-untitled-files, THINK decision 1). */
export const isUntitled = (doc: Pick<OpenDocument, "path">): boolean => doc.path === "";

/** An untitled document's language is detected this long after the last change. */
const UNTITLED_DETECT_MS = 300;

/** Text read for language detection, at most (detect.ts reads less for its heuristics). */
const LANGUAGE_SAMPLE = 1024 * 1024;

const sampleOf = (text: DocText) =>
  typeof text === "string" ? text.slice(0, LANGUAGE_SAMPLE) : text.sliceString(0, LANGUAGE_SAMPLE);

type DocumentLanguage = Pick<OpenDocument, "language" | "languageBy" | "languageOverride">;

/**
 * The language of `path` with `text`: the session choice, else files.associations, else
 * detection after the learned step (the user's past corrections) (m1-language-picker, THINK
 * decision 5). Nothing is logged.
 */
function languageOf(
  path: string,
  text: DocText,
  languageOverride: string | null,
): DocumentLanguage {
  const sample = sampleOf(text);
  const override = languageOverride ?? associations.lookup(path);
  const base = detectLanguage({ path, text: sample, override });
  const found = learning.apply(learningKey(path, sample), sample, base);
  return { language: found.language.id, languageBy: found.by, languageOverride };
}

function logLanguage(found: DocumentLanguage): void {
  void logEvent("doc.language", { id: found.language, by: found.languageBy });
}

/** `languageOf`, logging `doc.language {id, by}` (no path, no text). */
export function detectDocumentLanguage(
  path: string,
  text: DocText,
  languageOverride: string | null = null,
): DocumentLanguage {
  const found = languageOf(path, text, languageOverride);
  logLanguage(found);
  return found;
}

/**
 * The language of `doc` under a new name: the session choice stays, and is dropped when the new
 * name gives that language by itself.
 */
function languageUnderName(doc: OpenDocument, path: string, text: DocText): DocumentLanguage {
  const byName = detectDocumentLanguage(path, text, null);
  return doc.languageOverride === null || byName.language === doc.languageOverride
    ? byName
    : detectDocumentLanguage(path, text, doc.languageOverride);
}

/**
 * What a save of `doc` to `path` changes in its language (m1-suggest-save-format CR-001, THINK r2
 * 8, 9). Save As to another name detects without the session choice; the first save of an untitled
 * document keeps it (m1-untitled-files, THINK decision 4). A save in place detects again
 * with it, so a file created empty and then filled gets its language; updated and logged only when
 * the language or the step changes. Large files keep theirs.
 */
function languageAfterSave(
  doc: OpenDocument,
  path: string,
  text: DocText,
): Partial<DocumentLanguage> {
  if (isUntitled(doc)) return languageUnderName(doc, path, text);
  if (path !== doc.path) return detectDocumentLanguage(path, text);
  if (doc.large) return {};
  const found = languageOf(path, text, doc.languageOverride);
  if (found.language === doc.language && found.languageBy === doc.languageBy) return {};
  logLanguage(found);
  return found;
}

/** What detection alone says for `path` with `text`: no session choice, no association. */
export function detectedLanguage(path: string, text: DocText): string {
  const sample = sampleOf(text);
  const base = detectLanguage({ path, text: sample });
  return learning.apply(learningKey(path, sample), sample, base).language.id;
}

/** Tabs that are not documents. */
/** Tabs that are not files: Settings (m1-settings-ui), Syntax Colors (m1-syntax-palettes). */
export type SpecialTab = "settings" | "syntaxColors";

/** A tab of the strip: a document (by id) or a special tab. */
export type TabKey = number | SpecialTab;

export type Tab =
  { kind: "document"; key: number; doc: OpenDocument } | { kind: SpecialTab; key: SpecialTab };

/** Why a file is not shown (it was not an error). */
export interface DocumentNotice {
  kind: "binary" | "tooLarge";
  name: string;
  /** tooLarge: the file's size and the maximum, in bytes. */
  size?: number;
  limit?: number;
}

export interface DocumentError {
  action: "open" | "save" | "rename";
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
export type ReopenOutcome = "reopened" | "cancelled" | "failed";
export type CloseOutcome = "closed" | "cancelled";

export interface OpenOptions {
  /** Open as a preview tab. */
  preview?: boolean;
}

export interface DocumentsStore extends Readable<DocumentsState> {
  current(): OpenDocument | null;
  /** The document with this id, if open. */
  document(id: number): OpenDocument | null;
  /** Opens an untitled document ("Untitled-1") in a new active tab; returns its id. */
  newUntitled(): number;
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
  /**
   * Saves `text` to the active document's file (a `Text` for a large document). An untitled
   * document asks for the file first, as in Save As.
   */
  save(text: DocText): Promise<SaveOutcome>;
  /**
   * Asks for a new path, then saves the active document there. The dialog starts with
   * `suggestedName` when given (m1-suggest-save-format), else the document's name.
   */
  saveAs(text: DocText, suggestedName?: string | null): Promise<SaveOutcome>;
  /**
   * Renames the document's file in its folder (m1-suggest-save-format, THINK decision 3): the
   * path, name and language follow; "exists" when the name is taken and `replace` is false.
   */
  renameDocument(
    id: number,
    newName: string,
    replace?: boolean,
  ): Promise<"renamed" | "exists" | "failed" | "nothing">;
  /**
   * The editor reports the active document's text after a change; updates `dirty`. A large
   * document reports its `Text` (no copy of the whole text per keystroke).
   */
  edited(text: DocText): void;
  /** The size settings, in MB (followed from the settings store). */
  setLimits(limits: Partial<Limits>): void;
  /** Told the path of each file written, also by the Save asked when a tab closes; the last set. */
  setOnSaved(told: (path: string) => void): void;
  limits(): Limits;
  /**
   * Reads the document again in `encoding` (Reopen with Encoding). A dirty document asks
   * Save / Don't Save / Cancel first. The document gets a new id, so the editor starts a fresh
   * state (undo history included); its tab keeps its place.
   */
  reopenWithEncoding(id: number, encoding: Encoding): Promise<ReopenOutcome>;
  /**
   * Saves the document in `encoding` (with a BOM if `bom`). When a character cannot be
   * represented, the error says which and nothing changes.
   */
  saveWithEncoding(id: number, encoding: Encoding, bom: boolean): Promise<SaveOutcome>;
  /** Sets the line breaks the next save writes; the document becomes modified. */
  setEol(id: number, eol: Eol): void;
  /** Sets how the editor indents this document; the text and `dirty` are unchanged. */
  setIndentation(id: number, indentation: Indentation): void;
  /**
   * Sets (or, with null, clears) the session language of a document and decides its language
   * again (m1-language-picker).
   */
  setLanguageOverride(id: number, language: string | null): void;
  /** Decides every document's language again (files.associations changed). */
  redetectLanguages(): void;
  /** The latest text of a document (null when it is not open). */
  latestText(id: number): DocText | null;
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
  /**
   * Changes on disk (m1-file-watching): a clean document is read again, a dirty or large one
   * gets the bar, a removed file marks its tab deleted. `all` (a rescan) checks every document.
   */
  filesChanged(changes: readonly Change[], all?: boolean): Promise<void>;
  /** Reload in the bar: reads the file again; edits are dropped. */
  reload(id: number): Promise<ReopenOutcome>;
  /** Keep mine (changed) or Dismiss (deleted) in the bar: hides it. */
  keepMine(id: number): void;
}

/** A document's text: a string, or a CodeMirror `Text` for a large document. */
export type DocText = string | Text;

/** Defaults of the size settings (owner decisions: 20 MB and 256 MB). */
export const DEFAULT_LIMITS: Limits = { largeMb: 20, maxMb: 256 };

function sameText(a: DocText, b: DocText): boolean {
  if (typeof a === "string" || typeof b === "string") {
    return (
      (typeof a === "string" ? a : a.toString()) === (typeof b === "string" ? b : b.toString())
    );
  }
  // Shared parts of two versions are skipped, so this is fast after an edit.
  return a === b || a.eq(b);
}

/** File name of a path, for Windows and POSIX separators. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Rust's message for a character a save cannot encode (files.rs `encode`). */
const UNREPRESENTABLE =
  /^'(.+)' \((U\+[0-9A-F]{4,6})\) at line (\d+), column (\d+) cannot be represented in (\S+)$/su;

/** The translated message for an error. */
export function errorMessage(error: DocumentError): string {
  const unrepresentable =
    error.action === "save" && error.code === "Encoding"
      ? UNREPRESENTABLE.exec(error.message)
      : null;
  if (unrepresentable) {
    const [, char, code, line, column, encoding] = unrepresentable;
    return t("file.error.unrepresentable", {
      name: error.name,
      encoding: encoding!,
      char: char!,
      code: code!,
      line: line!,
      column: column!,
    });
  }
  return t(`file.error.${error.action}`, {
    name: error.name,
    reason: t(`error.${error.code}`),
  });
}

/** The translated message for a file that is not shown. */
export function noticeMessage(notice: DocumentNotice): string {
  if (notice.kind === "binary") return t("file.binary", { name: notice.name });
  return t("file.tooLarge", {
    name: notice.name,
    size: formatSize(notice.size ?? 0),
    limit: formatSize(notice.limit ?? 0),
  });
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

/** What a save writes besides the text. */
interface Format {
  encoding: Encoding;
  bom: boolean;
  eol: Eol;
}

/** Every line break (CRLF, CR) as LF, the editor's own style. */
export function toLf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Where and how a save writes: the document's own path and format when left out. */
interface SaveTarget {
  path?: string;
  as?: Pick<Format, "encoding" | "bom">;
}

/** A save waiting for its turn. */
interface QueuedSave {
  doc: OpenDocument;
  text: DocText;
  target: SaveTarget;
  outcome: Promise<SaveOutcome>;
  settled: (outcome: SaveOutcome) => void;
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
  /**
   * Per document: last text and format written to (or read from) disk, and the latest text
   * from the editor.
   */
  const texts = new Map<number, { saved: DocText; latest: DocText; format: Format }>();
  let limits: Limits = { ...DEFAULT_LIMITS };
  let onSaved: (path: string) => void = () => {};
  /** Last dirty flag and message sent to Rust. */
  let reported = { dirty: false, message: "" };
  /**
   * Documents being saved, each with the saves that wait for the one in progress, and when each
   * was last saved: their own changes on disk.
   */
  const saves = new Map<number, QueuedSave[]>();
  const lastWrite = new Map<number, number>();
  /** Untitled documents whose first save is asking for the file or writing it. */
  const firstSaves = new Map<number, Promise<SaveOutcome>>();
  /** Untitled documents whose language is about to be detected. */
  const detecting = new Map<number, ReturnType<typeof setTimeout>>();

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
  const documents = () => tabs().flatMap((tab) => (tab.kind === "document" ? [tab.doc] : []));
  /** The document's text as the editor last reported it, else as read. */
  const latest = (doc: OpenDocument): DocText =>
    texts.get(doc.id)?.latest ?? doc.content ?? doc.text;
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
    const { format } = text;
    // An untitled document has no file to differ from: only its text counts.
    const dirty =
      !sameText(text.latest, text.saved) ||
      (!isUntitled(doc) &&
        (doc.encoding !== format.encoding || doc.bom !== format.bom || doc.eol !== format.eol));
    // Editing a preview keeps it.
    if (doc.dirty !== dirty || (dirty && doc.preview)) {
      updateDocument(id, { dirty, preview: dirty ? false : doc.preview });
    }
  }

  /** Saves a large document's text in chunks, yielding to the UI between them. */
  async function writeLarge(path: string, text: Text, format: Format) {
    const id = await files.writeBegin(path, format);
    try {
      for (const piece of textChunks(text)) {
        await files.writeChunk(id, piece);
        await yieldToUi();
      }
    } catch (reason) {
      // A failed chunk already dropped the save in Rust; this covers anything else.
      await files.writeAbort(id).catch(() => undefined);
      throw reason;
    }
    return files.writeCommit(id);
  }

  /**
   * Saves `text` after the saves of the same document already asked for: one write at a time, so
   * the newest text is always the last written. A plain save joins a plain save still waiting:
   * both get the outcome of its one write.
   */
  function save(doc: OpenDocument, text: DocText, target: SaveTarget = {}): Promise<SaveOutcome> {
    const queue = saves.get(doc.id);
    const last = queue?.at(-1);
    const plain = !target.path && !target.as;
    if (last && plain && !last.target.path && !last.target.as) {
      last.doc = doc;
      last.text = text;
      return last.outcome;
    }
    let settled!: (outcome: SaveOutcome) => void;
    const outcome = new Promise<SaveOutcome>((resolve) => (settled = resolve));
    const next: QueuedSave = { doc, text, target, outcome, settled };
    if (queue) {
      queue.push(next);
    } else {
      saves.set(doc.id, [next]);
      void runSaves(doc.id);
    }
    return outcome;
  }

  /** Runs document `id`'s saves in order until none waits. */
  async function runSaves(id: number): Promise<void> {
    const queue = saves.get(id)!;
    for (let next = queue.shift(); next; next = queue.shift()) {
      // The document as it is at its turn; as it was when asked if its tab closed meanwhile.
      const doc = document(id) ?? next.doc;
      const text = texts.get(id)?.latest ?? next.text;
      const path = next.target.path ?? doc.path;
      const outcome = await writeTo(doc, path, text, next.target.as);
      next.settled(outcome);
      if (outcome === "saved") onSaved(path);
    }
    saves.delete(id);
  }

  /** Writes `text` in the document's format, or in `as` (Save with Encoding). */
  async function writeTo(
    doc: OpenDocument,
    path: string,
    text: DocText,
    as: SaveTarget["as"],
  ): Promise<SaveOutcome> {
    const { id } = doc;
    const name = baseName(path);
    if (doc.readOnly) return "nothing";
    const format: Format = {
      encoding: as?.encoding ?? doc.encoding,
      bom: as?.bom ?? doc.bom,
      eol: doc.eol,
    };
    try {
      const result =
        typeof text === "string"
          ? await files.writeFile(path, text, format)
          : await writeLarge(path, text, format);
      lastWrite.set(id, Date.now());
      const entry = texts.get(id);
      if (!entry) return "saved"; // closed meanwhile
      entry.saved = text;
      entry.format = format;
      updateDocument(id, {
        // The document as it is now: its language may have been chosen during the write.
        ...languageAfterSave(document(id) ?? doc, path, text),
        path,
        name,
        size: result.size,
        preview: false,
        encoding: format.encoding,
        bom: format.bom,
        // Written with one kind of line break.
        mixedEol: false,
        // The disk now holds this text (a deleted file is created again).
        disk: null,
        diskBar: false,
      });
      patch({ error: null });
      // Typing may have continued while the write was in flight.
      setDirty(id);
      return "saved";
    } catch (reason) {
      patch({ error: toError("save", name, reason) });
      return "failed";
    }
  }

  /** `save`, asking for the file first when the document is untitled. */
  function saveOrAsk(doc: OpenDocument, as?: SaveTarget["as"]): Promise<SaveOutcome> {
    return isUntitled(doc) ? saveUntitled(doc.id, as) : save(doc, latest(doc), as ? { as } : {});
  }

  /**
   * The first save of an untitled document (m1-untitled-files, THINK decision 4): the Save As
   * dialog, then the latest text, what was typed meanwhile included. One dialog per document:
   * a save asked in the meantime waits for it, then writes what is still unsaved.
   */
  async function saveUntitled(
    id: number,
    as?: SaveTarget["as"],
    suggestedName?: string | null,
  ): Promise<SaveOutcome> {
    const first = firstSaves.get(id);
    if (first) {
      const outcome = await first;
      const doc = document(id);
      if (outcome !== "saved" || !doc || !(doc.dirty || as)) return outcome;
      return saveOrAsk(doc, as);
    }
    const saving = askAndSave(id, as, suggestedName);
    firstSaves.set(id, saving);
    try {
      return await saving;
    } finally {
      firstSaves.delete(id);
    }
  }

  async function askAndSave(
    id: number,
    as: SaveTarget["as"],
    suggestedName?: string | null,
  ): Promise<SaveOutcome> {
    detectUntitled(id); // the name follows what was just typed or pasted
    const doc = document(id);
    if (!doc) return "nothing";
    const path = await pickTarget(doc, suggestedName ?? untitledFileName(doc));
    if (typeof path !== "string") return path.outcome;
    const now = document(id);
    return now ? save(now, latest(now), { path, as }) : "nothing";
  }

  /** The name proposed for an untitled document: with its language's extension when known. */
  function untitledFileName(doc: OpenDocument): string {
    const suggestion = get(suggestSaveFormat)
      ? suggestName({ ...doc, language: languageById(doc.language), large: doc.large !== null })
      : null;
    return suggestion?.name ?? doc.name;
  }

  /** Shows the Save As dialog; the picked path, or the outcome when there is none. */
  async function pickTarget(
    doc: OpenDocument,
    name: string,
  ): Promise<string | { outcome: "failed" | "cancelled" }> {
    let path: string | null;
    try {
      path = await files.pickSaveFile(t("file.saveAs.title"), name);
    } catch (reason) {
      patch({ error: toError("save", doc.name, reason) });
      return { outcome: "failed" };
    }
    void logEvent("file.dialog", { kind: "save", outcome: path ? "picked" : "cancelled" });
    return path || { outcome: "cancelled" };
  }

  /**
   * Detects an untitled document's language from its text (THINK decision 3). It sticks: text
   * that gives no language (JSON half typed) keeps the one detected before, unless the document
   * is empty. The session choice is never replaced.
   */
  function detectUntitled(id: number) {
    clearTimeout(detecting.get(id));
    detecting.delete(id);
    const doc = document(id);
    if (!doc || !isUntitled(doc) || doc.languageOverride !== null) return;
    const text = latest(doc);
    const found = languageOf("", text, null);
    if (found.languageBy === "plain" && sampleOf(text).trim() !== "") return;
    if (found.language === doc.language && found.languageBy === doc.languageBy) return;
    logLanguage(found);
    updateDocument(id, found);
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
        result = await files.readFile(path, undefined, limits);
      } catch (reason) {
        if (!options.create || !isIpcError(reason) || reason.code !== "NotFound") throw reason;
        await options.create();
        result = await files.readFile(path, undefined, limits);
      }
      if (files.isTooLarge(result)) {
        patch({ notice: tooLarge(name, result), error: null });
        return "notShown";
      }
      // Opened twice at once: the first read won.
      if (openTab(path)) {
        if (files.isLarge(result)) void files.closeLargeRead(result.id).catch(() => undefined);
        return "opened";
      }
      const doc = files.isLarge(result)
        ? newLargeDocument(path, result, options.preview === true)
        : newDocument(path, result, options.preview === true);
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
      patch({
        tabs: list,
        active: doc.id,
        notice: doc.readOnly ? { kind: "binary", name } : null,
        error: null,
      });
      if (files.isLarge(result)) void loadLarge(doc.id, result);
      return "opened";
    } catch (reason) {
      patch({ error: toError("open", name, reason) });
      return "failed";
    }
  }

  function tooLarge(name: string, result: { size: number; limit: number }): DocumentNotice {
    return { kind: "tooLarge", name, size: result.size, limit: result.limit };
  }

  /** A large document whose text is still to be read (`loadLarge`). */
  function newLargeDocument(path: string, open: LargeOpen, preview: boolean): OpenDocument {
    const doc: OpenDocument = {
      id: nextId++,
      path,
      name: baseName(path),
      encoding: open.encoding,
      bom: open.hadBom,
      eol: "lf",
      mixedEol: false,
      hadErrors: false,
      readOnly: open.isBinary,
      indentation: { ...DEFAULT_INDENTATION },
      size: open.size,
      text: "",
      large: { loading: true, loaded: 0 },
      content: Text.empty,
      dirty: false,
      preview,
      disk: null,
      diskBar: false,
      replaces: null,
      // From the name only; the text decides again once it is read.
      ...detectDocumentLanguage(path, ""),
    };
    texts.set(doc.id, {
      saved: Text.empty,
      latest: Text.empty,
      format: { encoding: doc.encoding, bom: doc.bom, eol: doc.eol },
    });
    return doc;
  }

  /**
   * Reads a large file's chunks into its document, one per task, so the UI keeps responding;
   * logs `file.load {ms, bytes, chunks, maxStallMs}`. When done, the document gets a new id (the
   * editor starts from the full text, outside the undo history and not modified). A tab closed
   * meanwhile ends the read.
   */
  async function loadLarge(id: number, open: LargeOpen): Promise<void> {
    const started = performance.now();
    const stall = startStallMonitor();
    let content = Text.empty;
    let chunks = 0;
    let indentation: Indentation | null = null;
    try {
      for (;;) {
        if (!texts.has(id)) {
          await files.closeLargeRead(open.id).catch(() => undefined);
          stall.stop();
          return;
        }
        const chunk = await files.readChunk(open.id);
        chunks++;
        content = appendChunk(content, chunk.text);
        // Detected from the first 1 MB only.
        indentation ??= detectIndentation(chunk.text.slice(0, SAMPLE_CHARS));
        if (!chunk.done) {
          if (texts.has(id))
            updateDocument(id, { large: { loading: true, loaded: chunk.bytesRead } });
          await yieldToUi();
          continue;
        }
        const maxStallMs = stall.stop();
        const doc = document(id);
        if (!doc) return;
        const fresh: OpenDocument = {
          ...doc,
          id: nextId++,
          eol: chunk.eol ?? "lf",
          mixedEol: chunk.mixedEol ?? false,
          hadErrors: chunk.hadErrors,
          indentation,
          large: { loading: false, loaded: chunk.bytesRead },
          content,
          ...detectDocumentLanguage(doc.path, content, doc.languageOverride),
        };
        texts.delete(id);
        texts.set(fresh.id, {
          saved: content,
          latest: content,
          format: { encoding: fresh.encoding, bom: fresh.bom, eol: fresh.eol },
        });
        patch({
          tabs: tabs().map((tab) =>
            tab.key === id ? { kind: "document", key: fresh.id, doc: fresh } : tab,
          ),
          active: get(state).active === id ? fresh.id : get(state).active,
        });
        void logEvent("file.load", {
          ms: Math.round(performance.now() - started),
          bytes: chunk.bytesRead,
          chunks,
          lines: content.lines,
          maxStallMs,
          encoding: fresh.encoding,
        });
        return;
      }
    } catch (reason) {
      stall.stop();
      const doc = document(id);
      if (doc) remove(id);
      patch({ error: toError("open", doc?.name ?? "", reason) });
    }
  }

  /** A document for a file just read; its texts are registered. */
  function newDocument(path: string, result: FileText, preview: boolean): OpenDocument {
    // The editor works with LF; the file's own style is restored on save.
    const text = toLf(result.text);
    const doc: OpenDocument = {
      id: nextId++,
      path,
      name: baseName(path),
      encoding: result.encoding,
      bom: result.hadBom,
      eol: result.eol,
      mixedEol: result.mixedEol,
      hadErrors: result.hadErrors,
      readOnly: result.isBinary,
      indentation: detectIndentation(text),
      size: result.size,
      text,
      large: null,
      content: null,
      dirty: false,
      preview,
      disk: null,
      diskBar: false,
      replaces: null,
      ...detectDocumentLanguage(path, text),
    };
    texts.set(doc.id, {
      saved: text,
      latest: text,
      format: { encoding: doc.encoding, bom: doc.bom, eol: doc.eol },
    });
    return doc;
  }

  /** An empty untitled document, named with the lowest number free among the open ones. */
  function untitledDocument(): OpenDocument {
    const used = new Set(
      documents()
        .filter(isUntitled)
        .map((doc) => doc.name),
    );
    let n = 1;
    while (used.has(`Untitled-${n}`)) n++;
    const doc: OpenDocument = {
      id: nextId++,
      path: "",
      name: `Untitled-${n}`,
      encoding: "UTF-8",
      bom: false,
      eol: "lf",
      mixedEol: false,
      hadErrors: false,
      readOnly: false,
      indentation: { ...DEFAULT_INDENTATION },
      size: 0,
      text: "",
      large: null,
      content: null,
      dirty: false,
      preview: false,
      disk: null,
      diskBar: false,
      replaces: null,
      ...detectDocumentLanguage("", ""),
    };
    texts.set(doc.id, {
      saved: "",
      latest: "",
      format: { encoding: doc.encoding, bom: doc.bom, eol: doc.eol },
    });
    return doc;
  }

  /** Puts `fresh` in the place of document `id` (active if it was), as one patch. */
  /** A document read again keeps its session language. */
  function keepOverride(old: OpenDocument, fresh: OpenDocument) {
    if (old.languageOverride === null) return;
    Object.assign(fresh, {
      ...detectDocumentLanguage(fresh.path, fresh.text, old.languageOverride),
    });
  }

  function replaceTab(id: number, fresh: OpenDocument, notice: boolean) {
    const index = indexOf(id);
    if (index === -1) return;
    texts.delete(id);
    lastWrite.delete(id);
    const list = [...tabs()];
    list[index] = { kind: "document", key: fresh.id, doc: fresh };
    const active = get(state).active === id ? fresh.id : get(state).active;
    patch({
      tabs: list,
      active,
      ...(notice
        ? { notice: fresh.readOnly ? { kind: "binary", name: fresh.name } : null, error: null }
        : {}),
    });
  }

  /**
   * Reads document `id`'s file again (in `encoding`, else detected) into a new document in its
   * tab: a new id, so the editor starts a fresh state; `keepCursor` lets it keep the cursor.
   */
  async function readAgain(
    id: number,
    encoding: Encoding | undefined,
    keepCursor: boolean,
  ): Promise<{ outcome: ReopenOutcome; fresh?: OpenDocument }> {
    const doc = document(id);
    if (!doc || isUntitled(doc)) return { outcome: "failed" };
    let result: Awaited<ReturnType<typeof files.readFile>>;
    try {
      result = await files.readFile(doc.path, encoding, limits);
    } catch (reason) {
      patch({ error: toError("open", doc.name, reason) });
      return { outcome: "failed" };
    }
    if (indexOf(id) === -1) {
      if (files.isLarge(result)) void files.closeLargeRead(result.id).catch(() => undefined);
      return { outcome: "cancelled" }; // closed meanwhile
    }
    if (files.isTooLarge(result)) {
      patch({ notice: tooLarge(doc.name, result), error: null });
      return { outcome: "failed" };
    }
    const fresh = files.isLarge(result)
      ? newLargeDocument(doc.path, result, doc.preview)
      : newDocument(doc.path, result, doc.preview);
    if (keepCursor) fresh.replaces = id;
    keepOverride(doc, fresh);
    replaceTab(id, fresh, true);
    if (files.isLarge(result)) void loadLarge(fresh.id, result);
    return { outcome: "reopened", fresh };
  }

  function markDisk(id: number, disk: "changed" | "deleted", data: Record<string, unknown>) {
    const doc = document(id);
    if (!doc || doc.disk === disk) return;
    updateDocument(id, { disk, diskBar: true });
    void logEvent(disk === "deleted" ? "doc.deleted" : "doc.externalChange", {
      dirty: doc.dirty,
      ...data,
    });
  }

  /** A save's own change arrives after it; a large document's text is not read to compare. */
  const OWN_WRITE_MS = 3000;

  /** One change on disk to document `id`'s file (THINK decision 4). */
  async function diskChange(id: number, removed: boolean): Promise<void> {
    const doc = document(id);
    if (!doc || isUntitled(doc) || saves.has(id) || doc.large?.loading) return;
    if (removed) {
      markDisk(id, "deleted", {});
      return;
    }
    const recent = Date.now() - (lastWrite.get(id) ?? 0) < OWN_WRITE_MS;
    if (doc.large) {
      if (recent) updateDocument(id, { disk: null, diskBar: false });
      else markDisk(id, "changed", { large: true });
      return;
    }
    let result: Awaited<ReturnType<typeof files.readFile>>;
    try {
      result = await files.readFile(doc.path, doc.encoding, limits);
    } catch (reason) {
      if (isIpcError(reason) && reason.code === "NotFound") markDisk(id, "deleted", {});
      return;
    }
    const current = document(id);
    const entry = texts.get(id);
    if (files.isLarge(result)) void files.closeLargeRead(result.id).catch(() => undefined);
    if (!current || !entry || saves.has(id)) return;
    if (files.isLarge(result) || files.isTooLarge(result)) {
      markDisk(id, "changed", { large: true });
      return;
    }
    // The text as last saved or read (the app's own save): nothing changed.
    if (sameText(toLf(result.text), entry.saved)) {
      if (current.disk) updateDocument(id, { disk: null, diskBar: false });
      return;
    }
    if (current.dirty) {
      markDisk(id, "changed", {});
      return;
    }
    const fresh = newDocument(current.path, result, current.preview);
    fresh.replaces = id;
    keepOverride(current, fresh);
    replaceTab(id, fresh, false);
    void logEvent("doc.reload", { reason: "external", outcome: "reloaded" });
  }

  /** Asks Save / Don't Save / Cancel for a dirty document; true when it may go on. */
  async function settle(doc: OpenDocument, event: string): Promise<boolean> {
    if (!doc.dirty) return true;
    const choice: SaveChoice = await askSave(savePrompt(doc.name)).catch(
      (): SaveChoice => "cancel",
    );
    void logEvent(event, { choice });
    if (choice === "cancel") return false;
    if (choice === "save") {
      if ((await saveOrAsk(document(doc.id) ?? doc)) !== "saved") return false;
    }
    return true;
  }

  /** Removes a tab without asking; the right neighbour (else the left one) becomes active. */
  function remove(key: TabKey) {
    const list = tabs();
    const index = list.findIndex((tab) => tab.key === key);
    if (index === -1) return;
    const rest = list.filter((tab) => tab.key !== key);
    let active = get(state).active;
    if (active === key) active = (rest[index] ?? rest[index - 1])?.key ?? null;
    if (typeof key === "number") {
      texts.delete(key);
      clearTimeout(detecting.get(key));
      detecting.delete(key);
    }
    patch({ tabs: rest, active });
  }

  async function close(key: TabKey): Promise<CloseOutcome> {
    const doc = typeof key === "number" ? document(key) : null;
    if (doc && !(await settle(doc, "tab.close"))) return "cancelled";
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

    newUntitled() {
      const doc = untitledDocument();
      const list = [...tabs()];
      list.splice(insertIndex(), 0, { kind: "document", key: doc.id, doc });
      patch({ tabs: list, active: doc.id, notice: null, error: null });
      return doc.id;
    },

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
      if (!doc || doc.readOnly || doc.large?.loading) return "nothing";
      texts.get(doc.id)!.latest = text;
      return saveOrAsk(doc);
    },

    async saveAs(text, suggestedName) {
      const doc = get(state).current;
      if (!doc || doc.readOnly || doc.large?.loading) return "nothing";
      if (isUntitled(doc)) {
        texts.get(doc.id)!.latest = text;
        return saveUntitled(doc.id, undefined, suggestedName);
      }
      const path = await pickTarget(doc, suggestedName ?? doc.name);
      if (typeof path !== "string") return path.outcome;
      const entry = texts.get(doc.id);
      if (!entry) return "nothing";
      entry.latest = text;
      return save(doc, text, { path });
    },

    edited(text) {
      const doc = get(state).current;
      if (!doc || doc.readOnly || doc.large?.loading) return;
      texts.get(doc.id)!.latest = text;
      setDirty(doc.id);
      if (isUntitled(doc)) {
        clearTimeout(detecting.get(doc.id));
        detecting.set(
          doc.id,
          setTimeout(() => detectUntitled(doc.id), UNTITLED_DETECT_MS),
        );
      }
    },

    async reopenWithEncoding(id, encoding) {
      const doc = document(id);
      if (!doc || isUntitled(doc)) return "failed";
      if (!(await settle(doc, "file.reopen"))) return "cancelled";
      const { outcome, fresh } = await readAgain(id, encoding, false);
      if (fresh) {
        void logEvent("file.reopen", { encoding: fresh.encoding, decodeErrors: fresh.hadErrors });
      }
      return outcome;
    },

    async saveWithEncoding(id, encoding, bom) {
      const doc = document(id);
      const entry = texts.get(id);
      if (!doc || !entry || doc.readOnly || doc.large?.loading) return "nothing";
      return saveOrAsk(doc, { encoding, bom });
    },

    setEol(id, eol) {
      const doc = document(id);
      if (!doc || doc.readOnly || doc.large?.loading || doc.eol === eol) return;
      updateDocument(id, { eol, mixedEol: false });
      setDirty(id);
    },

    setIndentation(id, indentation) {
      const doc = document(id);
      if (!doc || sameIndentation(doc.indentation, indentation)) return;
      updateDocument(id, { indentation: { ...indentation } });
      void logEvent("editor.indentation", { ...indentation });
    },

    async renameDocument(id, newName, replace = false) {
      const doc = document(id);
      if (!doc || isUntitled(doc) || doc.readOnly || doc.large?.loading) return "nothing";
      let path: string;
      try {
        path = await files.renameFile(doc.path, newName, replace);
      } catch (reason) {
        if (!replace && isIpcError(reason) && reason.code === "Exists") return "exists";
        patch({ error: toError("rename", doc.name, reason) });
        void logEvent("saveFormat.rename", { outcome: "failed", replace });
        return "failed";
      }
      const current = document(id);
      if (!current) return "renamed";
      // The watcher reports the new name as created: that is this rename, not an outside change.
      lastWrite.set(id, Date.now());
      const language = languageUnderName(current, path, latest(current));
      updateDocument(id, { ...language, path, name: baseName(path), disk: null, diskBar: false });
      patch({ error: null });
      void logEvent("saveFormat.rename", { outcome: "renamed", replace });
      return "renamed";
    },

    setLanguageOverride(id, language) {
      const doc = document(id);
      if (!doc) return;
      updateDocument(id, detectDocumentLanguage(doc.path, latest(doc), language));
    },

    redetectLanguages() {
      for (const doc of documents()) {
        if (doc.large?.loading) continue;
        if (isUntitled(doc)) {
          detectUntitled(doc.id);
          continue;
        }
        const next = detectDocumentLanguage(doc.path, latest(doc), doc.languageOverride);
        if (next.language !== doc.language || next.languageBy !== doc.languageBy)
          updateDocument(doc.id, next);
      }
    },

    latestText(id) {
      const doc = document(id);
      return doc ? latest(doc) : null;
    },

    dismissError() {
      patch({ error: null });
    },

    setOnSaved(told) {
      onSaved = told;
    },

    setLimits(change) {
      const valid = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 1;
      limits = {
        largeMb: valid(change.largeMb) ? change.largeMb! : limits.largeMb,
        maxMb: valid(change.maxMb) ? change.maxMb! : limits.maxMb,
      };
    },

    limits: () => ({ ...limits }),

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

    async filesChanged(changes, all = false) {
      // Per path, the last change counts (a file removed and written again is changed).
      const last = new Map<string, boolean>();
      for (const change of changes) last.set(change.path, change.kind === "removed");
      for (const tab of tabs()) {
        if (tab.kind !== "document" || isUntitled(tab.doc)) continue;
        const removed = last.get(tab.doc.path);
        if (removed !== undefined) await diskChange(tab.doc.id, removed);
        else if (all) await diskChange(tab.doc.id, false);
      }
    },

    async reload(id) {
      const doc = document(id);
      if (!doc || isUntitled(doc)) return "failed";
      const { outcome } = await readAgain(id, doc.encoding, true);
      void logEvent("doc.reload", { reason: "user", outcome, dirty: doc.dirty });
      return outcome;
    },

    keepMine(id) {
      const doc = document(id);
      if (!doc?.disk) return;
      if (doc.disk === "changed") {
        updateDocument(id, { disk: null, diskBar: false });
        void logEvent("doc.externalChange", { choice: "keep" });
      } else {
        updateDocument(id, { diskBar: false });
      }
    },
  };
}

/** The app's document store. */
export const documents = createDocumentsStore();
