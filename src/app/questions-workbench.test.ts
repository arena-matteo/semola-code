// The in-app Save / Don't Save / Cancel question (xdg-portal-dialogs S2): used when the OS cannot
// ask it (AppInfo.nativeQuestions false, Linux without zenity), never otherwise.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry } from "../lib/commands/registry";
import type { AppInfo } from "../lib/ipc/types";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const info = (nativeQuestions: boolean): AppInfo => ({
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions,
});

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: string[];
let docs: DocumentsStore;

async function render(nativeQuestions: boolean) {
  calls = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd === "get_log_info") return null;
    calls.push(cmd);
    switch (cmd) {
      case "read_file":
        return {
          text: `text of ${String(args.path)}\n`,
          encoding: "UTF-8",
          hadBom: false,
          eol: "lf",
          isBinary: false,
          hadErrors: false,
          mixedEol: false,
          size: 20,
        };
      case "write_file":
        return { size: 20, mtime: 1 };
      case "confirm_save":
        return "cancel";
      case "set_dirty":
        return null;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  docs = createDocumentsStore();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info: info(nativeQuestions),
      error: null,
      store: createLayoutStore(),
      log: () => undefined,
      mac: false,
      documents: docs,
      content: () => undefined,
      commands: createCommandRegistry(() => undefined),
    },
  });
  flushSync();
  await docs.openPath("/w/a.txt");
  await settle();
  const view = EditorView.findFromDOM(target.querySelector(".cm-editor")!)!;
  view.dispatch({ changes: { from: 0, insert: "edit " }, userEvent: "input.type" });
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (answer: string) =>
  dialog()!.querySelector<HTMLButtonElement>(`button[data-answer="${answer}"]`)!;
const tabCount = () => target.querySelectorAll('.editor-area [data-tab] [role="tab"]').length;
const closeA = () =>
  target.querySelector<HTMLButtonElement>('button.close[aria-label="Close a.txt"]')!.click();

describe("the in-app save question", () => {
  it("is asked instead of the OS's when nativeQuestions is false", async () => {
    await render(false);
    closeA();
    await settle();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector("#question-title")!.textContent).toBe("Unsaved changes");
    expect(dialog()!.querySelector("#question-message")!.textContent).toContain("a.txt");
    expect([...dialog()!.querySelectorAll("button")].map((b) => b.dataset.answer)).toEqual([
      "save",
      "discard",
      "cancel",
    ]);
    expect(document.activeElement).toBe(button("save"));
    expect(calls).not.toContain("confirm_save");
    button("discard").click();
    await settle();
    expect(dialog()).toBeNull();
    expect(tabCount()).toBe(0);
    expect(calls).not.toContain("write_file");
  });

  it("keeps the tab on Esc, and saves on Save", async () => {
    await render(false);
    closeA();
    await settle();
    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(tabCount()).toBe(1);
    closeA();
    await settle();
    button("save").click();
    await settle();
    expect(calls).toContain("write_file");
    expect(tabCount()).toBe(0);
  });

  it("keeps Tab inside the question", async () => {
    await render(false);
    closeA();
    await settle();
    const tab = (shiftKey = false) =>
      dialog()!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true }),
      );
    tab();
    expect(document.activeElement).toBe(button("discard"));
    tab();
    tab();
    expect(document.activeElement).toBe(button("save"));
    tab(true);
    expect(document.activeElement).toBe(button("cancel"));
    button("cancel").click();
    await settle();
    expect(tabCount()).toBe(1);
  });

  it("is not used when the OS can ask", async () => {
    await render(true);
    closeA();
    await settle();
    expect(dialog()).toBeNull();
    expect(calls).toContain("confirm_save");
    expect(tabCount()).toBe(1);
  });
});
