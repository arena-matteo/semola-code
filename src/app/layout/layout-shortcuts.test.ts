import { describe, expect, it } from "vitest";
import { matchShortcut } from "./shortcuts";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("layout shortcuts", () => {
  it("Ctrl+B / Ctrl+J on Windows and Linux", () => {
    expect(matchShortcut(key({ key: "b", ctrlKey: true }), false)).toBe("toggleSidebar");
    expect(matchShortcut(key({ key: "j", ctrlKey: true }), false)).toBe("togglePanel");
    expect(matchShortcut(key({ key: "B", ctrlKey: true }), false)).toBe("toggleSidebar"); // Caps Lock
    expect(matchShortcut(key({ key: "b", metaKey: true }), false)).toBeNull();
    expect(matchShortcut(key({ key: "b" }), false)).toBeNull();
  });

  it("Cmd+B / Cmd+J on macOS, not Ctrl", () => {
    expect(matchShortcut(key({ key: "b", metaKey: true }), true)).toBe("toggleSidebar");
    expect(matchShortcut(key({ key: "j", metaKey: true }), true)).toBe("togglePanel");
    expect(matchShortcut(key({ key: "b", ctrlKey: true }), true)).toBeNull();
    expect(matchShortcut(key({ key: "b", ctrlKey: true, metaKey: true }), true)).toBeNull();
  });

  it("ignores other modifiers, other keys, repeats and handled events", () => {
    expect(matchShortcut(key({ key: "b", ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(matchShortcut(key({ key: "b", ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(matchShortcut(key({ key: "k", ctrlKey: true }), false)).toBeNull();
    expect(matchShortcut(key({ key: "b", ctrlKey: true, repeat: true }), false)).toBeNull();
    const handled = key({ key: "b", ctrlKey: true, cancelable: true });
    handled.preventDefault();
    expect(matchShortcut(handled, false)).toBeNull();
  });

  it("uses the physical key on layouts where B/J type other characters", () => {
    expect(matchShortcut(key({ key: "и", code: "KeyB", ctrlKey: true }), false)).toBe(
      "toggleSidebar",
    );
    expect(matchShortcut(key({ key: "о", code: "KeyJ", ctrlKey: true }), false)).toBe(
      "togglePanel",
    );
  });
});
