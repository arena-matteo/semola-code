// The Convert commands and the context menu of the editor in the mounted workbench
// (m1-text-conversions, AC2), with the real editor and a fake back end.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorSelection } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { CONVERT_COMMANDS, CONVERT_LIMIT, convertText } from "./commands/convert";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { realSettingsIo } from "../lib/settings/app";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import type { AppInfo } from "../lib/ipc/types";

beforeAll(() => {
  // jsdom has no layout: CodeMirror only needs these to exist.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown>;
let target: HTMLElement;
let docs: DocumentsStore;
let commands: CommandRegistry;
let settings: SettingsStore;
let logged: [string, unknown][];
/** What the file on the disk is. */
let file: Record<string, unknown>;
const clipboard = { readText: vi.fn(), writeText: vi.fn() };

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const text = () => view().state.doc.toString();
const run = async (id: string) => {
  const ran = await commands.run(`editor.action.${id}`, "palette");
  await settle();
  return ran;
};
const select = (...ranges: [number, number][]) =>
  view().dispatch({
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
  });
const selected = () =>
  view().state.selection.ranges.map(({ from, to }) => view().state.sliceDoc(from, to));
const status = () => q(".status-bar, footer")!.textContent!;
const outcome = () => logged.filter(([name]) => name === "convert.run").at(-1)?.[1];

async function open(content: string, more: Record<string, unknown> = {}, path = "/w/a.txt") {
  file = { text: content, size: content.length, ...more };
  await docs.openPath(path);
  await settle();
}

beforeEach(async () => {
  logged = [];
  clipboard.readText.mockReset().mockResolvedValue("");
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  mockIPC((cmd) => {
    switch (cmd) {
      case "read_file":
        return {
          encoding: "UTF-8",
          hadBom: false,
          eol: "lf",
          isBinary: false,
          hadErrors: false,
          mixedEol: false,
          ...file,
        };
      case "read_settings":
        return {};
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        throw { code: "Internal", message: "no log" };
      default:
        return null;
    }
  });
  docs = createDocumentsStore();
  commands = createCommandRegistry(() => undefined);
  settings = createSettingsStore(realSettingsIo);
  await settings.load();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (name: string, fields: unknown) => void logged.push([name, fields]),
      mac: false,
      documents: docs,
      commands,
      settings,
      content: () => undefined,
    },
  });
  flushSync();
});

afterEach(async () => {
  setCurrentLocale("en");
  await unmount(app);
  target.remove();
  clearMocks();
});

describe("Convert commands", () => {
  it("convert the selection there and back, each undone in one step", async () => {
    await open("say perché now");
    select([4, 10]);
    await run("base64Encode");
    expect(text()).toBe("say cGVyY2jDqQ== now");
    expect(selected()).toEqual(["cGVyY2jDqQ=="]);
    await run("base64Decode");
    expect(text()).toBe("say perché now");
    undo(view());
    expect(text()).toBe("say cGVyY2jDqQ== now");
    undo(view());
    expect(text()).toBe("say perché now");
    expect(selected()).toEqual(["perché"]);
    await run("urlEncode");
    expect(text()).toBe("say perch%C3%A9 now");
    await run("urlDecode");
    expect(text()).toBe("say perché now");
    expect(outcome()).toEqual({ kind: "urlDecode", outcome: "replaced", ranges: 1 });
    expect(JSON.stringify(logged)).not.toContain("perch");
  });

  it("without a selection convert the whole document", async () => {
    await open("a\nb");
    await run("base64Encode");
    expect(text()).toBe("YQpi");
    await run("base64Decode");
    expect(text()).toBe("a\nb");
  });

  it("several selections are converted each on its own, in one step", async () => {
    await open("foo-fo-f");
    select([0, 3], [4, 6], [7, 8]);
    await run("base64Encode");
    expect(text()).toBe("Zm9v-Zm8=-Zg==");
    expect(selected()).toEqual(["Zm9v", "Zm8=", "Zg=="]);
    undo(view());
    expect(text()).toBe("foo-fo-f");
  });

  it("an error in one selection changes nothing and says where it is", async () => {
    await open("Zm9v\nZm9v Zm*v");
    select([0, 4], [10, 14]);
    await run("base64Decode");
    expect(text()).toBe("Zm9v\nZm9v Zm*v");
    expect(status()).toContain("line 2, column 8");
    expect(outcome()).toEqual({ kind: "base64Decode", outcome: "character", ranges: 2 });
    expect(docs.current()!.dirty).toBe(false);
    await open("100%", {}, "/w/b.txt");
    await run("urlDecode");
    expect(text()).toBe("100%");
    expect(status()).toContain("line 1, column 4");
  });

  it("bytes that are not text never enter the document", async () => {
    await open("iVBORw==");
    await run("base64Decode");
    expect(text()).toBe("iVBORw==");
    expect(outcome()).toMatchObject({ outcome: "binary" });
  });

  it("the result opens in a new tab when the setting says so", async () => {
    await settings.update("convert.output", "newTab");
    await open("foo bar", { eol: "crlf" });
    select([0, 3], [4, 7]);
    await run("base64Encode");
    expect(docs.current()).toMatchObject({ name: "Untitled-1", eol: "crlf", dirty: true });
    expect(text()).toBe("Zm9v\nYmFy");
    await docs.openPath("/w/a.txt");
    await settle();
    expect(text()).toBe("foo bar");
    expect(docs.current()!.dirty).toBe(false);
  });

  it("padding and strict decoding follow their settings", async () => {
    await open("f");
    await settings.update("convert.base64Padding", false);
    await run("base64Encode");
    expect(text()).toBe("Zg");
    await settings.update("convert.base64Strict", true);
    await run("base64Decode");
    expect(text()).toBe("Zg");
    await settings.update("convert.base64Strict", false);
    await run("base64Decode");
    expect(text()).toBe("f");
  });

  it("the bytes have the line endings of the file; decoded ones become the document's", () => {
    const options = { padding: true, strict: false };
    for (const [eol, encoded] of [
      ["lf", "a%0Ab"],
      ["crlf", "a%0D%0Ab"],
      ["cr", "a%0Db"],
    ] as const) {
      const given = { ...options, eol };
      expect(convertText("urlEncode", "a\nb", given)).toEqual({ kind: "text", text: encoded });
      expect(convertText("urlDecode", encoded, given)).toEqual({ kind: "text", text: "a\nb" });
      // The place of an error is the one in the document.
      expect(convertText("urlEncode", "a\n\nb\ud83d", given)).toEqual({
        kind: "error",
        error: { reason: "surrogate", at: 4 },
      });
    }
  });

  it("are off without a document and in a binary file, and say when there is nothing", async () => {
    expect(commands.enabled("editor.action.base64Encode")).toBe(false);
    await open("");
    await run("base64Encode");
    expect(status()).toContain("no text to convert");
    file = { text: "a\0b", isBinary: true, size: 3 };
    await docs.openPath("/w/b.bin");
    await settle();
    for (const id of Object.keys(CONVERT_COMMANDS)) expect(commands.enabled(id), id).toBe(false);
  });

  it("too much text is refused", async () => {
    await open("a".repeat(CONVERT_LIMIT + 1));
    await run("urlEncode");
    expect(status()).toContain("At most 10 MB");
    expect(outcome()).toMatchObject({ outcome: "large" });
  });
});

describe("context menu of the editor", () => {
  const items = () => [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const item = (id: string) => items().find((i) => i.dataset.action === id)!;
  const rightClick = async () => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    q(".cm-content")!.dispatchEvent(event);
    await settle();
    return event;
  };
  /** With the keys the selection stays as it is; jsdom has no places for the mouse. */
  const openMenu = async () => {
    const init = { key: "F10", shiftKey: true, bubbles: true };
    q(".cm-content")!.dispatchEvent(new KeyboardEvent("keydown", init));
    await settle();
  };
  const click = async (id: string) => {
    item(id).click();
    await settle();
  };

  it("opens with a right click and with the keys, and gives the focus back", async () => {
    await open("foo");
    expect((await rightClick()).defaultPrevented).toBe(true);
    expect(items().map((i) => i.textContent!.trim())).toEqual([
      "Cut",
      "Copy",
      "Paste",
      "Select All",
      "Base64 Encode",
      "Base64 URL-safe Encode",
      "Base64 Decode",
      "URL Encode",
      "URL Decode",
    ]);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    q('[role="menu"]')!.dispatchEvent(escape);
    await settle();
    expect(items()).toEqual([]);
    expect(document.activeElement).toBe(q(".cm-content"));
    for (const init of [{ key: "ContextMenu" }, { key: "F10", shiftKey: true }]) {
      q(".cm-content")!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }));
      await settle();
      expect(items()).toHaveLength(9);
      q('[role="menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await settle();
    }
    setCurrentLocale("it");
    await rightClick();
    expect(item("editor.action.base64Decode").textContent!.trim()).toBe("Decodifica da Base64");
  });

  it("converts, selects all, copies, cuts and pastes", async () => {
    await open("foo");
    await openMenu();
    expect(item("cut").getAttribute("aria-disabled")).toBe("true");
    expect(item("copy").getAttribute("aria-disabled")).toBe("true");
    await click("selectAll");
    expect(selected()).toEqual(["foo"]);
    await commands.run("editor.action.base64Encode", "button");
    await settle();
    expect(text()).toBe("Zm9v");
    select([0, 4]);
    await openMenu();
    await click("copy");
    expect(clipboard.writeText).toHaveBeenLastCalledWith("Zm9v");
    expect(text()).toBe("Zm9v");
    select([1, 3]);
    await openMenu();
    await click("cut");
    expect(clipboard.writeText).toHaveBeenLastCalledWith("m9");
    expect(text()).toBe("Zv");
    clipboard.readText.mockResolvedValue("1\r\n2");
    select([1, 1]);
    await openMenu();
    await click("paste");
    expect(text()).toBe("Z1\n2v");
  });

  it("says which key to use when the system refuses the clipboard", async () => {
    await open("foo");
    clipboard.readText.mockRejectedValue(new Error("no"));
    clipboard.writeText.mockRejectedValue(new Error("no"));
    await openMenu();
    await click("paste");
    expect(status()).toContain("Ctrl+V");
    select([0, 3]);
    await openMenu();
    await click("copy");
    expect(text()).toBe("foo");
  });
});
