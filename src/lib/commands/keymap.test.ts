import { describe, expect, it } from "vitest";
import { defaultKeymap, historyKeymap, indentWithTab } from "@codemirror/commands";
import { foldKeymap } from "@codemirror/language";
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

const EDITOR = [...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab];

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
    expect(editorConflicts(bindingsFor(false), EDITOR, false, true)).toEqual({});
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
