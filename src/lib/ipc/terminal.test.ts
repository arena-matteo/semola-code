import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Channel, InvokeArgs } from "@tauri-apps/api/core";
import { spawnTerminal, utf8Length, type TerminalEvent } from "./terminal";

afterEach(() => clearMocks());

describe("terminal client", () => {
  it("spawns with the size and the folder, and routes channel events to the handler", async () => {
    const calls: [string, InvokeArgs | undefined][] = [];
    let channel: Channel<TerminalEvent> | undefined;
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "terminal_spawn") {
        channel = (args as { onEvent: Channel<TerminalEvent> }).onEvent;
        return "t1";
      }
      return null;
    });
    const events: TerminalEvent[] = [];
    const t = await spawnTerminal({ cwd: "/work/project", cols: 80, rows: 24 }, (e) =>
      events.push(e),
    );
    expect(t.id).toBe("t1");
    const spawn = calls[0][1] as Record<string, unknown>;
    expect(calls[0][0]).toBe("terminal_spawn");
    expect({ cwd: spawn.cwd, cols: spawn.cols, rows: spawn.rows }).toEqual({
      cwd: "/work/project",
      cols: 80,
      rows: 24,
    });

    channel!.onmessage({ kind: "data", data: "$ " });
    channel!.onmessage({ kind: "exit", code: 0 });
    expect(events).toEqual([
      { kind: "data", data: "$ " },
      { kind: "exit", code: 0 },
    ]);
  });

  it("leaves cwd out when none is given", async () => {
    let spawnArgs: Record<string, unknown> = {};
    mockIPC((cmd, args) => {
      if (cmd === "terminal_spawn") spawnArgs = args as Record<string, unknown>;
      return "t2";
    });
    await spawnTerminal({ cols: 10, rows: 5 }, () => {});
    expect("cwd" in spawnArgs).toBe(false);
  });

  it("write, resize, ack (in UTF-8 bytes) and kill name the terminal", async () => {
    const calls: [string, InvokeArgs | undefined][] = [];
    mockIPC((cmd, args) => {
      if (cmd === "terminal_spawn") return "t3";
      calls.push([cmd, args]);
      return null;
    });
    const t = await spawnTerminal({ cols: 80, rows: 24 }, () => {});
    await t.write("ls\r");
    await t.resize(120, 40);
    await t.ack("é€");
    await t.kill();
    expect(calls).toEqual([
      ["terminal_write", { id: "t3", data: "ls\r" }],
      ["terminal_resize", { id: "t3", cols: 120, rows: 40 }],
      ["terminal_ack", { id: "t3", bytes: 5 }],
      ["terminal_kill", { id: "t3" }],
    ]);
  });

  it("counts UTF-8 bytes like Rust", () => {
    expect(utf8Length("abc")).toBe(3);
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("😀")).toBe(4);
  });
});
