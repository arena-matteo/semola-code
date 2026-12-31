// What a key pressed in the terminal does (m1-terminal-panel, THINK decision 2; owner's decision
// "as VS Code"): copy and paste have their own keys, a few app commands work from the terminal,
// and every other key goes to the shell (Ctrl+C is the interrupt, Ctrl+B and Ctrl+R work as in
// the shell).
import { commandForEvent, type Binding } from "../commands/keymap";

/**
 * - `copy`: copy the selection;
 * - `find`: open the terminal's find bar (Ctrl+F, Cmd+F on macOS: the terminal's own key, like
 *   CodeMirror's, since the keymap gives Ctrl+F to the editor's find);
 * - `paste`: let the browser paste (xterm reads the paste event);
 * - `app`: not for the shell, the app's key handler runs the command;
 * - `none`: nothing (copy with no selection, a key kept from the app);
 * - `next`, `previous`: another terminal, with the keys that change file in the editor (CR-001);
 * - `shell`: xterm sends the key to the shell.
 */
export type KeyAction = "copy" | "find" | "paste" | "app" | "none" | "next" | "previous" | "shell";

/** The file tabs' commands whose keys move between terminals in the terminal. */
const STEPS: Readonly<Record<string, "next" | "previous">> = {
  "workbench.action.nextEditor": "next",
  "workbench.action.previousEditor": "previous",
};

/** The app commands whose keys work while the terminal has the focus. */
export const APP_COMMANDS_IN_TERMINAL: readonly string[] = [
  "workbench.action.showCommands",
  "workbench.action.quickOpen",
  "workbench.action.togglePanel",
  "workbench.action.terminal.toggleTerminal",
  "workbench.action.terminal.new",
];

/**
 * The app commands whose keys do nothing in the terminal: other terminals close a tab with
 * Ctrl+Shift+W, and here it would close the project (m1-layout-persistence). Not on macOS, where the
 * Cmd shortcuts belong to the app.
 */
const OFF_IN_TERMINAL: readonly string[] = [
  "workbench.action.files.openFolder",
  "workbench.action.closeAndOpenFolder",
];

/** Whether the keys of `command` do nothing in the terminal, its find bar and its tabs. */
export function isOffInTerminal(command: string, mac: boolean): boolean {
  return !mac && OFF_IN_TERMINAL.includes(command);
}

export type KeyInfo = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented"
>;

export interface KeyContext {
  mac: boolean;
  hasSelection: boolean;
  /** The app's key bindings (only those of APP_COMMANDS_IN_TERMINAL are looked at). */
  bindings: readonly Binding[];
}

function isLetter(e: KeyInfo, letter: string): boolean {
  return e.code === `Key${letter.toUpperCase()}` || e.key.toLowerCase() === letter;
}

export function keyAction(e: KeyInfo, ctx: KeyContext): KeyAction {
  const copyKey = ctx.mac
    ? e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && isLetter(e, "c")
    : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && isLetter(e, "c");
  if (copyKey) return ctx.hasSelection ? "copy" : "none";
  const pasteKey = ctx.mac
    ? e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && isLetter(e, "v")
    : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && isLetter(e, "v");
  if (pasteKey) return "paste";
  const findKey = ctx.mac
    ? e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && isLetter(e, "f")
    : e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && isLetter(e, "f");
  if (findKey) return "find";
  const command = commandForEvent(e, ctx.bindings);
  if (command && command in STEPS) return STEPS[command]!;
  // Held down, those keys move once and do not reach the shell either.
  if (e.repeat) {
    const { key, code, ctrlKey, metaKey, altKey, shiftKey, defaultPrevented } = e;
    const held = { key, code, ctrlKey, metaKey, altKey, shiftKey, defaultPrevented, repeat: false };
    if ((commandForEvent(held, ctx.bindings) ?? "") in STEPS) return "none";
  }
  if (command && APP_COMMANDS_IN_TERMINAL.includes(command)) return "app";
  if (command && isOffInTerminal(command, ctx.mac)) return "none";
  // On macOS the Cmd shortcuts belong to the app, as in the system's terminals.
  if (ctx.mac && e.metaKey) return "app";
  return "shell";
}
