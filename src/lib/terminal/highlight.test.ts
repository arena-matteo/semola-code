import { describe, expect, it } from "vitest";
import { commandParts, LINE_LIMIT, outputParts, type TextPart } from "./highlight";

/** The parts as `kind:text`, in order. */
const show = (text: string, parts: TextPart[]) =>
  parts.map((p) => `${p.kind}:${text.slice(p.start, p.end)}`);
const command = (text: string) => show(text, commandParts(text));
const output = (text: string) => show(text, outputParts(text));

describe("the typed command", () => {
  it.each<[string, string[]]>([
    ["ls", ["command:ls"]],
    ["ls -la --color=auto src", ["command:ls", "option:-la", "option:--color"]],
    [
      'git commit -m "fix: 2 errors" --no-verify && npm test',
      [
        "command:git",
        "option:-m",
        'string:"fix: 2 errors"',
        "option:--no-verify",
        "operator:&&",
        "command:npm",
      ],
    ],
    [
      "cat /etc/hosts | grep -n 127 > ~/out.txt; echo done",
      [
        "command:cat",
        "path:/etc/hosts",
        "operator:|",
        "command:grep",
        "option:-n",
        "number:127",
        "operator:>",
        "path:~/out.txt",
        "operator:;",
        "command:echo",
      ],
    ],
    ["FOO=1 BAR=x make -j 8", ["number:1", "command:make", "option:-j", "number:8"]],
    ["./run.sh src/main.rs", ["command:./run.sh", "path:src/main.rs"]],
    [
      "echo $HOME ${USER} $?",
      ["command:echo", "variable:$HOME", "variable:${USER}", "variable:$?"],
    ],
    [
      "curl -s https://example.com/a?b=1 2>&1",
      ["command:curl", "option:-s", "link:https://example.com/a?b=1", "operator:2>&1"],
    ],
    ["ls # rm -rf / && x", ["command:ls", "comment:# rm -rf / && x"]],
    ["echo a#b", ["command:echo"]],
    // Still being typed: an open string goes to the end.
    ['git commit -m "wip && ls', ["command:git", "option:-m", 'string:"wip && ls']],
    ["", []],
    ["   ", []],
  ])("%s", (text, parts) => expect(command(text)).toEqual(parts));
});

describe("the output", () => {
  it.each<[string, string[]]>([
    [
      'src/lib/a.ts:42:7 - error TS2345: Argument of type "string" is not assignable',
      ["path:src/lib/a.ts:42:7", "error:error", 'string:"string"'],
    ],
    ["warning: unused variable at ./src/main.rs:10", ["warning:warning", "path:./src/main.rs:10"]],
    [
      " Tests  1183 passed (1183) in 12.5s",
      ["number:1183", "success:passed", "number:1183", "number:12.5s"],
    ],
    ["see https://example.com/report?id=7.", ["link:https://example.com/report?id=7"]],
    ["(https://example.com/a)", ["link:https://example.com/a"]],
    [
      "drwxr-xr-x. 2 semola 4096 Dec 16 14:29 docs",
      ["number:2", "number:4096", "number:16", "number:14:29"],
    ],
    ["bash: foo: command not found", ["error:not found"]],
    ["/usr/bin/env ~/x ../y/z.txt", ["path:/usr/bin/env", "path:~/x", "path:../y/z.txt"]],
    ["it's fine, don't worry", []],
    ["v1.2.3 abc123 and 5/7 of 80%", ["number:80%"]],
    ["errorless okay", []],
    ["plain words only", []],
  ])("%s", (text, parts) => expect(output(text)).toEqual(parts));

  it("leaves very long lines alone, and is quick on lines made to be slow", () => {
    expect(outputParts("error ".repeat(LINE_LIMIT))).toEqual([]);
    expect(commandParts("a ".repeat(LINE_LIMIT))).toEqual([]);
    const started = performance.now();
    for (const piece of ['"', "'", "/a", "a/", "a.", "\\", "1.", "--a", "$", "a=b ", "https://"]) {
      const line = piece.repeat(LINE_LIMIT / piece.length);
      outputParts(line);
      commandParts(line);
    }
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("gives parts in order that never overlap", () => {
    const line = "error \"a/b\" /c/d:1 https://x.y/z 12 warning ok 'q' ./e";
    for (const parts of [outputParts(line), commandParts(line)]) {
      let at = 0;
      for (const { start, end } of parts) {
        expect(start).toBeGreaterThanOrEqual(at);
        expect(end).toBeGreaterThan(start);
        at = end;
      }
    }
  });
});
