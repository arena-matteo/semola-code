// Go to Line/Column (m1-status-bar, THINK decision 4): what the user types in the box, and where
// it leads in the document.
import { countColumn, findColumn, type Text } from "@codemirror/state";
import { t } from "../i18n";

export interface GotoTarget {
  /** 1-based. */
  line: number;
  /** 1-based visual column (tabs count as the tab size); the line's start when absent. */
  col?: number;
}

/** "42", "42:7" or "42,7" (spaces allowed around the parts); null for anything else. */
export function parseGotoLine(input: string): GotoTarget | null {
  const match = /^\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$/.exec(input);
  if (!match) return null;
  const line = Number(match[1]);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  if (match[2] === undefined) return { line };
  const col = Number(match[2]);
  if (!Number.isSafeInteger(col) || col < 1) return null;
  return { line, col };
}

/** The document offset for a target, clamped to the last line and to the line's end. */
export function gotoOffset(doc: Text, target: GotoTarget, tabSize: number): number {
  const line = doc.line(Math.min(Math.max(1, target.line), doc.lines));
  if (target.col === undefined) return line.from;
  const width = countColumn(line.text, tabSize);
  return line.from + findColumn(line.text, Math.min(target.col - 1, width), tabSize);
}

/** The box's prompt: where the cursor is and how many lines there are. */
export function gotoPrompt(line: number, lines: number): string {
  return t("goto.prompt", { line, lines });
}
