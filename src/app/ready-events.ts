// Performance signals (m0-perf-baseline). Each event is logged once per page load, with `at`
// (epoch ms) and `sinceNavigation` (ms since the page started loading):
// - `workbench.ready`: the first frame after the workbench mounted has been painted, so the
//   welcome screen can be used. scripts/perf/measure.py times the cold start to this event.
// - `editor.ready`: the first editor took focus, so the user can type (after a file is opened;
//   it becomes the cold-start signal once an empty buffer opens at startup).
import { logEvent, type EventFields } from "../lib/log";

export type ReadyEvent = "workbench.ready" | "editor.ready";
export type ReadyLog = (name: string, fields: EventFields) => void;
export type FrameFn = (callback: () => void) => void;

const reported = new Set<ReadyEvent>();

/** Logs `name` the first time it is called; later calls do nothing and return false. */
export function reportReady(
  name: ReadyEvent,
  log: ReadyLog = (event, fields) => void logEvent(event, fields),
  now: () => number = () => Date.now(),
  sinceNavigation: () => number = () => performance.now(),
): boolean {
  if (reported.has(name)) return false;
  reported.add(name);
  log(name, { at: now(), sinceNavigation: Math.round(sinceNavigation()) });
  return true;
}

/**
 * Runs `callback` after the next frame has been painted: the first animation frame comes
 * before the paint, the second one after it.
 */
export function afterNextPaint(
  callback: () => void,
  frame: FrameFn = (cb) => void requestAnimationFrame(() => cb()),
): void {
  frame(() => frame(callback));
}

/** Test helper: forget which events were sent. */
export function resetReadyEvents(): void {
  reported.clear();
}
