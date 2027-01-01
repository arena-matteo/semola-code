// What to color in a line of the terminal (m1-terminal-panel CR-002, THINK r5 3 and 4): the typed
// command like a line of shell, the output by the shape of its words. No DOM and no terminal:
// painter.ts shows it. It says only where and what kind; the text is never changed.

export type TextKind =
  | "command"
  | "option"
  | "string"
  | "number"
  | "path"
  | "link"
  | "operator"
  | "variable"
  | "comment"
  | "error"
  | "warning"
  | "success";

export interface TextPart {
  /** Offsets in the text: from `start` up to, not including, `end`. */
  start: number;
  end: number;
  kind: TextKind;
}

/** Longer lines (minified files, data) are left alone. */
export const LINE_LIMIT = 2000;

/** The kind, or what tells it from the text; null leaves the text to the other rules. */
type Rule = readonly [TextKind | ((text: string) => TextKind | null), RegExp];

const LINK = /\bhttps?:\/\/[^\s"'<>`]*[^\s"'<>`.,;:!?)\]}]/g;

/** `C:\a`, `\\server\a`, `.\a`, with the place in the file as compilers write it. */
const WINDOWS =
  /(?<![\p{L}\p{M}\p{N}_:/\\.~-])(?:[A-Za-z]:[\\/]|\\\\(?=[\p{L}\p{N}])|\.{1,2}\\)[^\s"'<>|:*?;&(),]*(?:\(\d+(?:,\d+)?\)|:\d+(?::\d+)?)?/gu;
/** `a\b.c`: only with an extension, since `\n` and `\d` in other texts are no paths. */
const WINDOWS_RELATIVE =
  /(?<![\p{L}\p{M}\p{N}_:/\\.@+-])[\p{L}\p{M}\p{N}_.@-]+(?:\\[\p{L}\p{M}\p{N}_.@+-]+)+(?:\(\d+(?:,\d+)?\)|:\d+(?::\d+)?)?/gu;
const ifFile = (text: string) => (/\.\p{L}[\p{L}\p{N}]*(?:$|[(:])/u.test(text) ? "path" : null);

/** The first rule that takes a character keeps it. */
const OUTPUT: readonly Rule[] = [
  ["link", LINK],
  // In quotes the backslashes of a Windows path escape nothing, not even the closing quote.
  ["string", /"[A-Za-z]:\\[^"]*"|"(?:[^"\\]|\\.)*"|(?<!\w)'(?:[^'\\]|\\.)*'(?!\w)/g],
  [
    "path",
    /(?<![\p{L}\p{M}\p{N}_:/.~-])(?:~|\.{1,2})?(?:\/[\p{L}\p{M}\p{N}_.@+~-]+)+\/?(?::\d+(?::\d+)?)?/gu,
  ],
  [
    "path",
    /(?<![\p{L}\p{M}\p{N}_:/.@-])[\p{N}.@-]*[\p{L}_][\p{L}\p{M}\p{N}_.@-]*(?:\/[\p{L}\p{M}\p{N}_.@+-]+)+(?::\d+(?::\d+)?)?/gu,
  ],
  ["path", WINDOWS],
  [ifFile, WINDOWS_RELATIVE],
  ["error", /\b(?:errors?|failed|failures?|fatal|panicked|exception|denied|not found)\b/gi],
  ["warning", /\b(?:warnings?|warn|deprecated)\b/gi],
  ["success", /\b(?:ok|passed|success|successful|successfully|succeeded)\b/gi],
  ["number", /(?<![\w.:/-])-?\d+(?:[.,:]\d+)*(?:%|[kKMGT]i?B?|B|ms|s|m|h)?(?![\w/])/g],
];

/**
 * Strings and comments in one pass: a `#` in quotes is text, a quote in a comment too, and an
 * escaped quote opens no string.
 */
const STRING_OR_COMMENT =
  /\\.|"[A-Za-z]:\\[^"]*"|"(?:[^"\\]|\\.)*(?:"|$)|'[^']*(?:'|$)|(?:(?<!\S)#.*$)/g;

const SHELL: readonly Rule[] = [
  [
    (text) => (text.startsWith("\\") ? null : text.startsWith("#") ? "comment" : "string"),
    STRING_OR_COMMENT,
  ],
  ["link", LINK],
  ["variable", /\$(?:\w+|\{[^}]*\}?|[?!#@*$])/g],
  ["operator", /\|\||&&|\d?>>?(?:&\d)?|[|;<&]/g],
  ["option", /(?<=\s)--?[A-Za-z][\w-]*/g],
  ["path", WINDOWS],
  [ifFile, WINDOWS_RELATIVE],
  ["path", /(?<=\s|=|^|>|<)(?:~|\.{1,2})?\/[^\s"'|;&<>]*/g],
  ["path", /(?<=\s|=|>|<)[\p{L}\p{M}\p{N}_.@-]+(?:\/[\p{L}\p{M}\p{N}_.@+-]+)+\/?/gu],
  ["number", /(?<=\s|=)\d+(?:\.\d+)?(?=\s|$)/g],
];

/** A command's name: first in the line or after `|`, `&&`, `||`, `;`, past any `NAME=value`. */
const COMMAND = /(?:^|\|\|?|&&|;)\s*(?:\w+=\S*\s+)*([^\s|;&<>"'$#(){}=]+)(?=[\s|;&<>]|$)/g;

function scan(text: string, rules: readonly Rule[]): { parts: TextPart[]; taken: Uint8Array } {
  const parts: TextPart[] = [];
  const taken = new Uint8Array(text.length);
  for (const [kind, rule] of rules) {
    for (const match of text.matchAll(rule)) {
      const start = match.index;
      const end = start + match[0].length;
      const is = typeof kind === "string" ? kind : kind(match[0]);
      if (!is || taken.subarray(start, end).some(Boolean)) continue;
      taken.fill(1, start, end);
      parts.push({ start, end, kind: is });
    }
  }
  return { parts, taken };
}

const inOrder = (parts: TextPart[]) => parts.sort((a, b) => a.start - b.start);

/** The parts of a line of output. */
export function outputParts(text: string): TextPart[] {
  if (text.length > LINE_LIMIT) return [];
  return inOrder(scan(text, OUTPUT).parts);
}

/** The parts of a typed command (the text after the prompt). */
export function commandParts(text: string): TextPart[] {
  if (text.length > LINE_LIMIT) return [];
  const { parts, taken } = scan(text, SHELL);
  for (const match of text.matchAll(COMMAND)) {
    const end = match.index + match[0].length;
    const start = end - match[1]!.length;
    // `./run.sh` is a command before it is a path; inside a string or a comment it is neither.
    const path = parts.findIndex((p) => p.kind === "path" && p.start >= start && p.end <= end);
    if (path !== -1) parts.splice(path, 1);
    else if (taken.subarray(start, end).some(Boolean)) continue;
    parts.push({ start, end, kind: "command" });
  }
  return inOrder(parts);
}
