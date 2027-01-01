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
import { bytesAsText } from "../lib/ipc/files";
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
/** The answer of the save dialog, and what was written. */
let picked: string | null;
let written: Record<string, unknown>[];
let writeError: string | null;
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
  picked = null;
  written = [];
  writeError = null;
  clipboard.readText.mockReset().mockResolvedValue("");
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  mockIPC((cmd, payload) => {
    switch (cmd) {
      case "pick_save_file":
        return picked;
      case "write_file":
        if (writeError) throw { code: writeError, message: "refused" };
        written.push(payload as Record<string, unknown>);
        return { size: 0, mtime: 1 };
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
  render();
});

function render(mac = false) {
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (name: string, fields: unknown) => void logged.push([name, fields]),
      mac,
      documents: docs,
      commands,
      settings,
      content: () => undefined,
    },
  });
  flushSync();
}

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

  it("of several selections, one that is not text stops them all", async () => {
    await open("Zm9v iVBORw==");
    select([0, 4], [5, 13]);
    await run("base64Decode");
    expect(text()).toBe("Zm9v iVBORw==");
    expect(status()).toContain("line 1, column 6");
    expect(outcome()).toMatchObject({ outcome: "binary" });
    expect(q('[role="alertdialog"]')).toBeNull();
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

describe("bytes that are not text", () => {
  /** The start of a PNG: 89 P N G CR LF 1A LF. */
  const PNG = "iVBORw0KGgo=";
  const dialog = () => q('[role="alertdialog"]');
  const focused = () => (document.activeElement as HTMLElement).dataset.answer;
  const answer = async (id: string) => {
    dialog()!.querySelector<HTMLElement>(`[data-answer="${id}"]`)!.click();
    await settle();
  };
  const decode = async () => {
    await open(PNG);
    void commands.run("editor.action.base64Decode", "palette");
    await settle();
  };

  it("are shown in hex and can be opened as hex in a new tab", async () => {
    await decode();
    expect(dialog()!.textContent).toContain("8 in all");
    expect(dialog()!.textContent).toContain("89 50 4e 47 0d 0a 1a 0a");
    expect(text()).toBe(PNG);
    await answer("hex");
    expect(docs.current()!.name).toBe("Untitled-1");
    expect(text()).toBe("89 50 4e 47 0d 0a 1a 0a");
    expect(outcome()).toMatchObject({ outcome: "hex" });
  });

  it("are saved unchanged after a warning whose focus is on Cancel", async () => {
    picked = "/w/image.png";
    await decode();
    await answer("save");
    expect(dialog()!.textContent).toContain("nobody checked");
    expect(focused()).toBe("cancel");
    expect(written).toEqual([]);
    await answer("save");
    expect(written).toEqual([
      {
        path: "/w/image.png",
        text: "‰PNG\r\n\u001a\n",
        encoding: "windows-1252",
        bom: false,
        eol: null,
      },
    ]);
    expect(status()).toContain("Saved image.png (8 bytes)");
    expect(text()).toBe(PNG);
    expect(docs.current()!.dirty).toBe(false);
    expect(outcome()).toMatchObject({ outcome: "saved" });
  });

  it("nothing is written when the user cancels, at any point", async () => {
    await decode();
    await answer("cancel");
    expect(outcome()).toMatchObject({ outcome: "cancelled" });
    for (const second of ["cancel", "save"]) {
      void commands.run("editor.action.base64Decode", "palette");
      await settle();
      await answer("save");
      // The second time the warning is accepted and the save dialog is cancelled.
      await answer(second);
      expect(dialog()).toBeNull();
      expect(outcome()).toMatchObject({ outcome: "cancelled" });
    }
    expect(written).toEqual([]);
    expect(text()).toBe(PNG);
  });

  it("bytes with a NUL are not text, though they are valid UTF-8", async () => {
    picked = "/w/data.bin";
    await open("AA0BAg==");
    void commands.run("editor.action.base64Decode", "palette");
    await settle();
    expect(dialog()!.textContent).toContain("00 0d 01 02");
    await answer("save");
    await answer("save");
    expect(written).toMatchObject([{ text: "\0\r\u0001\u0002", eol: null }]);
    expect(text()).toBe("AA0BAg==");
  });

  it("so are the bytes with a NUL of a URL", async () => {
    await open("a%00%0D%01");
    void commands.run("editor.action.urlDecode", "palette");
    await settle();
    expect(dialog()!.textContent).toContain("61 00 0d 01");
    await answer("cancel");
    expect(text()).toBe("a%00%0D%01");
  });

  it("the bytes of a URL have the line endings of the document and no half character", () => {
    const decode = (text: string, eol: "lf" | "crlf" | "cr") => {
      const result = convertText("urlDecode", text, { eol, padding: true, strict: false });
      // Plain numbers: the encoder of Node gives an array of another realm than jsdom.
      return result.kind === "bytes" ? [...result.bytes] : result;
    };
    const bytes = (...values: number[]) => values;
    expect(decode("a%00\nb%0A", "lf")).toEqual(bytes(0x61, 0, 0x0a, 0x62, 0x0a));
    expect(decode("a%00\nb%0A", "crlf")).toEqual(bytes(0x61, 0, 0x0d, 0x0a, 0x62, 0x0a));
    expect(decode("a%00\nb%0A", "cr")).toEqual(bytes(0x61, 0, 0x0d, 0x62, 0x0a));
    expect(decode("a%00\n\ud83d", "crlf")).toEqual({
      kind: "error",
      error: { reason: "surrogate", at: 5 },
    });
    // The place of a wrong sequence is the one in the document.
    expect(decode("a\n\n%zz", "crlf")).toMatchObject({ error: { reason: "percent", at: 3 } });
  });

  it("no shortcut works behind the question", async () => {
    await open("other", {}, "/w/b.txt");
    await decode();
    const shown = docs.current()!.id;
    const button = dialog()!.querySelector("button")!;
    for (const init of [{ key: "Tab" }, { key: "PageDown" }, { key: "n" }]) {
      const event = new KeyboardEvent("keydown", {
        ...init,
        code: init.key,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      window.dispatchEvent(new KeyboardEvent("keydown", { ...init, ctrlKey: true }));
      await settle();
    }
    expect(docs.current()!.id).toBe(shown);
    expect(dialog()).not.toBeNull();
    await answer("cancel");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true }));
    await settle();
    expect(docs.current()!.id).not.toBe(shown);
  });

  it("a second question cancels the first, and the focus comes back to the text", async () => {
    await decode();
    void commands.run("editor.action.base64Decode", "palette");
    await settle();
    expect(outcome()).toMatchObject({ outcome: "cancelled" });
    expect(target.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    expect(focused()).toBe("hex");
    await answer("cancel");
    expect(logged.filter(([name]) => name === "convert.run")).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(q(".cm-content"));
  });

  it("a failed save says why", async () => {
    picked = "/w/image.png";
    writeError = "PermissionDenied";
    await decode();
    await answer("save");
    await answer("save");
    expect(status()).toContain("Could not save image.png");
    expect(outcome()).toMatchObject({ outcome: "saveFailed" });
  });

  it("each byte becomes the character that Rust writes back", () => {
    const all = bytesAsText(Uint8Array.from({ length: 256 }, (_, i) => i));
    expect(all).toHaveLength(256);
    expect(new Set(all).size).toBe(256);
    expect(all.slice(0, 0x80)).toBe(String.fromCharCode(...Array(0x80).keys()));
    // The same string is in the test of `write_file`.
    expect(all.slice(0x80, 0xa0)).toBe("€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ");
    expect(all.charCodeAt(0xa0)).toBe(0xa0);
    expect(all.charCodeAt(0xff)).toBe(0xff);
    expect(bytesAsText(new Uint8Array(20000).fill(13))).toBe("\r".repeat(20000));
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

  it("pastes as the key does: one line for each cursor", async () => {
    await open("a b c");
    clipboard.readText.mockResolvedValue("1\n2\n3");
    select([0, 1], [2, 3], [4, 5]);
    await openMenu();
    await click("paste");
    expect(text()).toBe("1 2 3");
    undo(view());
    expect(text()).toBe("a b c");
  });

  it("leaves the selection when the clipboard has no text", async () => {
    await open("foo");
    select([0, 3]);
    await openMenu();
    await click("paste");
    expect(clipboard.readText).toHaveBeenCalled();
    expect(text()).toBe("foo");
    expect(selected()).toEqual(["foo"]);
  });

  it("the press that opens the menu never reaches CodeMirror nor the browser", async () => {
    const press = (init: MouseEventInit) => {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init });
      let seen = false;
      const see = () => (seen = true);
      q(".cm-content")!.addEventListener("mousedown", see, { once: true });
      q(".cm-content")!.dispatchEvent(event);
      q(".cm-content")!.removeEventListener("mousedown", see);
      window.dispatchEvent(new MouseEvent("mouseup"));
      // What does not reach CodeMirror does not reach the browser either.
      if (!seen) expect(event.defaultPrevented).toBe(true);
      return seen;
    };
    await open("foo");
    expect(press({ ctrlKey: true })).toBe(true);
    select([0, 1], [2, 3]);
    expect(press({ button: 2 })).toBe(false);
    expect(selected()).toEqual(["f", "o"]);
    expect(document.activeElement).toBe(q(".cm-content"));
    await unmount(app);
    render(true);
    await settle();
    select([0, 3]);
    expect(press({ ctrlKey: true })).toBe(false);
    expect(selected()).toEqual(["foo"]);
    expect(press({ ctrlKey: true, button: 2 })).toBe(false);
    expect(press({})).toBe(true);
  });

  it("the menu key of Windows does not open the menu of the webview over it", async () => {
    await open("foo");
    await openMenu();
    const late = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(late);
    expect(items()).toHaveLength(9);
    expect(late.defaultPrevented).toBe(true);
  });

  it("closes when another tab is shown, and with a click outside that keeps the focus", async () => {
    await open("one");
    await open("two", {}, "/w/b.txt");
    await openMenu();
    docs.activate(docs.current()!.id - 1);
    await settle();
    expect(text()).toBe("one");
    expect(items()).toEqual([]);
    await openMenu();
    expect(items()).toHaveLength(9);
    const outside = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    q(".backdrop")!.dispatchEvent(outside);
    await settle();
    expect(outside.defaultPrevented).toBe(true);
    expect(items()).toEqual([]);
    expect(document.activeElement).toBe(q(".cm-content"));
  });

  it("moves the cursor to the click, also on an empty last line, not inside a selection", async () => {
    await open("a\nb\n");
    // CodeMirror gives no precise place there.
    const place = vi.spyOn(view(), "posAtCoords");
    place.mockImplementation(((_at: unknown, precise = true) => (precise ? null : 4)) as never);
    select([0, 1]);
    await rightClick();
    expect(view().state.selection.main).toMatchObject({ from: 4, to: 4 });
    q(".backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await settle();
    select([2, 4]);
    await rightClick();
    expect(view().state.selection.main).toMatchObject({ from: 2, to: 4 });
  });

  it("keeps every cursor when one of them is under the menu", async () => {
    await open("a\nb\nc");
    vi.spyOn(view(), "posAtCoords").mockReturnValue(5);
    select([1, 1], [3, 3], [5, 5]);
    await rightClick();
    expect(view().state.selection.ranges).toHaveLength(3);
  });

  it("no shortcut works behind the menu", async () => {
    await open("foo");
    const shown = docs.current()!.id;
    await openMenu();
    const press = () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true }));
    press();
    await settle();
    expect(docs.current()!.id).toBe(shown);
    expect(items()).toHaveLength(9);
    q(".backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await settle();
    press();
    await settle();
    expect(docs.current()!.id).not.toBe(shown);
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
