// The document manager's tabs (m1-tabs-documents S2): order, active tab, preview, the
// Save / Don't Save / Cancel question, close others and all, moves, and the Rust dirty flag.
import { afterEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createDocumentsStore, discardPrompt, savePrompt, type DocumentsStore } from "./documents";
import type { SaveChoice } from "../ipc/types";

type Args = Record<string, unknown>;

let calls: [string, Args][];
let events: string[];
let answers: (SaveChoice | "throw")[];
let writeFails: boolean;

function backend() {
  calls = [];
  events = [];
  answers = [];
  writeFails = false;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") {
      events.push(String(args.message));
      return null;
    }
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_file":
        return {
          text: `text of ${String(args.path)}`,
          encoding: "UTF-8",
          hadBom: false,
          eol: "lf",
          isBinary: false,
          hadErrors: false,
          mixedEol: false,
          size: 10,
        };
      case "write_file":
        if (writeFails) throw { code: "PermissionDenied", message: "denied" };
        return { size: 3, mtime: 1 };
      case "confirm_save": {
        const answer = answers.shift() ?? "cancel";
        if (answer === "throw") throw new Error("dialog failed");
        return answer;
      }
      case "set_dirty":
        return null;
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const keys = (docs: DocumentsStore) => get(docs).tabs.map((tab) => tab.key);
const names = (docs: DocumentsStore) =>
  get(docs).tabs.map((tab) => (tab.kind === "document" ? tab.doc.name : tab.kind));
const named = (cmd: string) => calls.filter(([c]) => c === cmd);

async function three() {
  const docs = createDocumentsStore();
  for (const p of ["/d/a.txt", "/d/b.txt", "/d/c.txt"]) await docs.openPath(p);
  return docs;
}

afterEach(() => clearMocks());

describe("document tabs", () => {
  it("adds new tabs right of the active one and activates them", async () => {
    backend();
    const docs = await three();
    expect(names(docs)).toEqual(["a.txt", "b.txt", "c.txt"]);
    docs.activate(keys(docs)[0]!);
    await docs.openPath("/d/n.txt");
    expect(names(docs)).toEqual(["a.txt", "n.txt", "b.txt", "c.txt"]);
    expect(get(docs).current!.name).toBe("n.txt");
    expect(get(docs).active).toBe(get(docs).current!.id);
  });

  it("keeps dirty per document and tells Rust whether any is dirty, with a count", async () => {
    backend();
    const docs = await three();
    const [a, b] = keys(docs) as number[];
    docs.activate(a!);
    docs.edited("A");
    docs.activate(b!);
    docs.edited("B");
    expect(docs.document(a!)!.dirty).toBe(true);
    expect(docs.document(b!)!.dirty).toBe(true);
    expect(get(docs).tabs.map((t) => t.kind === "document" && t.doc.dirty)).toEqual([
      true,
      true,
      false,
    ]);
    docs.edited("text of /d/b.txt"); // undone in b
    docs.activate(a!);
    docs.edited("text of /d/a.txt"); // and in a
    expect(named("set_dirty").map(([, args]) => args)).toEqual([
      { dirty: true, prompt: discardPrompt("a.txt") },
      { dirty: true, prompt: discardPrompt(["a.txt", "b.txt"]) },
      { dirty: true, prompt: discardPrompt("a.txt") },
      { dirty: false },
    ]);
    expect(discardPrompt(["a.txt", "b.txt"]).message).toBe(
      "2 files have unsaved changes. Discard them?",
    );
  });

  it("goes to the next and previous tab, wrapping", async () => {
    backend();
    const docs = await three();
    const [a, b, c] = keys(docs);
    expect(get(docs).active).toBe(c);
    docs.next();
    expect(get(docs).active).toBe(a);
    docs.previous();
    docs.previous();
    expect(get(docs).active).toBe(b);
  });

  it("moves tabs, clamped to the strip", async () => {
    backend();
    const docs = await three();
    const [a, b, c] = keys(docs);
    docs.move(c!, 0);
    expect(keys(docs)).toEqual([c, a, b]);
    docs.moveBy(c!, -1);
    expect(keys(docs)).toEqual([c, a, b]);
    docs.moveBy(c!, 1);
    expect(keys(docs)).toEqual([a, c, b]);
    docs.move(a!, 99);
    expect(keys(docs)).toEqual([c, b, a]);
    expect(get(docs).active).toBe(c); // moving does not change the active tab
  });

  it("a clean tab closes without asking; the right neighbour, else the left, becomes active", async () => {
    backend();
    const docs = await three();
    const [a, b, c] = keys(docs);
    docs.activate(b!);
    await expect(docs.close(b!)).resolves.toBe("closed");
    expect(keys(docs)).toEqual([a, c]);
    expect(get(docs).active).toBe(c);
    await docs.close(c!);
    expect(get(docs).active).toBe(a);
    await docs.close(a!);
    expect(get(docs)).toMatchObject({ tabs: [], active: null, current: null });
    expect(named("confirm_save")).toEqual([]);
    // Closing an inactive tab keeps the active one.
    await docs.openPath("/d/x.txt");
    await docs.openPath("/d/y.txt");
    await docs.close(keys(docs)[0]!);
    expect(get(docs).current!.name).toBe("y.txt");
  });

  it("asks Save / Don't Save / Cancel for a dirty tab and does what was chosen", async () => {
    backend();
    const docs = await three();
    const [, b] = keys(docs) as number[];
    docs.activate(b!);
    docs.edited("new b");
    answers = ["cancel"];
    await expect(docs.close(b!)).resolves.toBe("cancelled");
    expect(docs.document(b!)!.dirty).toBe(true);
    expect(named("confirm_save")[0]![1]).toEqual({ prompt: savePrompt("b.txt") });
    expect(savePrompt("b.txt")).toEqual({
      title: "Unsaved changes",
      message: "Do you want to save the changes you made to b.txt?",
      save: "Save",
      discard: "Don't Save",
      cancel: "Cancel",
    });
    answers = ["save"];
    const saved: string[] = [];
    docs.setOnSaved((path) => saved.push(path));
    await expect(docs.close(b!)).resolves.toBe("closed");
    expect(saved).toEqual(["/d/b.txt"]);
    expect(named("write_file")[0]![1]).toMatchObject({ path: "/d/b.txt", text: "new b" });
    expect(docs.document(b!)).toBeNull();
    docs.edited("new c"); // c is active now
    answers = ["discard"];
    const c = get(docs).active as number;
    await expect(docs.close(c)).resolves.toBe("closed");
    expect(named("write_file")).toHaveLength(1);
    expect(named("set_dirty").at(-1)![1]).toEqual({ dirty: false });
    await tick();
    expect(events.filter((e) => e.startsWith("tab.close"))).toEqual([
      'tab.close {"choice":"cancel"}',
      'tab.close {"choice":"save"}',
      'tab.close {"choice":"discard"}',
    ]);
  });

  it("a failed save keeps the tab open; a failed question counts as Cancel", async () => {
    backend();
    const docs = await three();
    const c = get(docs).active as number;
    docs.edited("x");
    writeFails = true;
    answers = ["save"];
    const saved = vi.fn();
    docs.setOnSaved(saved);
    await expect(docs.close(c)).resolves.toBe("cancelled");
    expect(saved).not.toHaveBeenCalled();
    expect(docs.document(c)!.dirty).toBe(true);
    expect(get(docs).error).toMatchObject({ action: "save", code: "PermissionDenied" });
    answers = ["throw"];
    await expect(docs.close(c)).resolves.toBe("cancelled");
    expect(docs.document(c)!.dirty).toBe(true);
  });

  it("close others and close all ask per dirty document in order and stop at Cancel", async () => {
    backend();
    const docs = await three();
    const [a, b, c] = keys(docs) as number[];
    docs.activate(a!);
    docs.edited("A");
    docs.activate(c!);
    docs.edited("C");
    docs.showSpecial("settings");
    // a: Don't Save; c: Cancel → stops with c and the settings tab left.
    answers = ["discard", "cancel"];
    await expect(docs.closeOthers(b!)).resolves.toBe("cancelled");
    expect(keys(docs)).toEqual([b, c, "settings"]);
    answers = ["save"];
    await expect(docs.closeAll()).resolves.toBe("closed");
    expect(keys(docs)).toEqual([]);
    expect(
      named("confirm_save").map(([, args]) => (args.prompt as { message: string }).message),
    ).toEqual([
      savePrompt("a.txt").message,
      savePrompt("c.txt").message,
      savePrompt("c.txt").message,
    ]);
  });

  it("previews replace each other until edited, saved or pinned", async () => {
    backend();
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.txt");
    await docs.openPath("/d/p1.txt", { preview: true });
    expect(get(docs).current).toMatchObject({ name: "p1.txt", preview: true });
    await docs.openPath("/d/p2.txt", { preview: true });
    expect(names(docs)).toEqual(["a.txt", "p2.txt"]);
    docs.pin(get(docs).current!.id);
    await docs.openPath("/d/p3.txt", { preview: true });
    expect(names(docs)).toEqual(["a.txt", "p2.txt", "p3.txt"]);
    docs.edited("typed");
    expect(get(docs).current).toMatchObject({ preview: false, dirty: true });
    await docs.openPath("/d/p4.txt", { preview: true });
    expect(names(docs)).toEqual(["a.txt", "p2.txt", "p3.txt", "p4.txt"]);
    await docs.save("saved");
    expect(get(docs).current).toMatchObject({ name: "p4.txt", preview: false });
    // An open path keeps its state when previewed again; a normal open is never a preview.
    await docs.openPath("/d/a.txt", { preview: true });
    expect(get(docs).current).toMatchObject({ name: "a.txt", preview: false });
    expect(named("read_file")).toHaveLength(5);
  });

  it("a special tab opens once, is activated, and closes without asking", async () => {
    backend();
    const docs = await three();
    docs.showSpecial("settings");
    expect(get(docs)).toMatchObject({ active: "settings", current: null });
    docs.activate(keys(docs)[0]!);
    docs.showSpecial("settings");
    expect(keys(docs).filter((k) => k === "settings")).toHaveLength(1);
    expect(get(docs).active).toBe("settings");
    expect(names(docs)).toEqual(["a.txt", "b.txt", "c.txt", "settings"]);
    await expect(docs.close("settings")).resolves.toBe("closed");
    expect(get(docs).current!.name).toBe("c.txt");
    expect(named("confirm_save")).toEqual([]);
  });
});
