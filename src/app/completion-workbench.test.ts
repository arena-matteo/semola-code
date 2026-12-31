// The autocomplete in the mounted workbench (m1-autocomplete-basic, THINK decisions 3-5 and 9): a
// list while typing, its keys, Trigger Suggest, the settings applied at once and the language of
// the document followed. No word is logged.
import { completionStatus, currentCompletions } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { completedAs } from "../lib/editor/completion";
import {
  AUTOCOMPLETE_SETTING,
  LEARNED_SETTING,
  setCompletionSettings,
} from "../lib/editor/completion-options";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { highlightedAs } from "../lib/editor/highlight";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import type { AppInfo, ReadResult } from "../lib/ipc/types";
import { learning } from "../lib/languages";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";
import { createLayoutStore } from "./layout/store";
import Workbench from "./Workbench.svelte";

const logEvent = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}));
vi.mock("../lib/log", async (original) => ({
  ...(await original<typeof import("../lib/log")>()),
  logEvent,
}));

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

const read = (text: string): ReadResult => ({
  text,
  encoding: "UTF-8",
  hadBom: false,
  hadErrors: false,
  eol: "lf",
  mixedEol: false,
  isBinary: false,
  size: text.length,
});

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let docs: DocumentsStore;
let commands: CommandRegistry;
let settings: SettingsStore;

beforeEach(() => {
  settings = createSettingsStore({ read: async () => ({}), write: async () => undefined });
  setCompletionSettings((key, language) => settings.getFor(key, language));
  logEvent.mockClear();
});

afterEach(async () => {
  if (app) await unmount(app);
  app = null;
  target.remove();
  clearMocks();
  setCompletionSettings(null);
  setCurrentLocale("en");
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const view = () => EditorView.findFromDOM(target.querySelector<HTMLElement>(".cm-editor")!)!;
const shown = () => currentCompletions(view().state).map((c) => c.label);
const list = () => target.querySelector<HTMLElement>(".cm-tooltip-autocomplete");
/** The package ignores a key within 75 ms of the list's opening. */
const patience = () => new Promise((resolve) => setTimeout(resolve, 100));

async function open(path: string, text: string, { mac = false } = {}) {
  mockIPC((cmd) => {
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    return cmd === "read_file" ? read(text) : null;
  });
  docs = createDocumentsStore();
  commands = createCommandRegistry();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: () => undefined,
      mac,
      documents: docs,
      commands,
    },
  });
  flushSync();
  await docs.openPath(path);
  await settle();
  // The autocomplete is loaded with the document.
  await vi.waitFor(() => expect(completedAs(view().state)).not.toBeNull());
  view().dispatch({ selection: { anchor: view().state.doc.length } });
}

function type(text: string) {
  for (const char of text) {
    view().dispatch({ ...view().state.replaceSelection(char), userEvent: "input.type" });
  }
}

const press = (init: KeyboardEventInit) => {
  view().contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
  );
  flushSync();
};

describe("autocomplete in the workbench", () => {
  it("typing `de` in a Python file offers `def`, and Tab writes it", async () => {
    await open("/w/main.py", "");
    type("de");
    await vi.waitFor(() => expect(shown()[0]).toBe("def"));
    expect(list()!.querySelector("ul")!.getAttribute("role")).toBe("listbox");
    expect(list()!.querySelector("ul")!.getAttribute("aria-label")).toBe("Completions");
    expect(list()!.querySelector("li")!.textContent).toContain("keyword");
    await patience();
    press({ key: "Tab", code: "Tab" });
    expect(view().state.doc.toString()).toBe("def");
    expect(list()).toBeNull();
    const logged = JSON.stringify(logEvent.mock.calls);
    expect(logged).toContain('"completion.accept",{"language":"python","source":"keyword"}');
    expect(logged).not.toContain('"def"');
  });

  it("speaks Italian", async () => {
    setCurrentLocale("it");
    await open("/w/main.py", "");
    type("de");
    await vi.waitFor(() => expect(shown()[0]).toBe("def"));
    expect(list()!.querySelector("ul")!.getAttribute("aria-label")).toBe("Suggerimenti");
    expect(list()!.querySelector("li")!.textContent).toContain("parola chiave");
  });

  it("Ctrl+Space asks for the list, also in a text file where it does not come by itself", async () => {
    await open("/w/notes.txt", "wonderful\n");
    type("won");
    await patience();
    await patience();
    expect(list()).toBeNull();
    press({ key: " ", code: "Space", ctrlKey: true });
    await vi.waitFor(() => expect(shown()).toEqual(["wonderful"]));
  });

  it("Option+Esc asks for it on macOS, and the command is in the palette", async () => {
    await open("/w/main.py", "", { mac: true });
    press({ key: "Escape", code: "Escape", altKey: true });
    await vi.waitFor(() => expect(shown()).toContain("def"));
    press({ key: "Escape", code: "Escape" });
    expect(completionStatus(view().state)).toBeNull();
    expect(await commands.run("editor.action.triggerSuggest", "palette")).toBe(true);
    await vi.waitFor(() => expect(shown()).toContain("def"));
  });

  it("the setting turns everything off and on at once, also for one language", async () => {
    await open("/w/main.py", "");
    settings.setLayer("user", { [AUTOCOMPLETE_SETTING]: false });
    type("de");
    await patience();
    await patience();
    expect(list()).toBeNull();
    expect(commands.enabled("editor.action.triggerSuggest")).toBe(false);
    settings.setLayer("user", {
      [AUTOCOMPLETE_SETTING]: false,
      "[python]": { [AUTOCOMPLETE_SETTING]: true },
    });
    expect(commands.enabled("editor.action.triggerSuggest")).toBe(true);
    type("f");
    view().dispatch({ changes: { from: 0, to: 3 }, userEvent: "delete.backward" });
    type("de");
    await vi.waitFor(() => expect(shown()).toContain("def"));
    settings.setLayer("user", { "[python]": { [AUTOCOMPLETE_SETTING]: false } });
    expect(commands.enabled("editor.action.triggerSuggest")).toBe(false);
  });

  it("the learned words have their own setting", async () => {
    await learning.recordCorrection("ext:.x", "text", "python", "zebrafish = 1");
    await open("/w/main.py", "");
    type("ze");
    await vi.waitFor(() => expect(shown()).toContain("zebrafish"));
    settings.setLayer("user", { [LEARNED_SETTING]: false });
    view().dispatch({ changes: { from: 0, to: 2 }, userEvent: "delete.backward" });
    press({ key: " ", code: "Space", ctrlKey: true });
    await vi.waitFor(() => expect(shown()).toContain("def"));
    expect(shown()).not.toContain("zebrafish");
    await learning.clear(null);
  });

  it("follows the document's language when the user changes it", async () => {
    await open("/w/main.py", "");
    docs.setLanguageOverride(docs.current()!.id, "sql");
    await vi.waitFor(() => expect(completedAs(view().state)).toBe("sql"));
    press({ key: " ", code: "Space", ctrlKey: true });
    await vi.waitFor(() => expect(shown()).toContain("select"));
    expect(shown()).not.toContain("def");
  });

  it("F7: Escape closes the list and leaves the find box open", async () => {
    await open("/w/main.py", "");
    await commands.run("actions.find", "palette");
    await settle();
    view().focus();
    type("de");
    await vi.waitFor(() => expect(shown()).toContain("def"));
    press({ key: "Escape", code: "Escape" });
    expect(list()).toBeNull();
    expect(target.querySelector(".find-widget")).not.toBeNull();
    press({ key: "Escape", code: "Escape" });
    expect(target.querySelector(".find-widget")).toBeNull();
  });

  it("F12: a list left open is closed when the user comes back to the tab", async () => {
    await open("/w/main.py", "");
    const first = docs.current()!.id;
    type("de");
    await vi.waitFor(() => expect(shown()).toContain("def"));
    await docs.openPath("/w/other.py");
    await settle();
    docs.activate(first);
    await settle();
    expect(view().state.doc.toString()).toBe("de");
    expect(completionStatus(view().state)).toBeNull();
  });

  it("F13: the last language wins when one loads slower than the next", async () => {
    await open("/w/main.py", "");
    const id = docs.current()!.id;
    docs.setLanguageOverride(id, "vue");
    flushSync();
    docs.setLanguageOverride(id, "text");
    flushSync();
    for (let i = 0; i < 10; i++) await patience();
    expect(completedAs(view().state)).toBe("text");
    expect(highlightedAs(view().state)).toBeNull();
  });
});
