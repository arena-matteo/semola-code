import { afterEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { languageById } from "../languages";
import type { DetectedBy } from "../languages/detect";
import {
  createNeverList,
  createSaveFormat,
  extensionOf,
  NEVER_LIMIT,
  saveFormatCommands,
  suggestName,
  type NeverIo,
  type RenameOutcome,
  type SaveFormatDocument,
} from "./save-format";
import { createDocumentsStore } from "./documents";
import type { ReadResult } from "../ipc/types";

const doc = (
  name: string,
  language: string,
  by: DetectedBy,
  over: Partial<SaveFormatDocument> = {},
): SaveFormatDocument => ({
  path: `/w/${name}`,
  name,
  language: languageById(language),
  languageBy: by,
  languageOverride: by === "override" ? language : null,
  large: false,
  readOnly: false,
  ...over,
});

describe("suggestName: the decision table", () => {
  it.each<[string, string, DetectedBy, Partial<SaveFormatDocument>, string | null]>([
    // No extension, a confident step: the language's save extension.
    ["data", "json", "sniff", {}, "data.json"],
    ["build", "python", "shebang", {}, "build.py"],
    ["notes", "markdown", "learned", {}, "notes.md"],
    ["page", "html", "sniff", {}, "page.html"],
    // Another extension, the user's session choice: replaced.
    ["notes.txt", "json", "override", {}, "notes.json"],
    ["config.conf", "yaml", "override", {}, "config.yml"],
    ["archive.tar.txt", "json", "override", {}, "archive.tar.json"],
    // An extension of the language is fine (.yml or .yaml for YAML).
    ["conf.yaml", "yaml", "override", {}, null],
    ["data.JSON", "json", "override", {}, null],
    // Not confident: what the name says, popularity or nothing.
    ["data.json", "json", "extension", {}, null],
    ["Dockerfile", "dockerfile", "filename", {}, null],
    ["x.h", "c", "fallback", {}, null],
    ["notes", "text", "plain", {}, null],
    // An association (override without a session choice): the user mapped the name.
    ["app.conf", "ini", "override", { languageOverride: null }, null],
    // A language's known file name, a dot file, large or read-only: nothing.
    ["Makefile", "makefile", "override", {}, null],
    [".env", "shell", "override", {}, ".env.sh"],
    ["big", "json", "sniff", { large: true }, null],
    ["bin", "json", "sniff", { readOnly: true }, null],
  ])("%s as %s by %s → %s", (name, language, by, over, expected) => {
    expect(suggestName(doc(name, language, by, over))?.name ?? null).toBe(expected);
  });

  it("says why: no extension or another one", () => {
    expect(suggestName(doc("data", "json", "sniff"))).toEqual({
      name: "data.json",
      extension: ".json",
      reason: "noExtension",
    });
    expect(suggestName(doc("a.txt", "json", "override"))?.reason).toBe("otherExtension");
  });

  it("extensionOf ignores dot files and a final dot", () => {
    expect([
      extensionOf("a.b.c"),
      extensionOf(".env"),
      extensionOf("x."),
      extensionOf("x"),
    ]).toEqual([".c", null, null, null]);
  });
});

function memoryIo(initial: unknown = {}) {
  let stored: unknown = initial;
  const writes: unknown[] = [];
  const io: NeverIo = {
    read: async () => stored,
    write: async (json) => {
      stored = json;
      writes.push(json);
    },
  };
  return { io, writes, stored: () => stored };
}

describe("the Never list", () => {
  it("loads, adds, removes and clears, writing save-format.json each time", async () => {
    const m = memoryIo({ version: 1, never: ["/w/a", 7, "/w/a"] });
    const list = createNeverList(m.io, () => undefined);
    await list.load();
    expect([list.has("/w/a"), list.size]).toEqual([true, 1]);
    await list.add("/w/b");
    await list.remove("/w/a");
    expect(m.stored()).toEqual({ version: 1, never: ["/w/b"] });
    await list.remove("/w/none");
    expect(m.writes).toHaveLength(2);
    await list.clear();
    expect(m.stored()).toEqual({ version: 1, never: [] });
  });

  it("keeps the newest 500 and starts empty from a broken file", async () => {
    const m = memoryIo({ never: Array.from({ length: NEVER_LIMIT }, (_, i) => `/f${i}`) });
    const list = createNeverList(m.io, () => undefined);
    await list.add("/new");
    expect([list.size, list.has("/f0"), list.has("/f1"), list.has("/new")]).toEqual([
      NEVER_LIMIT,
      false,
      true,
      true,
    ]);
    const broken = createNeverList(
      { read: () => Promise.reject(new Error("no file")), write: async () => undefined },
      () => undefined,
    );
    await broken.load();
    expect(broken.size).toBe(0);
  });

  it("reports a failed write without throwing", async () => {
    const onError = vi.fn();
    const list = createNeverList(
      { read: async () => ({}), write: () => Promise.reject(new Error("disk full")) },
      onError,
    );
    await list.add("/w/a");
    expect(onError).toHaveBeenCalled();
    expect(list.has("/w/a")).toBe(true);
  });
});

function controller(docs: Record<number, SaveFormatDocument>, renames: RenameOutcome[] = []) {
  const m = memoryIo();
  const never = createNeverList(m.io, () => undefined);
  const log = vi.fn();
  const rename = vi.fn(async () => renames.shift() ?? "renamed");
  const confirmReplace = vi.fn(async () => true);
  const c = createSaveFormat({
    document: (id) => (docs[id] ? { id, ...docs[id]! } : null),
    never,
    rename,
    confirmReplace,
    log,
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { c, never, log, rename, confirmReplace, settle, m };
}

describe("the save-format bar", () => {
  it("asks after a save, then Keep hides it for the session", async () => {
    const h = controller({ 1: doc("data", "json", "sniff") });
    h.c.saved(1);
    await h.settle();
    expect(get(h.c)).toEqual({
      id: 1,
      state: "ask",
      name: "data",
      newName: "data.json",
      language: "JSON",
    });
    expect(h.log).toHaveBeenCalledWith("saveFormat.suggest", {
      language: "json",
      by: "sniff",
      reason: "noExtension",
    });
    h.c.keep();
    expect(get(h.c)).toBeNull();
    h.c.saved(1);
    await h.settle();
    expect(get(h.c)).toBeNull();
    expect(h.c.suggestionFor(1)).toBeNull();
    expect(h.log).toHaveBeenCalledWith("saveFormat.choice", { choice: "keep" });
  });

  it("Never turns it off for the file (kept), Undo turns it on again", async () => {
    const h = controller({ 1: doc("data", "json", "sniff") });
    h.c.saved(1);
    await h.settle();
    await h.c.never();
    expect(get(h.c)?.state).toBe("off");
    expect(h.m.stored()).toEqual({ version: 1, never: ["/w/data"] });
    expect(h.c.suggestionFor(1)).toBeNull();
    await h.c.undo();
    expect(get(h.c)?.state).toBe("ask");
    expect(h.m.stored()).toEqual({ version: 1, never: [] });
    expect(h.c.suggestionFor(1)?.name).toBe("data.json");
  });

  it("Rename renames; a taken name asks to replace and renames again only on Replace", async () => {
    const h = controller({ 1: doc("data", "json", "sniff") }, ["exists", "renamed"]);
    h.c.saved(1);
    await h.settle();
    await expect(h.c.renameNow()).resolves.toBe("renamed");
    expect(h.confirmReplace).toHaveBeenCalledWith("data.json");
    expect(h.rename.mock.calls).toEqual([
      [1, "data.json", false],
      [1, "data.json", true],
    ]);
    expect(get(h.c)).toBeNull();
    const k = controller({ 1: doc("data", "json", "sniff") }, ["exists"]);
    k.confirmReplace.mockResolvedValueOnce(false);
    k.c.saved(1);
    await k.settle();
    await expect(k.c.renameNow()).resolves.toBe("exists");
    expect(k.rename).toHaveBeenCalledTimes(1);
    expect(get(k.c)?.state).toBe("ask");
  });

  it("follows the shown document and goes away when it no longer fits or is turned off", async () => {
    const docs: Record<number, SaveFormatDocument> = { 1: doc("data", "json", "sniff") };
    const h = controller(docs);
    h.c.saved(1);
    await h.settle();
    h.c.refresh(1);
    expect(get(h.c)?.id).toBe(1);
    docs[1] = doc("data.json", "json", "extension");
    h.c.refresh(1);
    expect(get(h.c)).toBeNull();
    docs[1] = doc("data", "json", "sniff");
    h.c.saved(1);
    await h.settle();
    h.c.refresh(2);
    expect(get(h.c)).toBeNull();
    h.c.saved(1);
    await h.settle();
    h.c.setEnabled(false);
    expect([get(h.c), h.c.enabled, h.c.suggestionFor(1)]).toEqual([null, false, null]);
    h.c.saved(1);
    await h.settle();
    expect(get(h.c)).toBeNull();
  });

  it("the commands turn suggestions on again for the file or for all files", async () => {
    const docs: Record<number, SaveFormatDocument> = {
      1: doc("data", "json", "sniff"),
      2: doc("b", "json", "sniff"),
    };
    const h = controller(docs);
    await h.never.add("/w/data");
    await h.never.add("/w/b");
    let active: { path: string; name: string } | null = { path: "/w/data", name: "data" };
    const done = vi.fn();
    const confirmResetAll = vi.fn(async () => true);
    const commands = saveFormatCommands({
      controller: h.c,
      never: h.never,
      active: () => active,
      confirmResetAll,
      done,
    });
    const file = commands["files.saveFormat.resetFile"]!;
    const all = commands["files.saveFormat.resetAll"]!;
    expect([file.when?.(), all.when?.()]).toEqual([true, true]);
    await file.run("palette");
    expect(done).toHaveBeenCalledWith("file", "data");
    expect([h.never.has("/w/data"), file.when?.()]).toEqual([false, false]);
    active = null;
    expect(file.when?.()).toBe(false);
    confirmResetAll.mockResolvedValueOnce(false);
    await all.run("palette");
    expect(h.never.size).toBe(1);
    await all.run("palette");
    expect(confirmResetAll).toHaveBeenLastCalledWith(1);
    expect(done).toHaveBeenLastCalledWith("all", "1");
    expect([h.never.size, all.when?.()]).toEqual([0, false]);
  });
});

describe("documents.renameDocument", () => {
  afterEach(() => clearMocks());
  const json: ReadResult = {
    text: '{"a": 1}\n',
    encoding: "UTF-8",
    hadBom: false,
    eol: "lf",
    isBinary: false,
    hadErrors: false,
    mixedEol: false,
    size: 9,
  };

  function backend(rename: (args: Record<string, unknown>) => unknown) {
    const calls: [string, Record<string, unknown>][] = [];
    mockIPC((cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      if (cmd === "plugin:log|log") return null;
      calls.push([cmd, args]);
      if (cmd === "read_file") return json;
      if (cmd === "rename_file") return rename(args);
      if (cmd === "pick_save_file") return null;
      throw new Error(`unexpected ${cmd}`);
    });
    return calls;
  }

  it("follows the new name: path, name, language; the session choice goes when not needed", async () => {
    const calls = backend((args) => `/w/${String(args.newName)}`);
    const docs = createDocumentsStore();
    await docs.openPath("/w/notes.txt");
    const id = docs.current()!.id;
    docs.setLanguageOverride(id, "json");
    expect(docs.current()).toMatchObject({ language: "json", languageOverride: "json" });
    await expect(docs.renameDocument(id, "notes.json")).resolves.toBe("renamed");
    expect(docs.current()).toMatchObject({
      path: "/w/notes.json",
      name: "notes.json",
      language: "json",
      // .json is ambiguous in Linguist: its rules decide, by the name alone.
      languageBy: "heuristics",
      languageOverride: null,
    });
    expect(calls.at(-1)).toEqual([
      "rename_file",
      { path: "/w/notes.txt", newName: "notes.json", replace: false },
    ]);
  });

  it("says exists without replace, shows other errors, and Save As starts with a given name", async () => {
    const calls = backend((args) => {
      if (args.replace) throw { code: "PermissionDenied", message: "denied" };
      throw { code: "Exists", message: "taken" };
    });
    const docs = createDocumentsStore();
    await docs.openPath("/w/data");
    const id = docs.current()!.id;
    await expect(docs.renameDocument(id, "data.json")).resolves.toBe("exists");
    expect(get(docs).error).toBeNull();
    await expect(docs.renameDocument(id, "data.json", true)).resolves.toBe("failed");
    expect(get(docs).error).toMatchObject({ action: "rename", code: "PermissionDenied" });
    expect(docs.current()!.path).toBe("/w/data");
    await docs.saveAs('{"a": 1}\n', "data.json");
    expect(calls.at(-1)).toEqual([
      "pick_save_file",
      { title: "Save As", suggestedName: "data.json" },
    ]);
  });
});
