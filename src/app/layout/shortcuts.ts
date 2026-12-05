// Workbench shortcuts: Ctrl+B / Ctrl+J, Cmd+B / Cmd+J on macOS.
// m1-command-palette moves them into the command registry with configurable keybindings.

export type LayoutShortcut = "toggleSidebar" | "togglePanel";

type KeyInfo = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented"
>;

const KEYS: Record<string, LayoutShortcut> = { b: "toggleSidebar", j: "togglePanel" };
const CODES: Record<string, LayoutShortcut> = { KeyB: "toggleSidebar", KeyJ: "togglePanel" };

/** The layout shortcut `event` triggers, or null. Held-down repeats do not toggle again. */
export function matchShortcut(event: KeyInfo, mac: boolean): LayoutShortcut | null {
  if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey) return null;
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primary) return null;
  // `code` covers keyboard layouts whose B/J keys produce other characters.
  return KEYS[event.key.toLowerCase()] ?? CODES[event.code] ?? null;
}
