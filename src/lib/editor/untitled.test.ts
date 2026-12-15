// Untitled documents in the store (m1-untitled-files, THINK decisions 1, 3 and 4).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createDocumentsStore, discardPrompt, isUntitled } from "./documents";
import { suggestSaveFormat } from "./save-format";
import { associations } from "../languages";
import type { SaveChoice } from "../ipc/types";

type Args = Record<string, unknown>;

/** A fake back end: the dialog, the write and the question answer as the test says. */
function setup() {
  const calls: [string, Args][] = [];
  const answers = {
    pick: (() => null) as () => unknown,
    write: (() => ({ size: 1 })) as () => unknown,
    ask: "cancel" as SaveChoice,
  };
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") return null;
    calls.push([cmd, args]);
    if (cmd === "pick_save_file") return answers.pick();
    if (cmd === "write_file") return answers.write();
    if (cmd === "confirm_save") return answers.ask;
    return null;
  });
  const docs = createDocumentsStore();
  const of = (name: string) => calls.filter(([cmd]) => cmd === name).map(([, args]) => args);
  return {
    docs,
    answers,
    of,
    names: () => of("pick_save_file").map((a) => a.suggestedName),
    written: () => of("write_file").map((a) => `${String(a.path)}: ${String(a.text)}`),
    doc: () => docs.current()!,
    type: (text: string) => docs.edited(text),
  };
}

/** A promise settled by the test. */
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => suggestSaveFormat.set(true));
afterEach(() => {
  vi.useRealTimers();
  clearMocks();
  associations.set({});
});

describe("untitled documents", () => {
  it("open in an active tab, named with the lowest free number", async () => {
    const { docs, doc, names } = setup();
    const first = docs.newUntitled();
    expect(doc()).toMatchObject({
      id: first,
      path: "",
      name: "Untitled-1",
      encoding: "UTF-8",
      bom: false,
      eol: "lf",
      language: "text",
      dirty: false,
      preview: false,
    });
    expect(isUntitled(doc())).toBe(true);
    docs.newUntitled();
    docs.newUntitled();
    expect(doc().name).toBe("Untitled-3");
    await docs.close(first);
    docs.newUntitled();
    expect(doc().name).toBe("Untitled-1");
    expect(names()).toEqual([]);
  });

  it("is modified only by its text: an empty one closes without a question", async () => {
    const { docs, doc, type, of } = setup();
    const id = docs.newUntitled();
    docs.setEol(id, "crlf");
    expect(doc()).toMatchObject({ eol: "crlf", dirty: false });
    type("a");
    expect(doc().dirty).toBe(true);
    expect(of("set_dirty").at(-1)).toEqual({ dirty: true, prompt: discardPrompt("Untitled-1") });
    type("");
    expect(doc().dirty).toBe(false);
    await expect(docs.close(id)).resolves.toBe("closed");
    expect(of("confirm_save")).toEqual([]);
  });

  it("has no file: not read again, reopened or renamed", async () => {
    const { docs, of } = setup();
    const id = docs.newUntitled();
    docs.edited("a");
    await docs.filesChanged([{ path: "", kind: "modified" }], true);
    await expect(docs.reload(id)).resolves.toBe("failed");
    await expect(docs.reopenWithEncoding(id, "UTF-16LE")).resolves.toBe("failed");
    await expect(docs.renameDocument(id, "a.txt")).resolves.toBe("nothing");
    expect(of("read_file")).toEqual([]);
    expect(of("rename_file")).toEqual([]);
    expect(docs.document(id)).toMatchObject({ disk: null, dirty: true });
    expect(docs.latestText(id)).toBe("a");
  });
});

describe("saving an untitled document", () => {
  it("asks for the file with the language's extension, then is a file like the others", async () => {
    const { docs, doc, answers, names, written } = setup();
    const id = docs.newUntitled();
    docs.edited('{"a": 1}');
    answers.pick = () => "/w/data.json";
    // At once after typing: the name does not wait for the detection's pause.
    await expect(docs.save('{"a": 1}')).resolves.toBe("saved");
    expect(names()).toEqual(["Untitled-1.json"]);
    expect(written()).toEqual(['/w/data.json: {"a": 1}']);
    expect(doc()).toMatchObject({
      id,
      path: "/w/data.json",
      name: "data.json",
      language: "json",
      languageBy: "heuristics",
      dirty: false,
    });
    docs.edited("{}");
    await expect(docs.save("{}")).resolves.toBe("saved");
    expect(names()).toHaveLength(1);
    expect(written().at(-1)).toBe("/w/data.json: {}");
  });

  it("proposes the plain name for plain text, and when suggestions are off", async () => {
    const { docs, names } = setup();
    docs.newUntitled();
    await expect(docs.save("hello")).resolves.toBe("cancelled");
    suggestSaveFormat.set(false);
    await docs.save('{"a": 1}');
    await docs.saveAs('{"a": 1}');
    expect(names()).toEqual(["Untitled-1", "Untitled-1", "Untitled-1"]);
  });

  it("a cancelled dialog or a failed write keeps the tab untitled with its text", async () => {
    const { docs, doc, answers, written } = setup();
    const id = docs.newUntitled();
    docs.edited("text");
    await expect(docs.save("text")).resolves.toBe("cancelled");
    expect(written()).toEqual([]);
    expect(doc()).toMatchObject({ id, path: "", dirty: true });
    answers.pick = () => "/w/a.txt";
    answers.write = () => {
      throw { code: "PermissionDenied", message: "no" };
    };
    await expect(docs.save("text")).resolves.toBe("failed");
    expect(doc()).toMatchObject({ id, path: "", name: "Untitled-1", dirty: true });
    expect(docs.latestText(id)).toBe("text");
    expect(get(docs).error).toMatchObject({ action: "save", code: "PermissionDenied" });
  });

  it("writes what was typed while the dialog was open", async () => {
    const { docs, doc, answers, written } = setup();
    docs.newUntitled();
    docs.edited("one");
    const dialog = later<string>();
    answers.pick = () => dialog.promise;
    const saving = docs.save("one");
    await tick();
    docs.edited("one two");
    dialog.resolve("/w/a.txt");
    await expect(saving).resolves.toBe("saved");
    expect(written()).toEqual(["/w/a.txt: one two"]);
    expect(doc().dirty).toBe(false);
  });

  it("shows one dialog for saves asked together", async () => {
    const { docs, answers, names, written } = setup();
    docs.newUntitled();
    docs.edited("one");
    const dialog = later<string>();
    answers.pick = () => dialog.promise;
    const saves = [docs.save("one"), docs.save("one"), docs.saveAs("one")];
    await tick();
    expect(names()).toHaveLength(1);
    dialog.resolve("/w/a.txt");
    await expect(Promise.all(saves)).resolves.toEqual(["saved", "saved", "saved"]);
    expect(names()).toHaveLength(1);
    expect(written()).toEqual(["/w/a.txt: one"]);
  });

  it("a save asked during the first write saves what was typed since", async () => {
    const { docs, doc, answers, written } = setup();
    docs.newUntitled();
    docs.edited("one");
    answers.pick = () => "/w/a.txt";
    const write = later<{ size: number }>();
    answers.write = () => write.promise;
    const first = docs.save("one");
    await vi.waitFor(() => expect(written()).toHaveLength(1));
    docs.edited("one two");
    const second = docs.save("one two");
    write.resolve({ size: 3 });
    await expect(Promise.all([first, second])).resolves.toEqual(["saved", "saved"]);
    expect(written()).toEqual(["/w/a.txt: one", "/w/a.txt: one two"]);
    expect(doc().dirty).toBe(false);
  });

  it("writes nothing when the tab was closed while the dialog was open", async () => {
    const { docs, answers, written } = setup();
    const id = docs.newUntitled();
    docs.edited("one");
    const dialog = later<string>();
    answers.pick = () => dialog.promise;
    const saving = docs.save("one");
    await tick();
    answers.ask = "discard";
    await expect(docs.close(id)).resolves.toBe("closed");
    dialog.resolve("/w/a.txt");
    await expect(saving).resolves.toBe("nothing");
    expect(written()).toEqual([]);
  });

  it("Save with Encoding asks for the file too", async () => {
    const { docs, doc, answers, of } = setup();
    const id = docs.newUntitled();
    docs.edited("one");
    answers.pick = () => "/w/a.txt";
    await expect(docs.saveWithEncoding(id, "UTF-16LE", true)).resolves.toBe("saved");
    expect(of("write_file")[0]).toMatchObject({
      path: "/w/a.txt",
      encoding: "UTF-16LE",
      bom: true,
    });
    expect(doc()).toMatchObject({ encoding: "UTF-16LE", bom: true, dirty: false });
  });
});

describe("closing an untitled document with text", () => {
  it("Cancel keeps it, Don't Save drops it, Save asks for the file", async () => {
    const { docs, doc, answers, names, written } = setup();
    const id = docs.newUntitled();
    docs.edited("one");
    await expect(docs.close(id)).resolves.toBe("cancelled");
    answers.ask = "save"; // and the dialog is cancelled
    await expect(docs.close(id)).resolves.toBe("cancelled");
    expect(names()).toEqual(["Untitled-1"]);
    expect(doc()).toMatchObject({ id, dirty: true });
    answers.pick = () => "/w/a.txt";
    await expect(docs.close(id)).resolves.toBe("closed");
    expect(written()).toEqual(["/w/a.txt: one"]);

    const other = docs.newUntitled();
    docs.edited("two");
    answers.ask = "discard";
    await expect(docs.close(other)).resolves.toBe("closed");
    expect(written()).toHaveLength(1);
    expect(docs.current()).toBeNull();
  });
});

describe("an untitled document's language", () => {
  const PAUSE = 300;

  it("is detected after a pause and sticks while the text gives none", () => {
    vi.useFakeTimers();
    const { docs, doc, type } = setup();
    docs.newUntitled();
    type('{"a": 1}');
    expect(doc().language).toBe("text");
    vi.advanceTimersByTime(PAUSE);
    expect(doc()).toMatchObject({ language: "json", languageBy: "sniff" });
    type('{"a": 1, "b'); // half typed: not valid JSON
    vi.advanceTimersByTime(PAUSE);
    expect(doc().language).toBe("json");
    type("#!/usr/bin/env python3\n");
    vi.advanceTimersByTime(PAUSE);
    expect(doc()).toMatchObject({ language: "python", languageBy: "shebang" });
    type("\n");
    vi.advanceTimersByTime(PAUSE);
    expect(doc().language).toBe("text");
  });

  it("is the user's choice when there is one, also after the first save", async () => {
    const { docs, doc, type, answers, names } = setup();
    const id = docs.newUntitled();
    docs.setLanguageOverride(id, "python");
    type('{"a": 1}');
    docs.redetectLanguages();
    answers.pick = () => "/w/script";
    await expect(docs.save('{"a": 1}')).resolves.toBe("saved");
    expect(names()).toEqual(["Untitled-1.py"]);
    expect(doc()).toMatchObject({ language: "python", languageOverride: "python" });
  });

  it("drops the choice when the new name gives that language by itself", async () => {
    const { docs, doc, answers } = setup();
    const id = docs.newUntitled();
    docs.setLanguageOverride(id, "python");
    answers.pick = () => "/w/script.py";
    await docs.save("x = 1");
    expect(doc()).toMatchObject({
      language: "python",
      languageBy: "extension",
      languageOverride: null,
    });
  });

  it("stays when files.associations changes", () => {
    vi.useFakeTimers();
    const { docs, doc, type } = setup();
    docs.newUntitled();
    type("[1]");
    vi.advanceTimersByTime(PAUSE);
    type("[1, ");
    associations.set({ "*.abc": "xml" });
    docs.redetectLanguages();
    expect(doc().language).toBe("json");
  });

  it("is not detected again once the tab is closed or the file is saved", async () => {
    vi.useFakeTimers();
    const { docs, doc, type, answers } = setup();
    const id = docs.newUntitled();
    type("");
    await docs.close(id);
    expect(() => vi.advanceTimersByTime(PAUSE)).not.toThrow();
    docs.newUntitled();
    type("plain");
    answers.pick = () => "/w/a.md";
    await docs.save("plain");
    vi.advanceTimersByTime(PAUSE);
    expect(doc()).toMatchObject({ path: "/w/a.md", language: "markdown" });
  });
});
