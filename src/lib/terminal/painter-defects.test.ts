// The defects that the two reviews of PR #84 found in the coloring (m1-terminal-panel CR-002, THINK r6):
// one test or more each, on the real xterm. The clock is simulated: nothing depends on how fast the
// computer is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Terminal, type IDecoration, type IDecorationOptions } from "@xterm/xterm";
import { commandParts, outputParts, type TextPart } from "./highlight";
import { BUSY_PAINT_MS, createPainter, PAINT_MS, type Painter, type TextColors } from "./painter";
import { terminalColors } from "./theme";

/** Every kind is its own "color", to tell them apart. */
const colors = new Proxy({}, { get: (_, kind) => kind }) as TextColors;
const PROMPT = "[me@host dir]$ ";

let term: Terminal;
let painter: Painter;
let made: { options: IDecorationOptions; decoration: IDecoration }[];

function setup(cols = 80, rows = 10, scrollback = 100) {
  term = new Terminal({ cols, rows, allowProposedApi: true, scrollback });
  made = [];
  const register = term.registerDecoration.bind(term);
  vi.spyOn(term, "registerDecoration").mockImplementation((options) => {
    const decoration = register(options);
    if (decoration) made.push({ options, decoration });
    return decoration;
  });
  painter = createPainter(term, colors);
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  painter.dispose();
  term.dispose();
  vi.useRealTimers();
});

async function write(data: string) {
  term.write(data);
  await vi.advanceTimersByTimeAsync(1);
}
/** Long enough for a pass, also while output runs. */
const painted = () => vi.advanceTimersByTimeAsync(BUSY_PAINT_MS + 2 * PAINT_MS);
const inUse = () => made.filter(({ decoration }) => !decoration.isDisposed);
/** What is colored now, as `row kind:text`. */
const shown = () =>
  inUse()
    .map(({ options: o }) => {
      const line = term.buffer.active.getLine(o.marker.line)?.translateToString(true) ?? "";
      return `${o.marker.line} ${o.foregroundColor}:${line.slice(o.x, o.x! + o.width!)}`;
    })
    .sort();
/** The lines of the decorations that xterm itself still holds, in its order. */
const held = () => {
  const { _core } = term as unknown as {
    _core: { _decorationService: { decorations: Iterable<IDecoration> } };
  };
  return [..._core._decorationService.decorations].map(({ marker }) => marker.line);
};
/** Types as a user does; the shell echoes. */
async function type(text: string) {
  for (const key of text) {
    term.input(key, true);
    await write(key === "\r" ? "\r\n" : key);
  }
}

describe("where a command starts", () => {
  it.each([
    ["the device", "\x1b[c"],
    ["the cursor's place", "\x1b[6n"],
    ["a mode", "\x1b[?2004$p"],
    ["a setting", "\x1bP$qm\x1b\\"],
  ])("is not what xterm answers by itself about %s", async (_, question) => {
    setup();
    const sent: string[] = [];
    term.onData((data) => sent.push(data));
    await write(question);
    expect(sent).toHaveLength(1);
    await write(PROMPT);
    await type("ls -l");
    await painted();
    expect(shown()).toEqual(["0 command:ls", "0 option:-l"]);
  });

  it("is not the focus that xterm reports, nor the mouse", async () => {
    setup();
    await write("$ ");
    for (const report of ["\x1b[I", "\x1b[O", "\x1b[<0;3;1M"]) term.input(report, false);
    await write("\r\x1b[K" + PROMPT);
    await type("ls -l");
    await painted();
    expect(shown()).toEqual(["0 command:ls", "0 option:-l"]);
  });

  it("is not the key that starts an ended shell again", async () => {
    setup();
    await write("$ ");
    await type("exit\r");
    await write("Process ended.\r\n");
    term.input(" ", true);
    await write(PROMPT);
    await type("ls -l");
    await painted();
    expect(shown()).toEqual(["0 command:exit", "2 command:ls", "2 option:-l"]);
  });

  it("is after the prompt also when the typing began before it", async () => {
    setup();
    await type("ls");
    await write("\r" + PROMPT + "ls");
    await type(" -l");
    await painted();
    expect(shown()).toEqual(["0 command:ls", "0 option:-l"]);
  });

  it.each([
    ["日本", "日本", " -l", ["0 command:日本", "0 option:-l"]],
    ["lss\x7f", "ls", " -l", ["0 command:ls", "0 option:-l"]],
    ["\x1b[C", "", "ls -l", ["0 command:ls", "0 option:-l"]],
  ])("is right after %j typed ahead", async (keys, echo, then, expected) => {
    setup();
    for (const key of keys.startsWith("\x1b") ? [keys] : keys) term.input(key, true);
    await write("$ " + echo);
    await type(then);
    await painted();
    const texts = inUse().map(({ options: o }) => [o.foregroundColor, o.x, o.width]);
    if (echo === "日本")
      expect(texts).toEqual([
        ["command", 2, 4],
        ["option", 7, 2],
      ]);
    else expect(shown()).toEqual(expected);
  });

  it("stays when Ctrl+D or Enter edit the line instead of ending it", async () => {
    setup();
    await write("$ ");
    await type("git chxeckout -b y");
    await write("\x1b[10D");
    term.input("\x04", true);
    await write("\x1b[P");
    await type("k");
    await painted();
    expect(shown()).toEqual(["0 command:git", "0 option:-b"]);
    // Enter takes an answer from the shell's menu; the line goes on.
    await write("\r\n$ ");
    await type("cd sr");
    term.input("\r", true);
    await write("c/");
    await type("lib");
    await painted();
    expect(shown().filter((s) => s.startsWith("1"))).toEqual(["1 command:cd", "1 path:src/lib"]);
  });

  it("follows the prompt when Tab lists several answers", async () => {
    setup();
    await write("$ ");
    await type("git che");
    term.input("\t", true);
    await write("\r\ncheckout  cherry-pick\r\n$ git che");
    await painted();
    expect(shown()).toContain("2 command:git");
    await type("ckout -b x");
    await painted();
    expect(shown().filter((s) => s.startsWith("2"))).toEqual(["2 command:git", "2 option:-b"]);
  });

  it("follows the prompt when the terminal is cleared", async () => {
    setup();
    await write("a\r\nb\r\n$ ");
    await type("git che");
    term.clear();
    await type("ckout -b x");
    await painted();
    expect(shown()).toEqual(["0 command:git", "0 option:-b"]);
  });

  it("is forgotten on a reset", async () => {
    setup();
    await write("$ ");
    await type("git status");
    await painted();
    await write("\x1bc$ error: cannot open file");
    await painted();
    expect(shown()).toEqual(["0 error:error"]);
  });

  it("is dropped when another text stands where the prompt was", async () => {
    setup();
    await write("$ ");
    await type("git status\r");
    await write("\x1b[H\x1b[Kerror: cannot open file");
    await painted();
    expect(shown()).toEqual(["0 error:error"]);
  });
});

describe("the colors of the program", () => {
  it("win also when they come after the app's, and the app's come back", async () => {
    setup();
    await write("error one");
    await painted();
    expect(shown()).toEqual(["0 error:error"]);
    await write("\r\x1b[32merror one\x1b[0m");
    await painted();
    expect(shown()).toEqual([]);
    await write("\rerror one");
    await painted();
    expect(shown()).toEqual(["0 error:error"]);
  });

  it("are also a background alone", async () => {
    setup();
    await write("\x1b[41merror\x1b[0m\r\nerror");
    await painted();
    expect(shown()).toEqual(["1 error:error"]);
  });
});

describe("dimmed text", () => {
  it("keeps the look that the program gave it", async () => {
    setup();
    await write("\x1b[2m12 errors\x1b[0m\r\nerror");
    await painted();
    expect(shown()).toEqual(["1 error:error"]);
  });
});

describe("the decorations", () => {
  it("leave nothing in xterm when a wrapped command is painted at every key", async () => {
    setup(20);
    await write("$ ");
    for (const key of "echo 11 22 33 44 55 66 77 88 99 11 22") {
      await type(key);
      await painted();
      expect(held()).toHaveLength(inUse().length);
    }
    expect(shown().filter((s) => s.includes("number"))).not.toEqual([]);
    painter.setEnabled(false);
    expect(held()).toEqual([]);
  });

  it("leave nothing in xterm when the screen is erased", async () => {
    setup();
    for (let i = 0; i < 5; i++) {
      await write("\x1b[H\x1b[2J" + "error 1 ok\r\n".repeat(8));
      await painted();
      expect(inUse()).toHaveLength(24);
      expect(held()).toHaveLength(24);
    }
  });

  it("come back on the second row when the shell draws the same text again", async () => {
    setup(20);
    const line = "$ echo aaaaaaaaaaaa bbb /etc/hosts";
    await write("$ ");
    await type(line.slice(2));
    await painted();
    const before = shown();
    expect(before).toContain("1 path:/etc/hosts");
    await write(`\x1b[A\r\x1b[J${line}`);
    await painted();
    expect(shown()).toEqual(before);
  });

  it("stay right whatever the program and the user do", async () => {
    const steps: (string | (() => unknown))[] = [
      "error 12 /a/b\r\n",
      "\x1b[H\x1b[2J",
      "\x1b[J",
      "\x1b[3L",
      "\x1b[2M",
      "\x1b[2;5r\x1b[5;1H\r\n\r\nok\x1b[r",
      "\x1bM",
      "\x1b[3S",
      "\x1b[2T",
      "warning 3 ".repeat(9) + "\r\n",
      "x 1\r\n".repeat(130),
      "\x1b[A\r",
      "\x1b[31mfailed\x1b[0m 5",
      "\x1b[?1049h error \x1b[?1049l",
      "\x1bc",
      "\r\n$ ",
      () => term.resize(15 + random(40), 4 + random(10)),
      () => term.clear(),
      () => term.scrollLines(random(9) - 4),
      () => type("ls -l"),
    ];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    setup(30, 8);
    for (let i = 0; i < 400; i++) {
      const step = steps[random(steps.length)]!;
      if (typeof step === "string") await write(step);
      else await step();
      if (random(3)) continue;
      await painted();
      const lines = held();
      expect(lines).toHaveLength(inUse().length);
      expect(lines).toEqual([...lines].sort((a, b) => a - b));
      // The same as after painting everything from nothing.
      const now = shown();
      painter.setEnabled(false);
      expect(held()).toEqual([]);
      painter.setEnabled(true);
      await painted();
      expect(now).toEqual(shown());
    }
  }, 30_000);

  it("do not read a line as long as the scrollback", async () => {
    setup(130, 40, 5000);
    await write("x1 ".repeat(170_000) + "\r\nerror");
    await painted();
    expect(shown()).toEqual([expect.stringMatching(/error:error$/)]);
    const read = vi.spyOn(
      Object.getPrototypeOf(term.buffer.active.getLine(0)!) as { translateToString(): string },
      "translateToString",
    );
    term.scrollLines(-1);
    await painted();
    term.input("a", true);
    await painted();
    const rows = read.mock.calls.length;
    read.mockRestore();
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThan(200);
  });
});

describe("the sixteen colors", () => {
  it("do not take a nearly white color for a yellow", () => {
    const vars: Record<string, string> = {
      "--wb-syntax-variable": "#f8f8f2",
      "--wb-syntax-string": "#f1fa8c",
    };
    expect(terminalColors("dark", (name) => vars[name] ?? "").yellow).toBe("#f1fa8c");
  });
});

describe("the words", () => {
  const of = (text: string, parts: TextPart[]) =>
    parts.map(({ start, end, kind }) => `${kind}:${text.slice(start, end)}`);

  it.each<[string, string[]]>([
    [
      'git commit -m "fix issue # 4 now" && npm test',
      ["command:git", "option:-m", 'string:"fix issue # 4 now"', "operator:&&", "command:npm"],
    ],
    ['ls # it\'s "all"', ["command:ls", 'comment:# it\'s "all"']],
    ["cat src/città/file.ts", ["command:cat", "path:src/città/file.ts"]],
    [
      "echo it\\'s && ls -l # c",
      ["command:echo", "operator:&&", "command:ls", "option:-l", "comment:# c"],
    ],
    ['echo \\"a \\\\"b c"', ["command:echo", 'string:"b c"']],
    ["\\ls -l", ["command:\\ls", "option:-l"]],
    [
      'dir "C:\\my dir\\" && type C:\\src\\a.ts .\\b\\c src\\d.ts',
      [
        "command:dir",
        'string:"C:\\my dir\\"',
        "operator:&&",
        "command:type",
        "path:C:\\src\\a.ts",
        "path:.\\b\\c",
        "path:src\\d.ts",
      ],
    ],
    ["C:\\tools\\run.exe /x", ["command:C:\\tools\\run.exe", "path:/x"]],
  ])("of a command: %s", (text, parts) => expect(of(text, commandParts(text))).toEqual(parts));

  it.each<[string, string[]]>([
    ["/home/me/Università/a.txt", ["path:/home/me/Università/a.txt"]],
    ["error in src/città/file.ts:3", ["error:error", "path:src/città/file.ts:3"]],
    ["~/Документы/à.md", ["path:~/Документы/à.md"]],
    ["C:\\src\\a.ts(3,5): error TS1: x", ["path:C:\\src\\a.ts(3,5)", "error:error"]],
    ["  --> src\\città\\main.rs:10:5", ["path:src\\città\\main.rs:10:5"]],
    ["\\\\server\\dati\\a.txt", ["path:\\\\server\\dati\\a.txt"]],
    ['in "C:\\my dir\\" and "b"', ['string:"C:\\my dir\\"', 'string:"b"']],
    ["one\\ntwo and \\d+", []],
  ])("of the output: %s", (text, parts) => expect(of(text, outputParts(text))).toEqual(parts));
});
