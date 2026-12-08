// Rules of the log access commands (m1-log-access, THINK decisions 3-4).

/** Longest marker written to the log, in characters. */
export const MAX_MARKER_LENGTH = 1000;

/** The text written for a marker: trimmed and cut to MAX_MARKER_LENGTH; null when empty. */
export function markerText(raw: string): string | null {
  const text = [...raw.trim()].slice(0, MAX_MARKER_LENGTH).join("").trim();
  return text === "" ? null : text;
}

/** True when a marker, written at info level, would be dropped at the running `level`. */
export function markerDropped(level: string): boolean {
  return level === "error" || level === "warn" || level === "off";
}
