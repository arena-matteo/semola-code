// Default keymap (m1-command-palette, THINK decisions 2-3): each module's keymap.json is data in VS Code's format
// (`key` for Windows and Linux, `mac` for macOS), so user overrides (ED-10) can replace entries
// later. A chord is matched on the physical key (`event.code`) and on the character
// (`event.key`), as the hand-written matchers did, so other keyboard layouts keep working.
export interface KeymapEntry {
  key: string;
  mac?: string;
  /** Linux only, in place of `key` (VS Code's field; m1-editing-essentials). */
  linux?: string;
  command: string;
}

export interface Chord {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  /** A KeyboardEvent.code, e.g. "KeyP", "Comma", "F1". */
  code: string;
}

export interface Binding {
  chord: Chord;
  command: string;
}

const keymap: KeymapEntry[] = [];

/** The default keymap, in contribution order; filled by setKeymap. */
export const KEYMAP: readonly KeymapEntry[] = keymap;

/** Contribution point: replaces the default keymap's content in place. */
export function setKeymap(entries: readonly KeymapEntry[]): void {
  keymap.length = 0;
  for (const entry of entries) keymap.push({ ...entry });
}

/** Characters and names to KeyboardEvent.code (keys that have no letter or digit). */
const NAMED: Record<string, string> = {
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
  escape: "Escape",
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  " ": "Space",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
};

/** The KeyboardEvent.code of a key name or character, or null when unknown. */
export function keyCode(name: string): string | null {
  const lower = name.toLowerCase();
  if (/^[a-z]$/.test(lower)) return `Key${lower.toUpperCase()}`;
  if (/^[0-9]$/.test(lower)) return `Digit${lower}`;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase();
  return NAMED[lower] ?? null;
}

/** Parses "ctrl+shift+p" (VS Code syntax; cmd/meta/win are the same modifier). */
export function parseChord(text: string): Chord {
  const parts = text.toLowerCase().split("+");
  // "ctrl++" would be the plus key: not used, so not supported.
  const key = parts.pop() ?? "";
  const chord: Chord = { ctrl: false, shift: false, alt: false, meta: false, code: "" };
  for (const part of parts) {
    if (part === "ctrl") chord.ctrl = true;
    else if (part === "shift") chord.shift = true;
    else if (part === "alt") chord.alt = true;
    else if (part === "cmd" || part === "meta" || part === "win") chord.meta = true;
    else throw new Error(`unknown modifier "${part}" in "${text}"`);
  }
  const code = keyCode(key);
  if (!code) throw new Error(`unknown key "${key}" in "${text}"`);
  chord.code = code;
  return chord;
}

export function chordId(chord: Chord): string {
  const mods = (["ctrl", "shift", "alt", "meta"] as const).filter((m) => chord[m]);
  return [...mods, chord.code].join("+");
}

/** The bindings of `keymap` for macOS or for Windows and Linux. */
export function bindingsFor(
  mac: boolean,
  keymap: readonly KeymapEntry[] = KEYMAP,
  linux = false,
): Binding[] {
  return keymap.map((entry) => ({
    chord: parseChord(
      mac ? (entry.mac ?? entry.key) : linux ? (entry.linux ?? entry.key) : entry.key,
    ),
    command: entry.command,
  }));
}

type KeyInfo = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented"
>;

/**
 * Never run by a key that types a sign in the place of its letter: on a Dvorak keyboard the W key
 * types the comma. The project would close for a key that is not its own.
 */
const CLOSES_THE_PROJECT = "workbench.action.closeAndOpenFolder";

/**
 * The command `event` triggers, or null. Held-down repeats and handled events trigger nothing.
 * What the key types comes first, then its place on the keyboard, for the layouts whose letters are
 * not Latin (some of their letter keys type signs). A key that types a Latin letter is only that
 * letter: Ctrl+Shift+Z of a French keyboard is on the W key, and is not Ctrl+Shift+W.
 */
export function commandForEvent(event: KeyInfo, bindings: readonly Binding[]): string | null {
  if (event.defaultPrevented || event.repeat) return null;
  const { key, code } = event;
  const find = (wanted: string) =>
    bindings.find(
      ({ chord }) =>
        chord.ctrl === event.ctrlKey &&
        chord.shift === event.shiftKey &&
        chord.alt === event.altKey &&
        chord.meta === event.metaKey &&
        chord.code === wanted,
    )?.command ?? null;
  const typed = key.length === 1 || /^F\d+$/.test(key) ? keyCode(key) : null;
  const byKey = typed ? find(typed) : null;
  if (byKey || !code || /^[a-z]$/i.test(key)) return byKey;
  const byPlace = find(code);
  return byPlace === CLOSES_THE_PROJECT && /^[!-~]$/.test(key) ? null : byPlace;
}

/** Arrow keys: "Up" on Windows and Linux, "↑" on macOS (m1-editing-essentials). */
const ARROWS: Record<string, [string, string]> = {
  ArrowUp: ["Up", "↑"],
  ArrowDown: ["Down", "↓"],
  ArrowLeft: ["Left", "←"],
  ArrowRight: ["Right", "→"],
};

function keyLabel(code: string, mac = false): string {
  const arrow = ARROWS[code];
  if (arrow) return mac ? arrow[1] : arrow[0];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const named = Object.entries(NAMED).find(([name, value]) => value === code && name.length === 1);
  return named ? named[0] : code;
}

/** "Ctrl+Shift+P" on Windows and Linux, "⇧⌘P" on macOS (VS Code's order: ⌃⌥⇧⌘). */
export function chordLabel(chord: Chord, mac: boolean): string {
  const key = keyLabel(chord.code, mac);
  if (mac) {
    return `${chord.ctrl ? "⌃" : ""}${chord.alt ? "⌥" : ""}${chord.shift ? "⇧" : ""}${chord.meta ? "⌘" : ""}${key}`;
  }
  const mods = [
    chord.ctrl && "Ctrl",
    chord.shift && "Shift",
    chord.alt && "Alt",
    chord.meta && "Win",
  ];
  return [...mods.filter(Boolean), key].join("+");
}

/** The label of the first key bound to `command`, or null. */
export function commandLabel(
  command: string,
  bindings: readonly Binding[],
  mac: boolean,
): string | null {
  const binding = bindings.find((b) => b.command === command);
  return binding ? chordLabel(binding.chord, mac) : null;
}

/** Every chord bound to more than one command: chord id → commands. */
export function keymapConflicts(bindings: readonly Binding[]): Record<string, string[]> {
  const byChord = new Map<string, Set<string>>();
  for (const { chord, command } of bindings) {
    const id = chordId(chord);
    byChord.set(id, (byChord.get(id) ?? new Set()).add(command));
  }
  return Object.fromEntries(
    [...byChord].filter(([, commands]) => commands.size > 1).map(([id, c]) => [id, [...c]]),
  );
}

/** A CodeMirror key binding, e.g. { key: "Mod-z", mac: "Cmd-Alt-[" }. */
export interface EditorBinding {
  key?: string;
  mac?: string;
  linux?: string;
  win?: string;
}

/** Parses CodeMirror's "Shift-Mod-k" for macOS or Windows/Linux; null for keys it cannot name. */
export function parseEditorKey(text: string, mac: boolean): Chord | null {
  const parts = text.split(/-(?!$)/);
  const key = parts.pop() ?? "";
  const chord: Chord = { ctrl: false, shift: false, alt: false, meta: false, code: "" };
  for (const part of parts) {
    const p = part.toLowerCase();
    if (p === "mod") chord[mac ? "meta" : "ctrl"] = true;
    else if (p === "ctrl" || p === "c") chord.ctrl = true;
    else if (p === "shift" || p === "s") chord.shift = true;
    else if (p === "alt" || p === "a") chord.alt = true;
    else if (p === "cmd" || p === "meta" || p === "m") chord.meta = true;
    else return null;
  }
  // CodeMirror writes Shift-letter keys either way ("Alt-A" is Alt+Shift+A).
  if (/^[A-Z]$/.test(key)) chord.shift = true;
  const code = keyCode(key);
  if (!code) return null;
  chord.code = code;
  return chord;
}

/** Workbench chords that the editor's own keymaps also use on that OS: chord id → commands. */
export function editorConflicts(
  bindings: readonly Binding[],
  editor: readonly EditorBinding[],
  mac: boolean,
  linux = false,
): Record<string, string[]> {
  const taken = new Set<string>();
  for (const binding of editor) {
    const text = mac
      ? (binding.mac ?? binding.key)
      : ((linux ? binding.linux : binding.win) ?? binding.key);
    if (!text) continue;
    const chord = parseEditorKey(text, mac);
    if (chord) taken.add(chordId(chord));
  }
  const conflicts: Record<string, string[]> = {};
  for (const { chord, command } of bindings) {
    const id = chordId(chord);
    if (taken.has(id)) (conflicts[id] ??= []).push(command);
  }
  return conflicts;
}
