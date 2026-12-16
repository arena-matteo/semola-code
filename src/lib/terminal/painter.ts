// Colors the visible lines of a terminal (m1-terminal-panel CR-002, THINK r5 3-6) with xterm's
// decorations: they change how cells look, never the text, so copy, find and the log get what they
// always got. Only cells the program left uncolored; only the normal screen, never the alternate
// one of full-screen programs (vim, less). What to color is highlight.ts's.
import type { IBufferCell, IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { commandParts, LINE_LIMIT, outputParts, type TextKind } from "./highlight";

export type TextColors = Readonly<Record<TextKind, string>>;

/** The lines are looked at again at most this often. */
export const PAINT_MS = 60;
/** While a long output runs past, its lines are gone before they can be read: less often. */
export const BUSY_PAINT_MS = 250;
/** An output with no longer pause than this is still running. */
const OUTPUT_GAP_MS = 50;

/** A painted line (with the rows it wraps onto) as it was when painted. */
interface Painted {
  /** On its first row. */
  marker: IMarker;
  signature: string;
  /** The markers of its other rows. */
  rows: IMarker[];
  decorations: IDecoration[];
}

/** A typed command: where it starts in its line, and what stood before it then. */
interface Command {
  /** On the line's first row. */
  marker: IMarker;
  /** In cells from the start of the line, over its rows. */
  start: number;
  /** The line is this command only while it still begins with this text. */
  prompt: string;
  /** Enter has not been pressed yet. */
  open: boolean;
}

const COMMANDS_KEPT = 200;
/** Enter, Ctrl+C and Ctrl+D. */
const ENDS = ["\r", "\u0003", "\u0004"];
/** What xterm answers by itself after ESC (device, cursor and mode reports, focus, mouse, colors). */
const AUTOMATIC = /^(?:[\]P]|\[(?:[IO]$|[M<]|[?>=]?[\d;]*\$?[cnRtxy]$))/;
/** One cell per UTF-16 unit: offsets in the text are columns. */
const PLAIN = /^[\x20-\x7e\u00a0-\u02ff\u0370-\u052f\u2010-\u2027]*$/;

export interface Painter {
  setEnabled(on: boolean): void;
  /** New colors (theme or palette): everything is painted again. */
  setColors(colors: TextColors): void;
  dispose(): void;
}

export function createPainter(term: Terminal, colors: TextColors, enabled = true): Painter {
  const painted = new Map<IMarker, Painted>();
  const commands: Command[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** Passes in a row that found most of the lines in view changed. */
  let busy = 0;
  /** When the last output came: once it is over (scrolling back) nothing has to wait. */
  let written = -Infinity;
  const running = () => performance.now() - written < OUTPUT_GAP_MS;
  /** Keys pressed before there is a prompt: the shell shows them after it. */
  let ahead = "";
  /** While true every decoration has the same line for xterm: see `clear`. */
  let flat = false;
  const cell: IBufferCell = term.buffer.active.getNullCell();

  const normal = () => term.buffer.active.type === "normal";

  /**
   * The marker given to a decoration. xterm keeps the decorations sorted by line and looks them up
   * there to remove them; one whose marker died (line -1) is not found, stays for ever and hides
   * others. So the decorations do not follow a marker's end by themselves: the next pass sees it
   * and removes them all.
   */
  const rowOf = (marker: IMarker): IMarker => ({
    id: marker.id,
    isDisposed: false,
    get line() {
      return flat ? 0 : marker.line;
    },
    onDispose: () => ({ dispose: () => undefined }),
    dispose: () => undefined,
  });

  function drop(line: Painted): void {
    painted.delete(line.marker);
    // The decorations first: xterm finds them by their marker's line.
    line.decorations.forEach((decoration) => decoration.dispose());
    line.rows.forEach((marker) => marker.dispose());
    line.marker.dispose();
  }

  /** Removes every decoration, also when dead markers have put xterm's list out of order. */
  function clear(): void {
    flat = true;
    for (const line of painted.values()) line.decorations.forEach((each) => each.dispose());
    flat = false;
    [...painted.values()].forEach((line) => drop({ ...line, decorations: [] }));
  }

  function soon(): void {
    if (enabled && !disposed)
      timer ??= setTimeout(paint, busy > 1 && running() ? BUSY_PAINT_MS : PAINT_MS);
  }

  /** The first row of the line that row `y` belongs to. */
  function firstRow(y: number): number {
    const buffer = term.buffer.active;
    while (y > 0 && buffer.getLine(y)?.isWrapped) y--;
    return y;
  }

  /** The text of a line over its rows, and the cell each of its characters starts at. */
  function readLine(first: number, last: number): { text: string; cellOf: (i: number) => number } {
    const buffer = term.buffer.active;
    let text = "";
    for (let y = first; y <= last; y++)
      text += buffer.getLine(y)?.translateToString(y === last) ?? "";
    if (PLAIN.test(text)) return { text, cellOf: (i) => i };
    // Wide or combined characters: the cells are walked one by one.
    const cells: number[] = [];
    let walked = "";
    for (let y = first; y <= last; y++) {
      const line = buffer.getLine(y);
      for (let x = 0; line && x < term.cols; x++) {
        if (!line.getCell(x, cell) || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let i = 0; i < chars.length; i++) cells.push((y - first) * term.cols + x);
        walked += chars;
      }
    }
    const end = last - first + 1;
    return { text: walked.trimEnd(), cellOf: (i) => cells[i] ?? end * term.cols };
  }

  function indexAt(text: string, cellOf: (i: number) => number, start: number): number {
    let i = 0;
    while (i < text.length && cellOf(i) < start) i++;
    return i;
  }

  /** The cell last read has no color of the program's (dimmed text is one too). */
  const plain = () =>
    Boolean(cell.isFgDefault() && cell.isBgDefault() && !cell.isInverse() && !cell.isDim());

  /** Whether the program gave no color to the cells `from`..`to` of row `y`. */
  function uncolored(y: number, from: number, to: number): boolean {
    const line = term.buffer.active.getLine(y);
    for (let x = from; x < to; x++) if (!line?.getCell(x, cell) || !plain()) return false;
    return line !== undefined;
  }

  /** Where the program's colors change in a line: part of what makes it a different line. */
  function colorsOf(first: number, last: number): string {
    let out = "";
    let was = true;
    for (let y = first; y <= last; y++) {
      const line = term.buffer.active.getLine(y);
      for (let x = 0; line && x < term.cols; x++) {
        if (!line.getCell(x, cell) || plain() === was) continue;
        was = !was;
        out += `${(y - first) * term.cols + x},`;
      }
    }
    return out;
  }

  const lastRow = (y: number) => {
    while (term.buffer.active.getLine(y + 1)?.isWrapped) y++;
    return y;
  };

  /** The text of a line before its cell `start`, and the cell each of its characters starts at. */
  function before(first: number, start: number): { text: string; cellOf: (i: number) => number } {
    if (start > LINE_LIMIT) return { text: "", cellOf: () => 0 };
    const last = Math.min(lastRow(first), first + Math.floor(start / term.cols));
    const { text, cellOf } = readLine(first, last);
    return { text: text.slice(0, indexAt(text, cellOf, start)), cellOf };
  }

  const offset = (y: number) => y - term.buffer.active.baseY - term.buffer.active.cursorY;

  /** Paints a line if it changed; true when it did. */
  function paintLine(first: number, last: number, command: Command | undefined): boolean {
    const { cols } = term;
    const old = [...painted.values()].find((line) => line.marker.line === first);
    // Told by its rows, before reading it: a line can be as long as the whole scrollback.
    if ((last - first) * cols > 2 * LINE_LIMIT) {
      if (old) drop(old);
      return false;
    }
    const { text, cellOf } = readLine(first, last);
    const from = command ? indexAt(text, cellOf, command.start) : 0;
    const typed = command !== undefined && text.slice(0, from).trimEnd() === command.prompt;
    const signature = `${cols} ${typed ? from : -1} ${colorsOf(first, last)} ${text}`;
    if (old?.signature === signature) return false;
    if (old) drop(old);
    if (text.trim() === "") return old !== undefined;
    const marker = term.registerMarker(offset(first));
    if (!marker) return true;
    const line: Painted = { marker, signature, rows: [], decorations: [] };
    painted.set(marker, line);
    if (text.length > LINE_LIMIT) return true;

    const parts = typed ? commandParts(text.slice(from)) : outputParts(text);
    const at = typed ? from : 0;
    const rows = new Map<number, IMarker>([[first, marker]]);
    for (const part of parts) {
      const begin = cellOf(part.start + at);
      const end = part.end + at < text.length ? cellOf(part.end + at) : cellOf(text.length);
      const stop = Math.max(begin + 1, Math.min(end, cellOf(part.end + at - 1) + 2));
      // A part that wraps is painted on each of its rows.
      for (let y = first + Math.floor(begin / cols); y <= last; y++) {
        const start = (y - first) * cols;
        if (start >= stop) break;
        const [x, until] = [Math.max(0, begin - start), Math.min(cols, stop - start)];
        if (!uncolored(y, x, until)) continue;
        let row = rows.get(y);
        if (!row) {
          row = term.registerMarker(offset(y));
          if (!row) continue;
          rows.set(y, row);
          line.rows.push(row);
        }
        const decoration: IDecoration | undefined = term.registerDecoration({
          marker: rowOf(row),
          x,
          width: until - x,
          foregroundColor: colors[part.kind],
          layer: "bottom",
        });
        if (decoration) line.decorations.push(decoration);
      }
    }
    return true;
  }

  /** Paints the lines in view that changed, and forgets those out of view. */
  function paint(): void {
    timer = undefined;
    if (disposed || !enabled || !normal()) return;
    for (const { marker, rows } of painted.values())
      if (marker.isDisposed || rows.some((row) => row.isDisposed)) {
        clear();
        break;
      }
    follow();
    const buffer = term.buffer.active;
    const top = firstRow(buffer.viewportY);
    const bottom = Math.min(buffer.length, buffer.viewportY + term.rows) - 1;
    const commandAt = new Map<number, Command>();
    for (const command of commands)
      if (!command.marker.isDisposed) commandAt.set(firstRow(command.marker.line), command);
    const seen = new Set<number>();
    let changed = 0;
    for (let y = top; y <= bottom;) {
      const last = lastRow(y);
      if (paintLine(y, last, commandAt.get(y))) changed++;
      seen.add(y);
      y = last + 1;
    }
    for (const line of [...painted.values()])
      if (line.marker.isDisposed || !seen.has(line.marker.line)) drop(line);
    busy = running() && changed > term.rows / 2 ? busy + 1 : 0;
  }

  const cursorLine = () => firstRow(term.buffer.active.baseY + term.buffer.active.cursorY);

  /**
   * A shell draws the prompt and what was typed again on another line (Tab with several answers,
   * Ctrl+L, Clear): the open command goes there. On the same line it goes on also after Enter or
   * Ctrl+D, which can edit it (a menu's answer, a character deleted). False when the cursor is on
   * some other text.
   */
  function follow(): boolean {
    const command = commands.at(-1);
    if (!command) return false;
    const first = cursorLine();
    const there = !command.marker.isDisposed && command.marker.line === first;
    if (command.open && there) return true;
    if (!command.open && !there) return false;
    if (before(first, command.start).text.trimEnd() !== command.prompt) return false;
    if (there) return (command.open = true);
    const marker = term.registerMarker(offset(first));
    if (!marker) return false;
    commands.push({ ...command, marker });
    command.open = false;
    return true;
  }

  /** Notes where a command starts: the cursor, when its first key is pressed after a prompt. */
  function typed(data: string): void {
    if (!normal() || (data.startsWith("\u001b") && AUTOMATIC.test(data.slice(1)))) return;
    const ends = ENDS.some((key) => data.includes(key));
    if (!follow()) {
      const last = commands.at(-1);
      if (last) last.open = false;
      const first = cursorLine();
      const { cursorX, cursorY, baseY } = term.buffer.active;
      let start = (baseY + cursorY - first) * term.cols + cursorX;
      const line = before(first, start);
      let prompt = line.text.trimEnd();
      const early = ahead.trimEnd();
      if (early !== "" && prompt.endsWith(early)) {
        start = line.cellOf(prompt.length - early.length);
        prompt = prompt.slice(0, -early.length).trimEnd();
      }
      if (prompt === "") {
        if (ends) ahead = "";
        else if (data === "\u007f") ahead = [...ahead].slice(0, -1).join("");
        // Arrows and the like write nothing.
        else if (data >= " ") ahead += data;
        return;
      }
      ahead = "";
      if (data === "\r") return;
      const marker = term.registerMarker(offset(first));
      if (!marker) return;
      commands.push({ marker, start, prompt, open: true });
    }
    while (commands.length > COMMANDS_KEPT) commands.shift()!.marker.dispose();
    // The next key starts another command.
    if (ends) commands.at(-1)!.open = false;
  }

  function forgetCommands(): void {
    commands.splice(0).forEach((command) => command.marker.dispose());
    ahead = "";
  }

  const listeners = [
    term.onData(typed),
    term.onWriteParsed(() => {
      written = performance.now();
      soon();
    }),
    term.onRender(soon),
    term.onScroll(soon),
    term.onResize(soon),
    // A reset gives new screens, where the old lines' markers would mean other lines.
    term.parser.registerEscHandler({ final: "c" }, () => {
      clear();
      forgetCommands();
      return false;
    }),
    term.buffer.onBufferChange(() => {
      // The decorations belong to the normal screen's rows: none may show on the other one.
      clear();
      soon();
    }),
  ];
  soon();

  return {
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) return soon();
      clearTimeout(timer);
      timer = undefined;
      clear();
    },
    setColors(next) {
      if (JSON.stringify(next) === JSON.stringify(colors)) return;
      colors = next;
      clear();
      soon();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      listeners.forEach((listener) => listener.dispose());
      clear();
      forgetCommands();
    },
  };
}
