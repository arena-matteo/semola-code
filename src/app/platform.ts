// Platform detection for keyboard labels and shortcuts.

/** True on macOS (Cmd instead of Ctrl). */
export function isMacPlatform(
  nav: Pick<Navigator, "userAgent"> | undefined = globalThis.navigator,
): boolean {
  return nav !== undefined && /Mac|iPhone|iPad/.test(nav.userAgent);
}

/** Label of a Ctrl/Cmd + key shortcut, e.g. "Ctrl+B" or "⌘B". */
export function shortcutLabel(key: string, mac: boolean = isMacPlatform()): string {
  return mac ? `⌘${key.toUpperCase()}` : `Ctrl+${key.toUpperCase()}`;
}
