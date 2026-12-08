// Platform detection for keyboard shortcuts and their labels.

/** True on macOS (Cmd instead of Ctrl). */
export function isMacPlatform(
  nav: Pick<Navigator, "userAgent"> | undefined = globalThis.navigator,
): boolean {
  return nav !== undefined && /Mac|iPhone|iPad/.test(nav.userAgent);
}
