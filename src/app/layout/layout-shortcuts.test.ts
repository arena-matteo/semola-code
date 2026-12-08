import { describe, expect, it } from "vitest";
import { matchSettingsShortcut, matchShortcut } from "./shortcuts";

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

describe("matchSettingsShortcut", () => {
  const ev = (init: Partial<KeyboardEvent>) =>
    ({
      key: ",",
      code: "Comma",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      defaultPrevented: false,
      ...init,
    }) as KeyboardEvent;
  it.each<[Partial<KeyboardEvent>, boolean, boolean]>([
    [{ ctrlKey: true }, false, true],
    [{ metaKey: true }, true, true],
    [{ metaKey: true }, false, false],
    [{ ctrlKey: true }, true, false],
    [{ ctrlKey: true, key: ";" }, false, true],
    [{ ctrlKey: true, key: "x", code: "KeyX" }, false, false],
    [{ ctrlKey: true, shiftKey: true }, false, false],
    [{ ctrlKey: true, altKey: true }, false, false],
    [{ ctrlKey: true, repeat: true }, false, false],
    [{ ctrlKey: true, defaultPrevented: true }, false, false],
    [{}, false, false],
  ])("%j (mac %s) → %s", (init, mac, expected) =>
    expect(matchSettingsShortcut(ev(init), mac)).toBe(expected),
  );
});
