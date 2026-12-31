import { describe, expect, it } from "vitest";
import { EDITOR_KEYMAP } from "../editor/editor";
import { CATALOGS, LOCALES } from "../i18n/locales";
import { COMMAND_IDS, COMMANDS } from "./catalog";
import {
  KEYMAP,
  bindingsFor,
  chordId,
  chordLabel,
  commandForEvent,
  commandLabel,
  editorConflicts,
  keymapConflicts,
  parseChord,
  parseEditorKey,
  type KeymapEntry,
} from "./keymap";

// The keys the editor really handles (CodeMirror's, adjusted in editor.ts).
const EDITOR = EDITOR_KEYMAP;

const ev = (init: Partial<KeyboardEvent>) =>
  ({
    key: "",
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    ...init,
  }) as KeyboardEvent;

describe("parseChord", () => {
  it.each([
    ["ctrl+shift+p", "ctrl+shift+KeyP"],
    ["cmd+shift+p", "shift+meta+KeyP"],
    ["Ctrl+,", "ctrl+Comma"],
    ["f1", "F1"],
    ["alt+1", "alt+Digit1"],
    ["shift+alt+up", "shift+alt+ArrowUp"],
    ["meta+[", "meta+BracketLeft"],
  ])("%s → %s", (text, id) => expect(chordId(parseChord(text))).toBe(id));

  it("refuses unknown modifiers and keys", () => {
    expect(() => parseChord("hyper+p")).toThrow('unknown modifier "hyper"');
    expect(() => parseChord("ctrl+nope")).toThrow('unknown key "nope"');
  });
});

describe("default keymap", () => {
  it("binds only known commands, and every command has an EN and IT title and category", () => {
    for (const entry of KEYMAP) expect(COMMAND_IDS).toContain(entry.command);
    for (const locale of LOCALES) {
      const catalog = CATALOGS[locale] as Record<string, string>;
      for (const id of COMMAND_IDS) {
        expect(catalog[COMMANDS[id].title], `${locale} ${id}`).toBeTruthy();
        expect(catalog[COMMANDS[id].category], `${locale} ${id}`).toBeTruthy();
      }
    }
  });

  it.each<[boolean, string, string | null]>([
    [false, "workbench.action.showCommands", "Ctrl+Shift+P"],
    [true, "workbench.action.showCommands", "⇧⌘P"],
    [false, "workbench.action.toggleSidebarVisibility", "Ctrl+B"],
    [true, "workbench.action.toggleSidebarVisibility", "⌘B"],
    [false, "workbench.action.togglePanel", "Ctrl+J"],
    [false, "workbench.view.explorer", "Ctrl+Shift+E"],
    [true, "workbench.view.search", "⇧⌘F"],
    [false, "workbench.action.files.openFile", "Ctrl+O"],
    [true, "workbench.action.files.save", "⌘S"],
    [false, "workbench.action.files.saveAs", "Ctrl+Shift+S"],
    [false, "workbench.action.openSettings", "Ctrl+,"],
    [true, "workbench.action.openSettings", "⌘,"],
    [false, "workbench.action.openSettingsJson", null],
    [true, "workbench.action.switchLanguage", null],
  ])("mac %s: %s → %s", (mac, command, label) =>
    expect(commandLabel(command, bindingsFor(mac), mac)).toBe(label),
  );

  it("has no chord bound twice, on either OS", () => {
    expect(keymapConflicts(bindingsFor(false))).toEqual({});
    expect(keymapConflicts(bindingsFor(true))).toEqual({});
  });

  it("leaves CodeMirror's own keys to the editor, on Windows, Linux and macOS", () => {
    expect(editorConflicts(bindingsFor(false), EDITOR, false)).toEqual({});
    expect(editorConflicts(bindingsFor(false, KEYMAP, true), EDITOR, false, true)).toEqual({});
    expect(editorConflicts(bindingsFor(true), EDITOR, true)).toEqual({});
  });
});

describe("conflict detection", () => {
  it("finds a chord bound to two commands, per OS", () => {
    const keymap: KeymapEntry[] = [
      { key: "ctrl+k", mac: "cmd+k", command: "a" },
      { key: "ctrl+k", mac: "cmd+l", command: "b" },
      { key: "f2", command: "c" },
      { key: "f2", command: "c" },
    ];
    expect(keymapConflicts(bindingsFor(false, keymap))).toEqual({ "ctrl+KeyK": ["a", "b"] });
    expect(keymapConflicts(bindingsFor(true, keymap))).toEqual({});
  });

  it("finds workbench chords the editor already uses", () => {
    const keymap: KeymapEntry[] = [
      { key: "ctrl+z", mac: "cmd+z", command: "undoClash" },
      { key: "ctrl+shift+[", mac: "cmd+alt+[", command: "foldClash" },
      { key: "alt+shift+a", mac: "ctrl+shift+a", command: "commentClash" },
      { key: "ctrl+b", mac: "ctrl+b", command: "macOnly" },
    ];
    expect(editorConflicts(bindingsFor(false, keymap), EDITOR, false)).toEqual({
      "ctrl+KeyZ": ["undoClash"],
      "ctrl+shift+BracketLeft": ["foldClash"],
      "shift+alt+KeyA": ["commentClash"],
    });
    expect(editorConflicts(bindingsFor(true, keymap), EDITOR, true)).toEqual({
      "meta+KeyZ": ["undoClash"],
      "alt+meta+BracketLeft": ["foldClash"],
      "ctrl+shift+KeyA": ["commentClash"],
      "ctrl+KeyB": ["macOnly"],
    });
  });

  it.each<[string, boolean, string | null]>([
    ["Mod-z", false, "ctrl+KeyZ"],
    ["Mod-z", true, "meta+KeyZ"],
    ["Shift-Mod-k", false, "ctrl+shift+KeyK"],
    ["Alt-A", false, "shift+alt+KeyA"],
    ["Ctrl-Alt-]", false, "ctrl+alt+BracketRight"],
    ["Mod-Alt-\\", true, "alt+meta+Backslash"],
    ["Escape", false, "Escape"],
    ["Mod--", false, "ctrl+Minus"],
    ["Unknown-k", false, null],
  ])("CodeMirror %s (mac %s) → %s", (text, mac, id) => {
    const chord = parseEditorKey(text, mac);
    expect(chord ? chordId(chord) : null).toBe(id);
  });
});

describe("commandForEvent", () => {
  const win = bindingsFor(false);
  const mac = bindingsFor(true);
  it.each<[Partial<KeyboardEvent>, boolean, string | null]>([
    [
      { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true },
      false,
      "workbench.action.showCommands",
    ],
    [
      { key: "p", code: "KeyP", metaKey: true, shiftKey: true },
      true,
      "workbench.action.showCommands",
    ],
    [{ key: "F1", code: "F1" }, false, "workbench.action.showCommands"],
    [{ key: "F1", code: "F1" }, true, "workbench.action.showCommands"],
    [{ key: "b", ctrlKey: true }, false, "workbench.action.toggleSidebarVisibility"],
    // Another layout: the key that types "b" sits elsewhere, or the B key types something else.
    [{ key: "b", code: "KeyN", ctrlKey: true }, false, "workbench.action.toggleSidebarVisibility"],
    [{ key: "и", code: "KeyB", ctrlKey: true }, false, "workbench.action.toggleSidebarVisibility"],
    [{ key: ";", code: "Comma", ctrlKey: true }, false, "workbench.action.openSettings"],
    [
      { key: "S", code: "KeyS", ctrlKey: true, shiftKey: true },
      false,
      "workbench.action.files.saveAs",
    ],
    [{ key: "s", code: "KeyS", ctrlKey: true }, false, "workbench.action.files.save"],
    [{ key: "b", code: "KeyB", ctrlKey: true }, true, null],
    [{ key: "b", code: "KeyB", metaKey: true }, false, null],
    [{ key: "b", code: "KeyB", ctrlKey: true, altKey: true }, false, null],
    [{ key: "b", code: "KeyB", ctrlKey: true, shiftKey: true }, false, null],
    [{ key: "b", code: "KeyB", ctrlKey: true, repeat: true }, false, null],
    [{ key: "b", code: "KeyB", ctrlKey: true, defaultPrevented: true }, false, null],
    [{ key: "b", code: "KeyB" }, false, null],
  ])("%j (mac %s) → %s", (init, isMac, command) =>
    expect(commandForEvent(ev(init), isMac ? mac : win)).toBe(command),
  );
});

describe("chordLabel", () => {
  it.each<[string, boolean, string]>([
    ["ctrl+alt+shift+cmd+k", true, "⌃⌥⇧⌘K"],
    ["ctrl+alt+shift+k", false, "Ctrl+Shift+Alt+K"],
    ["win+1", false, "Win+1"],
    ["ctrl+/", false, "Ctrl+/"],
    ["shift+f12", false, "Shift+F12"],
    ["escape", false, "Escape"],
  ])("%s (mac %s) → %s", (text, mac, label) =>
    expect(chordLabel(parseChord(text), mac)).toBe(label),
  );
});

// Cases of the former hand-written matchers (layout, file and settings shortcuts), now served by
// the keymap: the same keys must trigger the same actions, with real KeyboardEvents.
describe("shortcuts kept from before the keymap", () => {
  const win = bindingsFor(false);
  const mac = bindingsFor(true);
  const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
  const run = (init: KeyboardEventInit, isMac = false) =>
    commandForEvent(key(init), isMac ? mac : win);

  it("Ctrl+B / Ctrl+J on Windows and Linux, also with Caps Lock", () => {
    expect(run({ key: "b", ctrlKey: true })).toBe("workbench.action.toggleSidebarVisibility");
    expect(run({ key: "j", ctrlKey: true })).toBe("workbench.action.togglePanel");
    expect(run({ key: "B", ctrlKey: true })).toBe("workbench.action.toggleSidebarVisibility");
    expect(run({ key: "b", metaKey: true })).toBeNull();
    expect(run({ key: "b" })).toBeNull();
  });

  it("Cmd+B / Cmd+J on macOS, not Ctrl", () => {
    expect(run({ key: "b", metaKey: true }, true)).toBe("workbench.action.toggleSidebarVisibility");
    expect(run({ key: "j", metaKey: true }, true)).toBe("workbench.action.togglePanel");
    expect(run({ key: "b", ctrlKey: true }, true)).toBeNull();
    expect(run({ key: "b", ctrlKey: true, metaKey: true }, true)).toBeNull();
  });

  it("ignores other modifiers, other keys, repeats and handled events", () => {
    expect(run({ key: "b", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(run({ key: "b", ctrlKey: true, altKey: true })).toBeNull();
    expect(run({ key: "k", ctrlKey: true })).toBeNull();
    expect(run({ key: "b", ctrlKey: true, repeat: true })).toBeNull();
    const handled = key({ key: "b", ctrlKey: true, cancelable: true });
    handled.preventDefault();
    expect(commandForEvent(handled, win)).toBeNull();
  });

  it("uses the physical key on layouts where the letters type other characters", () => {
    expect(run({ key: "и", code: "KeyB", ctrlKey: true })).toBe(
      "workbench.action.toggleSidebarVisibility",
    );
    expect(run({ key: "о", code: "KeyJ", ctrlKey: true })).toBe("workbench.action.togglePanel");
    expect(run({ key: "ы", code: "KeyS", ctrlKey: true })).toBe("workbench.action.files.save");
  });

  it("does not take a letter for the one in its place on another layout", () => {
    // French (AZERTY): Undo and Redo are on the W key, and must not close the tab or the project.
    expect(run({ key: "z", code: "KeyW", ctrlKey: true })).toBeNull();
    expect(run({ key: "Z", code: "KeyW", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(run({ key: "Z", code: "KeyW", metaKey: true, shiftKey: true }, true)).toBeNull();
    expect(run({ key: "W", code: "KeyZ", ctrlKey: true, shiftKey: true })).toBe(
      "workbench.action.closeAndOpenFolder",
    );
    // Dvorak: the comma is on the W key.
    expect(run({ key: "<", code: "KeyW", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(run({ key: ",", code: "KeyW", ctrlKey: true })).toBe("workbench.action.openSettings");
    // Russian: the W key types no Latin letter.
    expect(run({ key: "Ц", code: "KeyW", ctrlKey: true, shiftKey: true })).toBe(
      "workbench.action.closeAndOpenFolder",
    );
  });

  it("uses the place of a letter key that types a sign, as in Hebrew and Arabic", () => {
    const closeTab = run({ key: "w", code: "KeyW", ctrlKey: true });
    expect(closeTab).not.toBeNull();
    expect(run({ key: "'", code: "KeyW", ctrlKey: true })).toBe(closeTab);
    expect(run({ key: "[", code: "KeyF", ctrlKey: true, shiftKey: true })).toBe(
      "workbench.view.search",
    );
    expect(run({ key: "/", code: "KeyL", ctrlKey: true, shiftKey: true })).toBe(
      "editor.action.selectHighlights",
    );
  });

  it("file shortcuts: Ctrl on Windows/Linux, Cmd on macOS", () => {
    expect(run({ key: "o", ctrlKey: true })).toBe("workbench.action.files.openFile");
    expect(run({ key: "s", ctrlKey: true })).toBe("workbench.action.files.save");
    expect(run({ key: "S", ctrlKey: true, shiftKey: true })).toBe("workbench.action.files.saveAs");
    expect(run({ key: "s", metaKey: true }, true)).toBe("workbench.action.files.save");
    expect(run({ key: "s", ctrlKey: true }, true)).toBeNull();
    expect(run({ key: "s", metaKey: true })).toBeNull();
    expect(run({ key: "O", ctrlKey: true, shiftKey: true })).toBe(
      "workbench.action.files.openFolder",
    );
    expect(run({ key: "s", ctrlKey: true, altKey: true })).toBeNull();
    expect(run({ key: "s", ctrlKey: true, repeat: true })).toBeNull();
  });

  it("settings shortcut: Ctrl+, (Cmd+, on macOS), by character or by key", () => {
    const settings = "workbench.action.openSettings";
    expect(run({ key: ",", code: "Comma", ctrlKey: true })).toBe(settings);
    expect(run({ key: ",", code: "Comma", metaKey: true }, true)).toBe(settings);
    expect(run({ key: ",", code: "Comma", metaKey: true })).toBeNull();
    expect(run({ key: ",", code: "Comma", ctrlKey: true }, true)).toBeNull();
    expect(run({ key: ";", code: "Comma", ctrlKey: true })).toBe(settings);
    expect(run({ key: ",", code: "Comma", ctrlKey: true, shiftKey: true })).toBeNull();
    expect(run({ key: ",", code: "Comma", ctrlKey: true, altKey: true })).toBeNull();
  });
});
