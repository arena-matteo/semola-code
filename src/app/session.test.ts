// What the app remembers of its last use (m1-remember-session, AC2): the rules on the values, and
// when they are read and written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import {
  createSessionKeeper,
  readEpoch,
  readTerminals,
  SESSION_DELAY,
  SESSION_LIMIT,
  TAB_LIMIT,
  TEXT_LIMIT,
  type SessionKeeper,
} from "./session.svelte";
import { epochState, resetEpochState } from "../lib/epoch/state.svelte";
import { localZone } from "../lib/epoch/epoch";
import { createTerminals } from "../lib/terminal/terminals";

const OTHER_ZONE = localZone() === "Asia/Tokyo" ? "Europe/Rome" : "Asia/Tokyo";

describe("the values read", () => {
  it("takes each terminal alone, with its name and folder", () => {
    const tabs = [
      { number: 2, name: "  server ", folder: "/w/app" },
      { number: 2, name: "same number", folder: null },
      { number: 0 },
      { number: 1.5 },
      { number: "3" },
      null,
      { number: 3, name: 7, folder: 7 },
      { number: 1, name: "x".repeat(60), folder: "" },
    ];
    expect(readTerminals({ tabs, active: 6 })).toEqual({
      tabs: [
        { number: 2, name: "server", cwd: "/w/app" },
        { number: 3, cwd: undefined },
        { number: 1, name: "x".repeat(40), cwd: undefined },
      ],
      active: 1,
    });
    // The one shown was dropped, or is not said: the first.
    expect(readTerminals({ tabs, active: 2 })!.active).toBe(0);
    expect(readTerminals({ tabs })!.active).toBe(0);
  });

  it("no terminals in a damaged or empty section, and never too many", () => {
    for (const section of [undefined, null, 1, [], {}, { tabs: {} }, { tabs: [] }, { tabs: [1] }]) {
      expect(readTerminals(section)).toBeNull();
    }
    const tabs = Array.from({ length: 50 }, (_, i) => ({ number: i + 1 }));
    expect(readTerminals({ tabs, active: 49 })).toMatchObject({ active: 0 });
    expect(readTerminals({ tabs })!.tabs).toHaveLength(TAB_LIMIT);
  });

  it("takes each value of the converter alone", () => {
    expect(readEpoch({ epoch: "17", unit: "ms", date: "2026-01-01", zone: OTHER_ZONE })).toEqual({
      epochText: "17",
      unitChoice: "ms",
      dateText: "2026-01-01",
      zone: OTHER_ZONE,
    });
    expect(readEpoch({ epoch: 17, unit: "years", date: "", zone: "Mars/Base" })).toEqual({});
    expect(readEpoch({ epoch: "1".repeat(TEXT_LIMIT + 1), date: "2026" })).toEqual({
      dateText: "2026",
    });
    for (const section of [undefined, null, "x", []]) expect(readEpoch(section)).toEqual({});
  });
});

describe("the session", () => {
  let disk: Record<string, unknown>;
  let writes: [string, unknown][];
  let logged: unknown[];
  const keepers: SessionKeeper[] = [];

  function keeper(read: () => Promise<Record<string, unknown>> = () => Promise.resolve(disk)) {
    const made = createSessionKeeper({
      read,
      write: (section, json) => {
        writes.push([section, json]);
        disk = { ...disk, [section]: json };
        return Promise.resolve();
      },
      log: (name, fields) => void logged.push([name, fields]),
    });
    keepers.push(made);
    return made;
  }
  const pass = async (ms = SESSION_DELAY + 10) => {
    flushSync();
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    disk = {};
    writes = [];
    logged = [];
  });
  afterEach(() => {
    keepers.splice(0).forEach((made) => made.dispose());
    resetEpochState();
    vi.useRealTimers();
  });

  it("brings the converter back, without the pause", async () => {
    await keeper().start();
    await pass();
    expect(writes).toEqual([]);
    Object.assign(epochState, { epochText: "17", unitChoice: "ms", zone: OTHER_ZONE });
    epochState.paused = true;
    await pass();
    expect(disk.epoch).toEqual({ epoch: "17", unit: "ms", zone: OTHER_ZONE });

    keepers.splice(0).forEach((made) => made.dispose());
    resetEpochState();
    await keeper().start();
    expect(epochState).toMatchObject({
      epochText: "17",
      unitChoice: "ms",
      dateText: "",
      zone: OTHER_ZONE,
      paused: false,
    });
    expect(logged.at(-1)).toEqual(["session.restore", { terminals: 0, epoch: 3 }]);
  });

  it("forgets what is cleared, the system's zone and a text that is too long", async () => {
    disk = { epoch: { epoch: "17", date: "2026", zone: OTHER_ZONE } };
    await keeper().start();
    Object.assign(epochState, {
      epochText: "",
      dateText: "9".repeat(TEXT_LIMIT + 1),
      zone: localZone(),
    });
    await pass();
    expect(disk.epoch).toEqual({});
  });

  it("writes once for many changes, and nothing for none", async () => {
    await keeper().start();
    for (const text of ["1", "17", "170"]) {
      epochState.epochText = text;
      await pass(50);
    }
    await pass();
    expect(writes).toEqual([["epoch", { epoch: "170" }]]);
    epochState.paused = true;
    await pass();
    expect(writes).toHaveLength(1);
  });

  it("what the user writes while the file is read wins", async () => {
    let answer: (value: Record<string, unknown>) => void = () => undefined;
    const started = keeper(() => new Promise((resolve) => (answer = resolve))).start();
    epochState.epochText = "42";
    answer({ epoch: { epoch: "17", date: "2026-01-01" } });
    await started;
    expect(epochState).toMatchObject({ epochText: "42", dateText: "2026-01-01" });
    await pass();
    expect(disk.epoch).toEqual({ epoch: "42", date: "2026-01-01" });
  });

  it("a file that does not answer or cannot be read does not stop the start", async () => {
    let done = false;
    const slow = keeper(() => new Promise(() => undefined));
    void slow.start().then(() => (done = true));
    await pass(SESSION_LIMIT - 10);
    expect(done).toBe(false);
    await pass(20);
    expect(done).toBe(true);
  });

  it("writes nothing over terminals it could not read, or read too late", async () => {
    const stored = { terminals: { tabs: [{ number: 1, name: "server" }], active: 0 } };
    let answer: (value: Record<string, unknown>) => void = () => undefined;
    const broken = keeper(() => Promise.reject(new Error("io")));
    const slow = keeper(() => new Promise((resolve) => (answer = resolve)));
    const starts = [broken.start(), slow.start()];
    await pass(SESSION_LIMIT + 10);
    await Promise.all(starts);
    for (const session of [broken, slow]) {
      const terminals = createTerminals();
      session.followTerminals(terminals);
      terminals.open(undefined);
      answer({ ...stored, epoch: { epoch: "17" } });
      await pass();
      expect(session.takeTerminals()).toBeNull();
      terminals.rename(terminals.state().active!, "mine");
      await pass();
    }
    expect(writes.filter(([section]) => section === "terminals")).toEqual([]);
    // The converter still gets its value.
    expect(epochState.epochText).toBe("17");
  });

  it("hands the terminals over once, and keeps them until one is open", async () => {
    disk = { terminals: { tabs: [{ number: 1, name: "server", folder: "/a" }], active: 0 } };
    const session = keeper();
    await session.start();
    const terminals = createTerminals();
    const stop = session.followTerminals(terminals);
    await pass();
    expect(writes).toEqual([]);
    const saved = session.takeTerminals()!;
    expect(session.takeTerminals()).toBeNull();
    terminals.restore(saved.tabs, saved.active);
    const second = terminals.open(undefined);
    terminals.rename(second, "home");
    await pass();
    expect(disk.terminals).toEqual({
      tabs: [
        { number: 1, name: "server", folder: "/a" },
        { number: 2, name: "home", folder: null },
      ],
      active: 1,
    });
    // An ended shell changes nothing; no terminals is something to remember.
    const before = writes.length;
    terminals.setEnded(second, true);
    await pass();
    expect(writes).toHaveLength(before);
    terminals.state().list.forEach((entry) => terminals.close(entry.key));
    await pass();
    expect(disk.terminals).toEqual({ tabs: [], active: 0 });
    stop();
    terminals.open(undefined);
    await pass();
    expect(disk.terminals).toEqual({ tabs: [], active: 0 });
  });
});
