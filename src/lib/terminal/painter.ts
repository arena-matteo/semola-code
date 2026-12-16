// Colors the visible lines of a terminal (m1-terminal-panel CR-002, THINK r5 3-6) with xterm's
// decorations: they change how cells look, never the text, so copy, find and the log get what they
// always got. Only cells the program left uncolored; only the normal screen, never the alternate
// one of full-screen programs (vim, less). What to color is highlight.ts's.
import type { IBufferCell, IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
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
  things: IDisposable[];
}

/** Where the user started typing: the prompt ends there. */
interface Command {
  marker: IMarker;
  column: number;
  /** Enter has not been pressed yet. */
  open: boolean;
}

const COMMANDS_KEPT = 200;
/** Enter, Ctrl+C and Ctrl+D. */
const ENDS = ["\r", "\u0003", "\u0004"];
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
  /** The column kept over Ctrl+L, which draws the prompt again elsewhere. */
  let kept: number | null = null;
  const cell: IBufferCell = term.buffer.active.getNullCell();

  const normal = () => term.buffer.active.type === "normal";

  function drop(line: Painted): void {
    painted.delete(line.marker);
    line.things.forEach((thing) => thing.dispose());
    line.marker.dispose();
  }

  const clear = () => [...painted.values()].forEach(drop);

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

  /** Whether the program gave no color to the cells `from`..`to` of row `y`. */
  function uncolored(y: number, from: number, to: number): boolean {
    const line = term.buffer.active.getLine(y);
    for (let x = from; x < to; x++)
      if (!line?.getCell(x, cell)?.isFgDefault() || cell.isInverse()) return false;
    return line !== undefined;
  }

  /** Paints a line if it changed; true when it did. */
  function paintLine(first: number, last: number, command: Command | undefined): boolean {
    const { cols } = term;
    const { text, cellOf } = readLine(first, last);
    const typedAt =
      command === undefined ? -1 : (command.marker.line - first) * cols + command.column;
    const signature = `${cols} ${typedAt} ${text}`;
    const old = [...painted.values()].find((line) => line.marker.line === first);
    if (old?.signature === signature) return false;
    if (old) drop(old);
    if (text.trim() === "") return old !== undefined;
    const offset = (y: number) => y - term.buffer.active.baseY - term.buffer.active.cursorY;
    const marker = term.registerMarker(offset(first));
    if (!marker) return true;
    const line: Painted = { marker, signature, things: [] };
    painted.set(marker, line);
    if (text.length > LINE_LIMIT) return true;

    let from = 0;
    if (typedAt !== -1) while (from < text.length && cellOf(from) < typedAt) from++;
    const parts = typedAt === -1 ? outputParts(text) : commandParts(text.slice(from));
    const rows = new Map<number, IMarker>([[first, marker]]);
    for (const part of parts) {
      const begin = cellOf(part.start + from);
      const end = part.end + from < text.length ? cellOf(part.end + from) : cellOf(text.length);
      const stop = Math.max(begin + 1, Math.min(end, cellOf(part.end + from - 1) + 2));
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
          line.things.push(row);
        }
        const decoration: IDecoration | undefined = term.registerDecoration({
          marker: row,
          x,
          width: until - x,
          foregroundColor: colors[part.kind],
          layer: "bottom",
        });
        if (decoration) line.things.push(decoration);
      }
    }
    return true;
  }

  /** Paints the lines in view that changed, and forgets those out of view. */
  function paint(): void {
    timer = undefined;
    if (disposed || !enabled || !normal()) return;
    const buffer = term.buffer.active;
    const top = firstRow(buffer.viewportY);
    const bottom = Math.min(buffer.length, buffer.viewportY + term.rows) - 1;
    const commandAt = new Map<number, Command>();
    for (const command of commands)
      if (!command.marker.isDisposed) commandAt.set(firstRow(command.marker.line), command);
    const seen = new Set<number>();
    let changed = 0;
    for (let y = top; y <= bottom;) {
      let last = y;
      while (buffer.getLine(last + 1)?.isWrapped) last++;
      if (paintLine(y, last, commandAt.get(y))) changed++;
      seen.add(y);
      y = last + 1;
    }
    for (const line of [...painted.values()])
      if (line.marker.isDisposed || !seen.has(line.marker.line)) drop(line);
    busy = running() && changed > term.rows / 2 ? busy + 1 : 0;
  }

  /** Notes where a command starts: the cursor, when its first key is pressed. */
  function typed(data: string): void {
    if (!normal()) return;
    const buffer = term.buffer.active;
    let current = commands.at(-1);
    const here = () => firstRow(buffer.baseY + buffer.cursorY);
    if (current?.open && (current.marker.isDisposed || firstRow(current.marker.line) !== here()))
      current.open = false;
    if (data === "\f") {
      kept = current?.open ? current.column : null;
      return;
    }
    if (!current?.open && data !== "\r") {
      const marker = term.registerMarker(0);
      if (!marker) return;
      current = { marker, column: kept ?? buffer.cursorX, open: true };
      commands.push(current);
      if (commands.length > COMMANDS_KEPT) commands.shift()!.marker.dispose();
    }
    kept = null;
    // The next key starts another command.
    if (current && ENDS.some((key) => data.includes(key))) current.open = false;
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
      commands.splice(0).forEach((command) => command.marker.dispose());
    },
  };
}
