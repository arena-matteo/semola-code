// Documents carry their language (m1-language-registry, THINK decision 4): detected when read
// (open, reopen, reload, a large file once read) and on Save As, with the learned step;
// `doc.language {id, by}` is logged, without path or text.
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createDocumentsStore, detectDocumentLanguage } from "./documents";
import { associations, learning } from "../languages";
import type { ReadResult } from "../ipc/types";

type Args = Record<string, unknown>;

const file = (text: string): ReadResult => ({
  text,
  encoding: "UTF-8",
  hadBom: false,
  eol: "lf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: text.length,
});

/** A fake backend: `files` maps paths to texts; records log events and writes. */
function backend(files: Record<string, string>, extra: Record<string, (a: Args) => unknown> = {}) {
  const events: string[] = [];
  mockIPC(async (cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") {
      events.push(String(args.message));
      return null;
    }
    if (cmd in extra) return extra[cmd]!(args);
    switch (cmd) {
      case "read_file":
        return file(files[args.path as string] ?? "");
      case "write_file":
        files[args.path as string] = args.text as string;
        return { size: (args.text as string).length };
      case "pick_save_file":
        return "/d/renamed.py";
      case "set_dirty":
        return null;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
  const languageEvents = () => events.filter((e) => e.startsWith("doc.language"));
  return { events, languageEvents };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(async () => {
  clearMocks();
  learning.setEnabled(true);
  associations.set({});
});

describe("document language", () => {
  it.each([
    ["/d/main.py", "print(1)\n", "python", "extension"],
    ["/d/Dockerfile", "FROM alpine\n", "dockerfile", "filename"],
    ["/d/run", "#!/usr/bin/env python3\nprint(1)\n", "python", "shebang"],
    [
      "/d/shapes.h",
      "#include <vector>\nclass Shape {\npublic:\n  int sides;\n};\n",
      "cpp",
      "heuristics",
    ],
    ["/d/plain.h", "int add(int a, int b);\n", "c", "heuristics"],
    ["/d/notes", "just some words\n", "text", "plain"],
    ["/d/data", '{"a": 1}\n', "json", "sniff"],
  ])("%s -> %s by %s, logged without path or text", async (path, text, id, by) => {
    const io = backend({ [path]: text });
    const docs = createDocumentsStore();
    await docs.openPath(path);
    expect(docs.current()).toMatchObject({ language: id, languageBy: by });
    await tick();
    expect(io.languageEvents()).toEqual([`doc.language {"id":"${id}","by":"${by}"}`]);
  });

  it("detects again on reload and reopen, with the new text", async () => {
    const files = { "/d/run": "echo hi\n" };
    const io = backend(files);
    const docs = createDocumentsStore();
    await docs.openPath("/d/run");
    expect(docs.current()!.language).toBe("text");
    files["/d/run"] = "#!/bin/bash\necho hi\n";
    await docs.reload(docs.current()!.id);
    expect(docs.current()).toMatchObject({ language: "shell", languageBy: "shebang" });
    files["/d/run"] = "#!/usr/bin/env ruby\nputs 1\n";
    await docs.reopenWithEncoding(docs.current()!.id, "UTF-8");
    expect(docs.current()).toMatchObject({ language: "ruby", languageBy: "shebang" });
    await tick();
    expect(io.languageEvents()).toHaveLength(3);
  });

  it("Save As to another name detects from the new name; Save keeps the language", async () => {
    backend({ "/d/script.txt": "print(1)\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/d/script.txt");
    expect(docs.current()!.language).toBe("text");
    await docs.save("print(2)\n");
    expect(docs.current()!.language).toBe("text");
    await expect(docs.saveAs("print(2)\n")).resolves.toBe("saved");
    expect(docs.current()).toMatchObject({
      path: "/d/renamed.py",
      language: "python",
      languageBy: "extension",
    });
  });

  it("a large file: from the name at once, from the text once read", async () => {
    let sent = 0;
    backend(
      {},
      {
        read_file: () => ({
          large: true,
          id: 1,
          size: 30,
          encoding: "UTF-8",
          hadBom: false,
          isBinary: false,
        }),
        read_file_chunk: () => {
          sent++;
          return {
            text: sent === 1 ? "#include <string>\n" : "std::string s;\n",
            done: sent === 2,
            bytesRead: sent * 15,
            size: 30,
            eol: sent === 2 ? "lf" : null,
            mixedEol: sent === 2 ? false : null,
            hadErrors: false,
          };
        },
      },
    );
    const docs = createDocumentsStore();
    await docs.openPath("/d/big.h");
    expect(docs.current()).toMatchObject({ language: "c", languageBy: "heuristics" });
    for (let i = 0; i < 10 && docs.current()!.large?.loading; i++)
      await new Promise((r) => setTimeout(r, 5));
    expect(docs.current()).toMatchObject({
      large: { loading: false },
      language: "cpp",
      languageBy: "heuristics",
    });
  });

  it("uses the user's past corrections (the learned step), not when learning is off", async () => {
    const memory: Record<string, unknown>[] = [];
    backend(
      {},
      {
        write_settings: (a) => void memory.push(a.json as Record<string, unknown>),
        read_settings: () => ({}),
      },
    );
    await learning.load();
    const text =
      "proc area(w, h: int): int = w * h\nproc perimeter(w, h: int): int = 2 * (w + h)\n";
    await learning.recordCorrection("ext:.pl", "perl", "nim", text);
    expect(memory).toHaveLength(1);
    expect(detectDocumentLanguage("/d/shapes.pl", text)).toEqual({
      language: "nim",
      languageBy: "learned",
      languageOverride: null,
    });
    learning.setEnabled(false);
    expect(detectDocumentLanguage("/d/shapes.pl", text).languageBy).not.toBe("learned");
    learning.setEnabled(true);
    await learning.clear(null);
  });

  // m1-language-picker (THINK decisions 4, 5): the choice wins over detection everywhere.
  it("files.associations: the file's own entry, else its extension; by override", async () => {
    const io = backend({ "/d/a.txt": "x\n", "/d/b.txt": "x\n", "/d/c.md": "x\n" });
    associations.set({ "/d/a.txt": "yaml", "*.TXT": "json" });
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.txt");
    expect(docs.current()).toMatchObject({ language: "yaml", languageBy: "override" });
    await docs.openPath("/d/b.txt");
    expect(docs.current()).toMatchObject({ language: "json", languageBy: "override" });
    await docs.openPath("/d/c.md");
    expect(docs.current()!.languageBy).not.toBe("override");
    expect(io.languageEvents().join("\n")).not.toContain("/d/");
  });

  it("a changed setting decides the open documents' languages again", async () => {
    backend({ "/d/a.txt": "x\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.txt");
    expect(docs.current()!.language).toBe("text");
    associations.set({ "*.txt": "json" });
    docs.redetectLanguages();
    expect(docs.current()).toMatchObject({ language: "json", languageBy: "override" });
    associations.set({});
    docs.redetectLanguages();
    expect(docs.current()!.language).toBe("text");
    expect(docs.current()!.languageBy).not.toBe("override");
  });

  it("the session choice wins over associations, survives a reload, is dropped by Save As", async () => {
    const files = { "/d/a.txt": "x\n" };
    backend(files);
    associations.set({ "*.txt": "json" });
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.txt");
    const id = docs.current()!.id;
    docs.setLanguageOverride(id, "yaml");
    expect(docs.current()).toMatchObject({
      language: "yaml",
      languageBy: "override",
      languageOverride: "yaml",
    });
    files["/d/a.txt"] = "y\n";
    await docs.reload(id);
    expect(docs.current()).toMatchObject({ language: "yaml", languageOverride: "yaml" });
    await docs.saveAs("y\n");
    expect(docs.current()).toMatchObject({
      path: "/d/renamed.py",
      language: "python",
      languageOverride: null,
    });
  });

  it("clearing the session choice falls back to detection; unknown ids are ignored", async () => {
    backend({ "/d/a.txt": "x\n" });
    associations.set({ "*.txt": "no-such-language" });
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.txt");
    expect(docs.current()!.languageBy).not.toBe("override");
    const id = docs.current()!.id;
    docs.setLanguageOverride(id, "json");
    expect(docs.latestText(id)).toBe("x\n");
    docs.setLanguageOverride(id, null);
    expect(docs.current()).toMatchObject({ language: "text", languageOverride: null });
  });
});
