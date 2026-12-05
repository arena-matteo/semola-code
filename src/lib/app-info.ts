/** Product name shown in the window title and the workbench. Mirrors APP_TITLE in src-tauri/src/lib.rs. */
export const APP_TITLE = "Semola Code";

/**
 * Window title for the active editor: "Semola Code" with no file, "notes.md — Semola Code" for a
 * saved file, and a leading "● " when the buffer has unsaved changes.
 */
export function formatWindowTitle(fileName?: string, dirty = false): string {
  const name = fileName?.trim();
  if (!name) return APP_TITLE;
  return `${dirty ? "● " : ""}${name} — ${APP_TITLE}`;
}
