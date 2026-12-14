import { describe, expect, it } from "vitest";
import { bindingsFor, type KeymapEntry } from "../commands/keymap";
import { keyAction, type KeyInfo } from "./keys";

const KEYMAP: KeymapEntry[] = [
  { key: "ctrl+shift+p", mac: "cmd+shift+p", command: "workbench.action.showCommands" },
  { key: "ctrl+j", mac: "cmd+j", command: "workbench.action.togglePanel" },
  { key: "ctrl+`", mac: "ctrl+`", command: "workbench.action.terminal.toggleTerminal" },
  { key: "ctrl+b", mac: "cmd+b", command: "workbench.action.toggleSidebarVisibility" },
];

function key(k: string, code: string, mods: Partial<KeyInfo> = {}): KeyInfo {
  return {
    key: k,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    ...mods,
  };
}

const linux = { mac: false, hasSelection: true, bindings: bindingsFor(false, KEYMAP) };
const mac = { mac: true, hasSelection: true, bindings: bindingsFor(true, KEYMAP) };

describe("terminal keys (owner: as VS Code)", () => {
  it("copies with Ctrl+Shift+C on Linux and Windows, Cmd+C on macOS, only with a selection", () => {
    expect(keyAction(key("C", "KeyC", { ctrlKey: true, shiftKey: true }), linux)).toBe("copy");
    expect(keyAction(key("c", "KeyC", { metaKey: true }), mac)).toBe("copy");
    expect(
      keyAction(key("C", "KeyC", { ctrlKey: true, shiftKey: true }), {
        ...linux,
        hasSelection: false,
      }),
    ).toBe("none");
  });

  it("pastes with Ctrl+Shift+V, Cmd+V on macOS", () => {
    expect(keyAction(key("V", "KeyV", { ctrlKey: true, shiftKey: true }), linux)).toBe("paste");
    expect(keyAction(key("v", "KeyV", { metaKey: true }), mac)).toBe("paste");
  });

  it("sends Ctrl+C, Ctrl+V, Ctrl+B and Ctrl+R to the shell", () => {
    for (const [k, code] of [
      ["c", "KeyC"],
      ["v", "KeyV"],
      ["b", "KeyB"],
      ["r", "KeyR"],
    ]) {
      expect(keyAction(key(k, code, { ctrlKey: true }), linux), k).toBe("shell");
    }
    expect(keyAction(key("c", "KeyC", { ctrlKey: true }), mac)).toBe("shell");
    expect(keyAction(key("a", "KeyA"), linux)).toBe("shell");
  });

  it("opens the terminal's find with Ctrl+F, Cmd+F on macOS", () => {
    expect(keyAction(key("f", "KeyF", { ctrlKey: true }), linux)).toBe("find");
    expect(keyAction(key("f", "KeyF", { metaKey: true }), mac)).toBe("find");
    expect(keyAction(key("f", "KeyF", { ctrlKey: true }), mac)).toBe("shell");
  });

  it("leaves the listed app commands to the app", () => {
    expect(keyAction(key("P", "KeyP", { ctrlKey: true, shiftKey: true }), linux)).toBe("app");
    expect(keyAction(key("j", "KeyJ", { ctrlKey: true }), linux)).toBe("app");
    expect(keyAction(key("`", "Backquote", { ctrlKey: true }), linux)).toBe("app");
    expect(keyAction(key("`", "Backquote", { ctrlKey: true }), mac)).toBe("app");
  });

  it("gives every Cmd shortcut to the app on macOS", () => {
    expect(keyAction(key("b", "KeyB", { metaKey: true }), mac)).toBe("app");
    expect(keyAction(key("w", "KeyW", { metaKey: true }), mac)).toBe("app");
  });
});
