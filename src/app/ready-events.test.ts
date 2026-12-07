import { afterEach, describe, expect, it } from "vitest";
import type { EventFields } from "../lib/log";
import { afterNextPaint, reportReady, resetReadyEvents } from "./ready-events";

afterEach(() => resetReadyEvents());

function recorder() {
  const events: [string, EventFields][] = [];
  return { events, log: (name: string, fields: EventFields) => void events.push([name, fields]) };
}

describe("ready events", () => {
  it("logs each event once per page load, with the epoch time and the time since navigation", () => {
    const { events, log } = recorder();
    expect(
      reportReady(
        "workbench.ready",
        log,
        () => 1_796_637_850_123,
        () => 412.6,
      ),
    ).toBe(true);
    expect(
      reportReady(
        "workbench.ready",
        log,
        () => 1,
        () => 1,
      ),
    ).toBe(false);
    expect(
      reportReady(
        "editor.ready",
        log,
        () => 1_796_637_851_000,
        () => 900,
      ),
    ).toBe(true);
    expect(reportReady("editor.ready", log)).toBe(false);
    expect(events).toEqual([
      ["workbench.ready", { at: 1_796_637_850_123, sinceNavigation: 413 }],
      ["editor.ready", { at: 1_796_637_851_000, sinceNavigation: 900 }],
    ]);
  });

  it("uses the real clocks by default", () => {
    const { events, log } = recorder();
    const before = Date.now();
    reportReady("workbench.ready", log);
    const at = events[0]?.[1].at as number;
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(events[0]?.[1].sinceNavigation).toBeTypeOf("number");
  });

  it("waits for two animation frames, so the first one has been painted", () => {
    const queue: (() => void)[] = [];
    const calls: string[] = [];
    afterNextPaint(
      () => calls.push("done"),
      (cb) => void queue.push(cb),
    );
    expect(calls).toEqual([]);
    queue.shift()!(); // frame 1: before the first paint
    expect(calls).toEqual([]);
    queue.shift()!(); // frame 2: after it
    expect(calls).toEqual(["done"]);
  });
});
