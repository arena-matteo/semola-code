// Suggest save format (m1-suggest-save-format, THINK decisions 1-5): after a save, a file without
// an extension, or with one that is not its language's, gets a bar offering the language's own
// extension: Rename (the file on disk, in its folder), Keep (until the app closes) or Never for
// this file (kept in save-format.json, with Undo and two commands to turn it on again). Only for
// a language decided confidently; never automatic. Save As is pre-filled with the same name.
import { writable, type Readable } from "svelte/store";
import type { CommandHandlers } from "../commands/registry";
import type { DetectedBy, LanguageInfo } from "../languages/detect";

/** The setting that turns every suggestion on or off. */
export const SAVE_FORMAT_SETTING = "files.suggestSaveFormat";
/** The data file of the Never list. */
export const SAVE_FORMAT_FILE = "save-format.json";
/** The Never list keeps at most this many files; the oldest go first. */
export const NEVER_LIMIT = 500;

/** The setting's value, set by the app from the settings store. */
export const suggestSaveFormat = writable(true);

/** The detection steps confident enough for a suggestion ("override" only for the session's choice). */
const CONFIDENT: ReadonlySet<DetectedBy> = new Set([
  "override",
  "learned",
  "shebang",
  "sniff",
  "heuristics",
]);

export interface SaveFormatDocument {
  path: string;
  name: string;
  language: LanguageInfo | undefined;
  languageBy: DetectedBy;
  /** The language chosen for this session (Change Language Mode); null: none. */
  languageOverride: string | null;
  large: boolean;
  readOnly: boolean;
}

export interface Suggestion {
  /** The name with the language's extension. */
  name: string;
  extension: string;
  reason: "noExtension" | "otherExtension";
}

/** The extension of a name: from its last dot, none for a dot file like ".env" or "name.". */
export function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : null;
}

/** The name to suggest for a document, or null when there is nothing to suggest. */
export function suggestName(doc: SaveFormatDocument): Suggestion | null {
  const language = doc.language;
  if (!language || doc.large || doc.readOnly) return null;
  if (language.id === "text" || !language.saveExtension) return null;
  if (!CONFIDENT.has(doc.languageBy)) return null;
  // "override" without a session choice is files.associations: the user mapped the name.
  if (doc.languageBy === "override" && doc.languageOverride === null) return null;
  const lower = doc.name.toLowerCase();
  if (language.filenames.some((f) => f.toLowerCase() === lower)) return null;
  if (language.extensions.some((e) => lower.endsWith(e.toLowerCase()) && lower !== e.toLowerCase()))
    return null;
  const extension = extensionOf(doc.name);
  const stem = extension ? doc.name.slice(0, -extension.length) : doc.name;
  return {
    name: stem + language.saveExtension,
    extension: language.saveExtension,
    reason: extension ? "otherExtension" : "noExtension",
  };
}

export interface NeverIo {
  read(): Promise<unknown>;
  write(json: { version: 1; never: string[] }): Promise<void>;
}

/** The files the user asked never to get a suggestion for, kept in save-format.json. */
export interface NeverList {
  load(): Promise<void>;
  has(path: string): boolean;
  add(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  clear(): Promise<void>;
  readonly size: number;
}

export function createNeverList(io: NeverIo, onError: (error: unknown) => void): NeverList {
  let paths: string[] = [];
  let loading: Promise<void> | null = null;
  const save = () => io.write({ version: 1, never: [...paths] }).catch(onError);
  const load = () =>
    (loading ??= io
      .read()
      .then((json) => {
        const never = (json as { never?: unknown } | null)?.never;
        paths = Array.isArray(never)
          ? [...new Set(never.filter((p): p is string => typeof p === "string"))].slice(
              -NEVER_LIMIT,
            )
          : [];
      })
      .catch(() => {
        paths = [];
      }));
  return {
    load,
    has: (path) => paths.includes(path),
    async add(path) {
      await load();
      paths = [...paths.filter((p) => p !== path), path].slice(-NEVER_LIMIT);
      await save();
    },
    async remove(path) {
      await load();
      if (!paths.includes(path)) return;
      paths = paths.filter((p) => p !== path);
      await save();
    },
    async clear() {
      await load();
      paths = [];
      await save();
    },
    get size() {
      return paths.length;
    },
  };
}

/** The bar over a document: the question, or "off" right after Never (with Undo). */
export interface SaveFormatBar {
  id: number;
  state: "ask" | "off";
  name: string;
  newName: string;
  language: string;
}

export type RenameOutcome = "renamed" | "exists" | "failed" | "nothing";

export interface SaveFormatOptions {
  /** The document by id, for the decision (null: closed). */
  document(id: number): (SaveFormatDocument & { id: number }) | null;
  never: NeverList;
  /** Renames the document's file; "exists" when the name is taken and replace is false. */
  rename(id: number, newName: string, replace: boolean): Promise<RenameOutcome>;
  /** Asks to replace an existing file: true for Replace. */
  confirmReplace(newName: string): Promise<boolean>;
  log(name: string, fields: Record<string, unknown>): void;
}

export interface SaveFormatController extends Readable<SaveFormatBar | null> {
  setEnabled(on: boolean): void;
  readonly enabled: boolean;
  /** The suggestion for a document now (Save As's name), or null. */
  suggestionFor(id: number): Suggestion | null;
  /** After a save of document `id`: shows the bar when there is something to suggest. */
  saved(id: number): void;
  renameNow(): Promise<RenameOutcome>;
  keep(): void;
  never(): Promise<void>;
  undo(): Promise<void>;
  /** Hides the bar when it no longer fits: another document shown, a changed name or language. */
  refresh(activeId: number | null): void;
  /** Turns suggestions on again for a file, or for every file. */
  resetFile(path: string): Promise<void>;
  resetAll(): Promise<number>;
}

export function createSaveFormat(options: SaveFormatOptions): SaveFormatController {
  const bar = writable<SaveFormatBar | null>(null);
  let current: SaveFormatBar | null = null;
  let enabled = true;
  /** Keep: no suggestion for these paths until the app closes. */
  const kept = new Set<string>();
  const set = (next: SaveFormatBar | null) => {
    current = next;
    bar.set(next);
  };

  const suggestionFor = (id: number): Suggestion | null => {
    const doc = options.document(id);
    if (!enabled || !doc || kept.has(doc.path) || options.never.has(doc.path)) return null;
    return suggestName(doc);
  };

  const choice = (value: string) => options.log("saveFormat.choice", { choice: value });

  return {
    subscribe: bar.subscribe,
    setEnabled(on) {
      enabled = on;
      if (!on) set(null);
    },
    get enabled() {
      return enabled;
    },
    suggestionFor,
    saved(id) {
      // The Never list is read only when this file could get a suggestion at all.
      const first = options.document(id);
      if (!enabled || !first || !suggestName(first)) {
        if (current?.id === id) set(null);
        return;
      }
      void options.never.load().then(() => {
        const doc = options.document(id);
        const suggestion = suggestionFor(id);
        if (!doc || !suggestion) {
          if (current?.id === id) set(null);
          return;
        }
        set({
          id,
          state: "ask",
          name: doc.name,
          newName: suggestion.name,
          language: doc.language!.name,
        });
        options.log("saveFormat.suggest", {
          language: doc.language!.id,
          by: doc.languageBy,
          reason: suggestion.reason,
        });
      });
    },
    async renameNow() {
      const shown = current;
      if (!shown || shown.state !== "ask") return "nothing";
      choice("rename");
      let outcome = await options.rename(shown.id, shown.newName, false);
      if (outcome === "exists" && (await options.confirmReplace(shown.newName))) {
        outcome = await options.rename(shown.id, shown.newName, true);
      }
      if (outcome === "renamed" && current === shown) set(null);
      return outcome;
    },
    keep() {
      const doc = current && options.document(current.id);
      if (doc) kept.add(doc.path);
      choice("keep");
      set(null);
    },
    async never() {
      const shown = current;
      const doc = shown && options.document(shown.id);
      if (!shown || !doc) return;
      choice("never");
      set({ ...shown, state: "off" });
      await options.never.add(doc.path);
    },
    async undo() {
      const shown = current;
      const doc = shown && options.document(shown.id);
      if (!shown || !doc) return;
      choice("undo");
      set({ ...shown, state: "ask" });
      await options.never.remove(doc.path);
    },
    refresh(activeId) {
      const shown = current;
      if (!shown) return;
      if (shown.id !== activeId) return set(null);
      const doc = options.document(shown.id);
      if (!doc) return set(null);
      if (shown.state === "ask") {
        const suggestion = suggestionFor(shown.id);
        if (!suggestion) set(null);
        else if (suggestion.name !== shown.newName || doc.name !== shown.name)
          set({ ...shown, name: doc.name, newName: suggestion.name });
      }
    },
    async resetFile(path) {
      choice("reset");
      kept.delete(path);
      await options.never.remove(path);
    },
    async resetAll() {
      await options.never.load();
      const count = options.never.size;
      choice("resetAll");
      kept.clear();
      await options.never.clear();
      return count;
    },
  };
}

export interface SaveFormatCommandsContext {
  controller: SaveFormatController;
  never: NeverList;
  /** The active document's path and name, or null. */
  active(): { path: string; name: string } | null;
  /** Asks to turn every file on again: true to go on. */
  confirmResetAll(count: number): Promise<boolean>;
  /** Says it is done: for the file (its name) or for every file (their number). */
  done(what: "file" | "all", value: string): void;
}

/** Turn On Again for This File / for All Files (THINK decision 5). */
export function saveFormatCommands(ctx: SaveFormatCommandsContext): CommandHandlers {
  return {
    "files.saveFormat.resetFile": {
      run: async () => {
        const doc = ctx.active();
        if (!doc) return;
        await ctx.controller.resetFile(doc.path);
        ctx.done("file", doc.name);
      },
      // The list is read on first need (a save, or here), not at start.
      when: () => {
        void ctx.never.load();
        const doc = ctx.active();
        return doc !== null && ctx.never.has(doc.path);
      },
    },
    "files.saveFormat.resetAll": {
      run: async () => {
        if (!(await ctx.confirmResetAll(ctx.never.size))) return;
        const count = await ctx.controller.resetAll();
        ctx.done("all", String(count));
      },
      when: () => {
        void ctx.never.load();
        return ctx.never.size > 0;
      },
    },
  };
}
