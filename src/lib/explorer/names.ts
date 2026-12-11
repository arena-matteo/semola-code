// Names for New File / New Folder (m1-explorer-create, THINK decision 1): the same rules as
// src-tauri/crates/workspace/src/names.rs, for feedback while the name is typed. Rust's check
// decides; both are tested against name-cases.json.
import type { NameIssue, NameProblem } from "../ipc/types";

/** Whose rules apply: Windows, or Linux, macOS and the other Unix systems. */
export type NameOs = "windows" | "unix";

/** Refused (`error`), or accepted with the warnings (Windows rules on other systems). */
export type NameCheck = { error: NameProblem } | { error?: undefined; warnings: NameProblem[] };

const RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);
const WINDOWS_CHARS = new Set(["<", ">", ":", '"', "|", "?", "*"]);
export const MAX_SEGMENT_BYTES = 255;

/** Rust's `char::is_control`: the C0 and C1 control characters and DEL. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** The system the app runs on, from the user agent. */
export function currentNameOs(): NameOs {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)
    ? "windows"
    : "unix";
}

function isSeparator(c: string, os: NameOs): boolean {
  return c === "/" || (os === "windows" && c === "\\");
}

/** The segments of a name, split on the separators of `os`. */
export function segments(name: string, os: NameOs): string[] {
  return name.split(os === "windows" ? /[\\/]/ : "/");
}

function windowsIssues(segment: string, os: NameOs): NameIssue[] {
  const issues: NameIssue[] = [];
  const stem = segment.split(".")[0].trimEnd();
  if (RESERVED.has(stem.toUpperCase())) issues.push("reserved");
  if (segment.endsWith(".") || segment.endsWith(" ")) issues.push("trailingDotOrSpace");
  if ([...segment].some((c) => WINDOWS_CHARS.has(c) || (os === "unix" && c === "\\"))) {
    issues.push("invalidChar");
  }
  return issues;
}

/** Checks a name typed for a new entry, with the rules of `os`. */
export function checkName(name: string, os: NameOs = currentNameOs()): NameCheck {
  const refuse = (issue: NameIssue, segment: string): NameCheck => ({
    error: { issue, segment },
  });
  if (name === "") return refuse("empty", "");
  if (isSeparator(name[0], os)) return refuse("absolute", name);
  const warnings: NameProblem[] = [];
  for (const segment of segments(name, os)) {
    if (segment === "") return refuse("emptySegment", segment);
    if (segment === "." || segment === "..") return refuse("dotSegment", segment);
    if (CONTROL.test(segment)) return refuse("control", segment);
    if (new TextEncoder().encode(segment).length > MAX_SEGMENT_BYTES) {
      return refuse("tooLong", segment);
    }
    const issues = windowsIssues(segment, os);
    if (os === "windows") {
      if (issues.length > 0) return refuse(issues[0], segment);
    } else {
      warnings.push(...issues.map((issue) => ({ issue, segment })));
    }
  }
  return { warnings };
}
