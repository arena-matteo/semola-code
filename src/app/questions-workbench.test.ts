// The in-app Save / Don't Save / Cancel question (xdg-portal-dialogs S2): used when the OS cannot
// ask it (AppInfo.nativeQuestions false, Linux without zenity), never otherwise; and the install
// question for zenity before it (S5) while the setting zenity.prompt is "ask".
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry } from "../lib/commands/registry";
import { createSettingsStore } from "../lib/settings/store";
import type { QuestionSupport } from "../lib/ipc/types";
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
let support: QuestionSupport[];
let written: Record<string, unknown>[];
let logged: [string, unknown][];

/** `prompt` is the user's zenity.prompt; "declined" keeps the install question away. */
async function render(nativeQuestions: boolean, prompt = "declined", supports?: QuestionSupport[]) {
  calls = [];
  support = supports ?? [{ native: false, installCommand: "sudo dnf install zenity" }];
  written = [];
  logged = [];
  mockIPC(
    (cmd, payload) => {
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
        case "discard_and_close":
          return null;
        case "question_support":
          return support.length > 1 ? support.shift() : support[0];
        default:
          throw new Error(`unexpected ${cmd}`);
      }
    },
    { shouldMockEvents: true },
  );
  docs = createDocumentsStore();
  const settings = createSettingsStore({
    read: async () => ({ "zenity.prompt": prompt }),
    write: async (json) => {
      written.push(json);
    },
  });
  await settings.load();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info: info(nativeQuestions),
      error: null,
      store: createLayoutStore(),
      settings,
      log: (name: string, fields?: unknown) => {
        logged.push([name, fields]);
      },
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

const install = () => document.querySelector<HTMLElement>('[aria-labelledby="zenity-title"]');
const action = (name: string) =>
  install()!.querySelector<HTMLButtonElement>(`button[data-action="${name}"]`)!;
const zenityLogs = () =>
  logged.filter(([name]) => name === "dialog.zenityPrompt").map(([, f]) => f);

describe("the install question for zenity", () => {
  it("comes first while the setting is ask, with the command; No saves declined", async () => {
    await render(false, "ask");
    closeA();
    await settle();
    expect(install()).not.toBeNull();
    expect(dialog()).toBe(install()); // the only alertdialog for now
    expect(install()!.querySelector("code")!.textContent).toBe("sudo dnf install zenity");
    expect(document.activeElement).toBe(action("copy"));
    action("decline").click();
    await settle();
    expect(install()).toBeNull();
    expect(written).toEqual([{ "zenity.prompt": "declined" }]);
    expect(zenityLogs()).toEqual([{ choice: "declined" }]);
    // Then the in-app save question.
    expect(dialog()!.querySelector("#question-title")!.textContent).toBe("Unsaved changes");
    button("cancel").click();
    await settle();
    // Declined: the next close asks only the save question.
    closeA();
    await settle();
    expect(install()).toBeNull();
    expect(dialog()).not.toBeNull();
  });

  it("Esc means later: the save question now, the install question again next time", async () => {
    await render(false, "ask");
    closeA();
    await settle();
    install()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(written).toEqual([]);
    expect(zenityLogs()).toEqual([{ choice: "later" }]);
    expect(dialog()!.querySelector("#question-title")!.textContent).toBe("Unsaved changes");
    button("cancel").click();
    await settle();
    closeA();
    await settle();
    expect(install()).not.toBeNull();
  });

  it("Check again: still missing says so; found uses the OS's question", async () => {
    await render(false, "ask", [
      { native: false, installCommand: null },
      { native: false, installCommand: null },
      { native: true, installCommand: null },
    ]);
    closeA();
    await settle();
    expect(install()!.querySelector("code")).toBeNull();
    expect(install()!.textContent).toContain("package manager");
    expect(install()!.querySelector('button[data-action="copy"]')).toBeNull();
    action("check").click();
    await settle();
    expect(install()!.querySelector('[role="status"]')!.textContent).toBe(
      "zenity is not installed yet.",
    );
    action("check").click();
    await settle();
    expect(install()).toBeNull();
    expect(dialog()).toBeNull();
    expect(calls).toContain("confirm_save");
    expect(zenityLogs()).toEqual([{ choice: "checked" }, { choice: "installed" }]);
    expect(written).toEqual([]);
  });

  it("is not shown when the OS can ask", async () => {
    await render(true, "ask");
    closeA();
    await settle();
    expect(install()).toBeNull();
    expect(calls).not.toContain("question_support");
  });
});

const closePrompt = {
  title: "Unsaved changes",
  message: "Discard the unsaved changes?",
  discard: "Discard",
  cancel: "Cancel",
};
const requestClose = async () => {
  await emit("close-requested", closePrompt);
  await settle();
};

describe("the in-app close question", () => {
  it("asks Discard / Cancel when Rust sends close-requested; Discard closes", async () => {
    await render(false);
    await requestClose();
    expect(dialog()!.querySelector("#question-message")!.textContent).toBe(
      "Discard the unsaved changes?",
    );
    expect([...dialog()!.querySelectorAll("button")].map((b) => b.dataset.answer)).toEqual([
      "discard",
      "cancel",
    ]);
    button("discard").click();
    await settle();
    expect(dialog()).toBeNull();
    expect(calls).toContain("discard_and_close");
  });

  it("Cancel keeps the window and logs it; a second request asks again", async () => {
    await render(false);
    await requestClose();
    button("cancel").click();
    await settle();
    expect(calls).not.toContain("discard_and_close");
    expect(logged).toContainEqual(["app.closeGuard", { choice: "cancel", question: "inApp" }]);
    await requestClose();
    expect(dialog()).not.toBeNull();
    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(calls).not.toContain("discard_and_close");
  });

  it("offers zenity first while the setting is ask", async () => {
    await render(false, "ask");
    await requestClose();
    expect(install()).not.toBeNull();
    action("decline").click();
    await settle();
    expect(written).toEqual([{ "zenity.prompt": "declined" }]);
    button("discard").click();
    await settle();
    expect(calls).toContain("discard_and_close");
  });
});
