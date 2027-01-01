import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import type { SpawnOptions, TerminalEvent, TerminalHandle } from "../ipc/terminal";
import { TerminalSession, type Screen, type Spawn } from "./session";

class FakeScreen implements Screen {
  cols = 80;
  rows = 24;
  text = "";
  write(data: string, done?: () => void): void {
    this.text += data;
    done?.();
  }
}

interface Started {
  options: SpawnOptions;
  emit: (e: TerminalEvent) => void;
  handle: TerminalHandle & {
    writes: string[];
    acks: string[];
    sizes: [number, number][];
    kills: number;
  };
}

function fakeSpawn(beforeReturn?: (emit: (e: TerminalEvent) => void) => void) {
  const started: Started[] = [];
  const spawn: Spawn = async (options, onEvent) => {
    const n = started.length + 1;
    const handle = {
      id: `t${n}`,
      writes: [] as string[],
      acks: [] as string[],
      sizes: [] as [number, number][],
      kills: 0,
      write: async (d: string) => void handle.writes.push(d),
      resize: async (c: number, r: number) => void handle.sizes.push([c, r]),
      ack: async (d: string) => void handle.acks.push(d),
      kill: async () => {
        handle.kills += 1;
      },
    };
    beforeReturn?.(onEvent);
    started.push({ options, emit: onEvent, handle });
    return handle;
  };
  return { spawn, started };
}

const exited = (code: number) => `ended ${code}`;

describe("terminal session", () => {
  it("starts in the working folder at the screen's size and logs the open", async () => {
    const { spawn, started } = fakeSpawn();
    const log = vi.fn(async () => undefined);
    const s = new TerminalSession(new FakeScreen(), { cwd: "/w/root", exited, spawn, log });
    await s.start();
    expect(started[0].options).toEqual({ cwd: "/w/root", cols: 80, rows: 24 });
    expect(s.state).toBe("running");
    expect(log).toHaveBeenCalledWith("terminal.open", { id: "t1", cwd: "root" });

    const home = fakeSpawn();
    await new TerminalSession(new FakeScreen(), { exited, spawn: home.spawn, log }).start();
    expect("cwd" in home.started[0].options).toBe(false);
  });

  it("writes output and acknowledges it once written; sends input and sizes", async () => {
    const { spawn, started } = fakeSpawn();
    const screen = new FakeScreen();
    const s = new TerminalSession(screen, { exited, spawn, log: async () => undefined });
    await s.start();
    const t = started[0];
    t.emit({ kind: "data", data: "$ " });
    expect(screen.text).toBe("$ ");
    expect(t.handle.acks).toEqual(["$ "]);
    s.input("ls\r");
    s.resize(100, 30);
    expect(t.handle.writes).toEqual(["ls\r"]);
    expect(t.handle.sizes).toEqual([[100, 30]]);
  });

  it("acknowledges output that came before the spawn returned", async () => {
    const { spawn, started } = fakeSpawn((emit) => emit({ kind: "data", data: "early" }));
    const screen = new FakeScreen();
    await new TerminalSession(screen, { exited, spawn, log: async () => undefined }).start();
    expect(screen.text).toBe("early");
    expect(started[0].handle.acks).toEqual(["early"]);
  });

  it("after the end shows the line, and the next key starts a new shell (owner's decision)", async () => {
    const { spawn, started } = fakeSpawn();
    const screen = new FakeScreen();
    const log = vi.fn(async () => undefined);
    const s = new TerminalSession(screen, { cwd: "/w", exited, spawn, log });
    await s.start();
    started[0].emit({ kind: "exit", code: 3 });
    expect(s.state).toBe("exited");
    expect(screen.text).toContain("ended 3");
    s.input("x");
    await vi.waitFor(() => expect(s.state).toBe("running"));
    expect(started).toHaveLength(2);
    expect(started[1].options.cwd).toBe("/w");
    expect(started[0].handle.writes).toEqual([]);
    expect(started[1].handle.writes).toEqual([]);
    expect(log).toHaveBeenLastCalledWith("terminal.restart", { id: "t2", cwd: "root" });
  });

  it("kill ends the shell through Rust; dispose kills and writes nothing more", async () => {
    const { spawn, started } = fakeSpawn();
    const screen = new FakeScreen();
    const s = new TerminalSession(screen, { exited, spawn, log: async () => undefined });
    await s.start();
    await s.kill();
    expect(started[0].handle.kills).toBe(1);
    s.dispose();
    expect(started[0].handle.kills).toBe(2);
    started[0].emit({ kind: "data", data: "late" });
    expect(screen.text).toBe("");
    expect(s.state).toBe("disposed");
  });

  it("shows why the shell could not start, and a key tries again", async () => {
    let fail = true;
    const { spawn: ok } = fakeSpawn();
    const spawn: Spawn = async (o, e) => {
      if (fail) throw { code: "pty", message: "no pty" };
      return ok(o, e);
    };
    const screen = new FakeScreen();
    const s = new TerminalSession(screen, { exited, spawn, log: async () => undefined });
    await s.start();
    expect(screen.text).toContain("no pty");
    expect(s.state).toBe("exited");
    fail = false;
    s.input("a");
    await vi.waitFor(() => expect(s.state).toBe("running"));
  });

  it("is ready once per shell, after it runs and has shown output, in either order", async () => {
    const early = fakeSpawn((emit) => emit({ kind: "data", data: "$ " }));
    const ready = vi.fn();
    const log = vi.fn(async () => undefined);
    const a = new TerminalSession(new FakeScreen(), { exited, spawn: early.spawn, log, ready });
    await a.start();
    expect(ready).toHaveBeenCalledTimes(1);
    early.started[0].emit({ kind: "data", data: "more" });
    expect(ready).toHaveBeenCalledTimes(1);

    const late = fakeSpawn();
    const ready2 = vi.fn();
    const b = new TerminalSession(new FakeScreen(), {
      exited,
      spawn: late.spawn,
      log,
      ready: ready2,
    });
    await b.start();
    expect(ready2).not.toHaveBeenCalled();
    late.started[0].emit({ kind: "data", data: "$ " });
    expect(ready2).toHaveBeenCalledTimes(1);
    b.input("echo hi\r");
    expect(late.started[0].handle.writes).toEqual(["echo hi\r"]);
  });
});

/** A spawn that returns only when told, as on a slow computer. */
function slowSpawn() {
  const { spawn: fast, started } = fakeSpawn();
  const calls: { emit: (e: TerminalEvent) => void; finish: () => void; fail: () => void }[] = [];
  const spawn: Spawn = (options, onEvent) =>
    new Promise((resolve, reject) => {
      calls.push({
        emit: onEvent,
        finish: () => void fast(options, onEvent).then(resolve),
        fail: () => reject(new Error("no pty")),
      });
    });
  return { spawn, started, calls };
}

describe("a slow start (CR-003)", () => {
  const log = async () => undefined;

  it("answers the console's question that came before the spawn returned", async () => {
    // The Windows console asks where the cursor is and shows nothing until xterm's answer comes.
    const { spawn, started, calls } = slowSpawn();
    const term = new Terminal({ cols: 80, rows: 24 });
    const order: string[] = [];
    const s = new TerminalSession(term, {
      exited,
      spawn,
      log,
      ready: () => {
        order.push(...started[0].handle.writes);
        s.input("echo hi\r");
      },
    });
    term.onData((data) => s.input(data));
    const start = s.start();
    const shown = new Promise<void>((resolve) => {
      calls[0].emit({ kind: "data", data: "\x1b[6n" });
      term.write("", resolve);
    });
    await shown;
    expect(s.state).toBe("starting");
    calls[0].finish();
    await start;
    expect(started[0].handle.writes).toEqual(["\x1b[1;1R", "echo hi\r"]);
    expect(order).toEqual(["\x1b[1;1R"]);
    term.dispose();
  });

  it("sends what was typed meanwhile, in order and once", async () => {
    const { spawn, started, calls } = slowSpawn();
    const s = new TerminalSession(new FakeScreen(), { exited, spawn, log });
    const start = s.start();
    s.input("l");
    s.input("s\r");
    calls[0].finish();
    await start;
    s.input("x");
    expect(started[0].handle.writes).toEqual(["ls\r", "x"]);
  });

  it("sends the size only when it changed meanwhile", async () => {
    const changed = slowSpawn();
    const screen = new FakeScreen();
    const a = new TerminalSession(screen, { exited, spawn: changed.spawn, log });
    const start = a.start();
    screen.cols = 100;
    screen.rows = 30;
    a.resize(100, 30);
    changed.calls[0].finish();
    await start;
    expect(changed.started[0].handle.sizes).toEqual([[100, 30]]);

    const same = slowSpawn();
    const b = new TerminalSession(new FakeScreen(), { exited, spawn: same.spawn, log });
    const other = b.start();
    same.calls[0].finish();
    await other;
    expect(same.started[0].handle.sizes).toEqual([]);
  });

  it("passes nothing on to the next shell after a failed start", async () => {
    const { spawn, started, calls } = slowSpawn();
    const s = new TerminalSession(new FakeScreen(), { exited, spawn, log });
    const start = s.start();
    s.input("typed for the first");
    calls[0].fail();
    await start;
    expect(s.state).toBe("exited");
    s.input("a");
    calls[1].finish();
    await vi.waitFor(() => expect(s.state).toBe("running"));
    expect(started[0].handle.writes).toEqual([]);
  });

  it("sends nothing when the view is closed meanwhile", async () => {
    const { spawn, started, calls } = slowSpawn();
    const s = new TerminalSession(new FakeScreen(), { exited, spawn, log });
    const start = s.start();
    s.input("ls\r");
    s.dispose();
    calls[0].finish();
    await start;
    expect(started[0].handle.writes).toEqual([]);
    expect(started[0].handle.kills).toBe(1);
  });

  it("keeps the answers to an ended shell from starting the next one or reaching it", async () => {
    const { spawn, started, calls } = slowSpawn();
    const term = new Terminal({ cols: 80, rows: 24 });
    const s = new TerminalSession(term, { exited, spawn, log });
    const answers: string[] = [];
    term.onData((data) => {
      answers.push(data);
      s.input(data);
    });
    const start = s.start();
    calls[0].finish();
    await start;
    // The shell's last output holds two questions; it ends before xterm has read them.
    calls[0].emit({ kind: "data", data: "\x1b[c\x1b[6n" });
    calls[0].emit({ kind: "exit", code: 0 });
    await new Promise<void>((resolve) => term.write("", resolve));
    expect(answers).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(s.state).toBe("exited");

    s.input("x");
    expect(calls).toHaveLength(2);
    calls[1].finish();
    await vi.waitFor(() => expect(s.state).toBe("running"));
    expect(started[1].handle.writes).toEqual([]);
    term.dispose();
  });
});
