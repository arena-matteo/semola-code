// The painter on the real xterm, without a page (its buffer, markers and decorations work alone).
import { afterEach, describe, expect, it, vi } from "vitest";
import { Terminal, type IDecoration, type IDecorationOptions } from "@xterm/xterm";
import type { TextKind } from "./highlight";
import { BUSY_PAINT_MS, createPainter, PAINT_MS, type Painter, type TextColors } from "./painter";

const KINDS: TextKind[] = [
  "command",
  "option",
  "string",
  "number",
  "path",
  "link",
  "operator",
  "variable",
  "comment",
  "error",
  "warning",
  "success",
];
/** A color per kind, to tell them apart. */
const colors = Object.fromEntries(
  KINDS.map((kind, i) => [kind, `#0000${(16 + i).toString(16)}`]),
) as TextColors;
const kindOf = (color: string | undefined) => KINDS.find((kind) => colors[kind] === color) ?? color;

let term: Terminal;
let painter: Painter;
let made: { options: IDecorationOptions; decoration: IDecoration }[];

function setup(cols = 80, rows = 10, enabled = true) {
  term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 100 });
  made = [];
  const register = term.registerDecoration.bind(term);
  vi.spyOn(term, "registerDecoration").mockImplementation((options) => {
    const decoration = register(options);
    if (decoration) made.push({ options, decoration });
    return decoration;
  });
  painter = createPainter(term, colors, enabled);
}

afterEach(() => {
  painter.dispose();
  term.dispose();
});

const write = (data: string) => new Promise<void>((done) => term.write(data, done));
const painted = () => new Promise((r) => setTimeout(r, PAINT_MS + 25));
const rowText = (y: number) => term.buffer.active.getLine(y)?.translateToString(true) ?? "";
/** What is colored now, as `row kind:text`. */
const shown = () =>
  made
    .filter(({ decoration }) => !decoration.isDisposed)
    .map(({ options: o }) => {
      const text = rowText(o.marker.line).slice(o.x, o.x! + o.width!);
      return `${o.marker.line} ${kindOf(o.foregroundColor)}:${text}`;
    })
    .sort();
/** Types as a user does; the shell echoes. */
async function type(text: string) {
  for (const key of text) {
    term.input(key, true);
    await write(key === "\r" ? "\r\n" : key);
  }
}

describe("the painter", () => {
  it("colors the output, and the typed command from where the typing started", async () => {
    setup();
    await write("me@pc:~/w$ ");
    await type("git log -n 3");
    await painted();
    expect(shown()).toEqual(["0 command:git", "0 number:3", "0 option:-n"]);
    await type("\r");
    await write('error in "a.ts"\r\nme@pc:~/w$ ');
    await type("ls");
    await painted();
    expect(shown()).toEqual(
      [
        "0 command:git",
        "0 number:3",
        "0 option:-n",
        '1 string:"a.ts"',
        "1 error:error",
        "2 command:ls",
      ].sort(),
    );
  });

  it("never changes the text", async () => {
    setup();
    const text = 'error: "x" at /a/b:1 https://e.x/y';
    await write(`${text}\r\nnext`);
    await painted();
    expect(shown().length).toBeGreaterThan(2);
    expect(rowText(0)).toBe(text);
    expect(rowText(1)).toBe("next");
  });

  it("leaves what the program colored or inverted", async () => {
    setup();
    await write("\x1b[32m+ error 12\x1b[0m\r\n\x1b[7merror\x1b[0m\r\n\x1b[1merror\x1b[0m");
    await painted();
    expect(shown()).toEqual(["2 error:error"]); // bold has no color of its own
  });

  it("reads a wrapped line as one, and paints a part on each of its rows", async () => {
    setup(20);
    // xterm does not lay out again the line with the cursor: the next one has it.
    await write('abcdefghijklmn "one two" 7\r\n');
    await painted();
    expect(shown()).toEqual(['0 string:"one ', "1 number:7", '1 string:two"']);
    term.resize(40, 10);
    await painted();
    expect(shown()).toEqual(["0 number:7", '0 string:"one two"']);
  });

  it("finds the right cells after wide characters and accents", async () => {
    setup();
    await write("日本 error è 42 👍 ok");
    await painted();
    const at = made
      .filter(({ decoration }) => !decoration.isDisposed)
      .map(({ options: o }) => [kindOf(o.foregroundColor), o.x]);
    expect(at).toContainEqual(["error", 5]);
    expect(at).toContainEqual(["number", 13]);
  });

  it("does not touch full-screen programs; the colors come back after them", async () => {
    setup();
    await write("error 1\r\n");
    await painted();
    const before = shown();
    expect(before).toHaveLength(2);
    await write("\x1b[?1049h\x1b[Herror 2 in vim");
    expect(made.every(({ decoration }) => decoration.isDisposed)).toBe(true);
    term.input("x", true);
    await painted();
    expect(made.every(({ decoration }) => decoration.isDisposed)).toBe(true);
    await write("\x1b[?1049l");
    await painted();
    expect(shown()).toEqual(before);
  });

  it("paints only the lines in view, and those scrolled back to", async () => {
    setup(80, 5);
    for (let i = 0; i < 40; i++) await write(`error ${i}\r\n`);
    const rows = () => new Set(shown().map((s) => Number(s.split(" ")[0])));
    // Not a fixed wait: on a slow computer the output counts as running, painted less often.
    await vi.waitFor(() => {
      expect(rows().size).toBeGreaterThan(0);
      expect([...rows()].every((y) => y >= term.buffer.active.viewportY)).toBe(true);
    });
    expect(rows().size).toBeLessThanOrEqual(5);
    term.scrollToTop();
    await vi.waitFor(() => expect([...rows()].sort()).toEqual([0, 1, 2, 3, 4]));
  });

  it("paints less often while a long output runs past, and its end all the same", async () => {
    setup(80, 10);
    let running = true;
    let n = 0;
    const output = (async () => {
      while (running) {
        await write(`error ${n++}\r\n`.repeat(20));
        await new Promise((r) => setTimeout(r, 5));
      }
    })();
    await new Promise((r) => setTimeout(r, 4 * PAINT_MS));
    const before = made.length;
    expect(before).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 2 * BUSY_PAINT_MS));
    running = false;
    await output;
    // At most three passes of ten lines with two parts; every 60 ms would make about eight.
    expect(made.length - before).toBeLessThanOrEqual(3 * 10 * 2);
    await write("last error");
    await new Promise((r) => setTimeout(r, BUSY_PAINT_MS + PAINT_MS));
    expect(shown().filter((s) => s.endsWith("error:error"))).toHaveLength(10);
  });

  it("paints a line again only when it changed", async () => {
    setup();
    await write("error 1\r\n");
    await painted();
    const count = made.length;
    await write("more");
    await painted();
    expect(made).toHaveLength(count);
    await write("\x1b[1;1Hfatal 1\x1b[3;1H");
    await painted();
    expect(shown()).toEqual(["0 error:fatal", "0 number:1"]);
  });

  it("the setting turns it off and on at once; new colors paint again", async () => {
    setup(80, 10, false);
    await write("error");
    await painted();
    expect(made).toEqual([]);
    painter.setEnabled(true);
    await painted();
    expect(shown()).toEqual(["0 error:error"]);
    painter.setColors({ ...colors, error: "#ff0000" });
    await painted();
    expect(shown()).toEqual(["0 #ff0000:error"]);
    painter.setEnabled(false);
    expect(shown()).toEqual([]);
    await write(" error");
    await painted();
    expect(shown()).toEqual([]);
  });

  it("Ctrl+C ends a command; Ctrl+L keeps where it started", async () => {
    setup();
    await write("$ ");
    await type("ls -l");
    term.input("\x03", true);
    await write("^C\r\n$ ");
    await type("cat -n");
    term.input("\f", true);
    await write("\x1b[H\x1b[2J$ cat -n");
    await type(" /etc/hosts");
    await painted();
    expect(shown().filter((s) => s.startsWith(`${term.buffer.active.baseY} `))).toEqual(
      ["command:cat", "option:-n", "path:/etc/hosts"].map(
        (s) => `${term.buffer.active.baseY} ${s}`,
      ),
    );
  });

  it("leaves nothing behind when disposed", async () => {
    setup();
    await write("error 1\r\n");
    await painted();
    painter.dispose();
    expect(shown()).toEqual([]);
    await write("error 2");
    await painted();
    expect(shown()).toEqual([]);
  });
});
