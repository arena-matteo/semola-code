// What the app remembers of its last use, whatever project was open (m1-remember-session, THINK
// decisions 8 to 15): the terminal tabs and the values of the epoch converter. Read once at start,
// written a moment after the last change.
import { readSession, writeSession } from "../lib/ipc/session";
import { localZone, zoneList, type UnitChoice } from "../lib/epoch/epoch";
import { epochState, initialEpochState, type EpochState } from "../lib/epoch/state.svelte";
import { logEvent } from "../lib/log";
import { NAME_LIMIT, type SavedTab, type Terminals } from "../lib/terminal/terminals";
import type { LogFn } from "./layout/actions";

/** A change is written this long after the last one. */
export const SESSION_DELAY = 300;
/** More tabs than these are not brought back. */
export const TAB_LIMIT = 20;
/** A longer text of the converter is not remembered: cut, it would be another value. */
export const TEXT_LIMIT = 200;
/** The start does not wait longer than this for the file. */
export const SESSION_LIMIT = 1000;

const UNITS: readonly UnitChoice[] = ["auto", "s", "ms", "us", "ns"];

export interface SavedTerminals {
  tabs: SavedTab[];
  /** The place in `tabs` of the one that was shown. */
  active: number;
}

type Section = Record<string, unknown>;
const isObject = (value: unknown): value is Section => typeof value === "object" && value !== null;

/** The tabs in the `terminals` section, each checked alone; null when there is none. */
export function readTerminals(section: unknown): SavedTerminals | null {
  if (!isObject(section) || !Array.isArray(section.tabs)) return null;
  const tabs: SavedTab[] = [];
  let active = 0;
  section.tabs.slice(0, TAB_LIMIT).forEach((tab: unknown, index) => {
    if (!isObject(tab)) return;
    const { number, name, folder } = tab;
    if (!Number.isInteger(number) || (number as number) < 1 || (number as number) > 9999) return;
    if (tabs.some((other) => other.number === number)) return;
    if (index === section.active) active = tabs.length;
    const kept = typeof name === "string" ? name.trim().slice(0, NAME_LIMIT).trim() : "";
    tabs.push({
      number: number as number,
      ...(kept ? { name: kept } : {}),
      cwd: typeof folder === "string" && folder ? folder : undefined,
    });
  });
  return tabs.length > 0 ? { tabs, active } : null;
}

function terminalsSection(terminals: Terminals): Section {
  const { list, active } = terminals.state();
  const shown = list.slice(0, TAB_LIMIT);
  return {
    tabs: shown.map(({ number, name, cwd, kept }) => ({
      number,
      name,
      folder: kept ?? cwd ?? null,
    })),
    active: Math.max(
      0,
      shown.findIndex((entry) => entry.key === active),
    ),
  };
}

type EpochValues = Pick<EpochState, "zone" | "epochText" | "unitChoice" | "dateText">;

/** The values in the `epoch` section, each checked alone; what is not there is not in the result. */
export function readEpoch(section: unknown): Partial<EpochValues> {
  if (!isObject(section)) return {};
  const { epoch, unit, date, zone } = section;
  const isText = (value: unknown): value is string =>
    typeof value === "string" && value !== "" && value.length <= TEXT_LIMIT;
  const known = UNITS.find((choice) => choice === unit);
  return {
    ...(isText(epoch) ? { epochText: epoch } : {}),
    ...(isText(date) ? { dateText: date } : {}),
    ...(known ? { unitChoice: known } : {}),
    ...(typeof zone === "string" && zoneList(localZone()).includes(zone) ? { zone } : {}),
  };
}

function epochSection(): Section {
  const text = (value: string) => (value && value.length <= TEXT_LIMIT ? value : undefined);
  return {
    epoch: text(epochState.epochText),
    date: text(epochState.dateText),
    unit: epochState.unitChoice === "auto" ? undefined : epochState.unitChoice,
    // The zone of the system is followed, not kept.
    zone: epochState.zone === localZone() ? undefined : epochState.zone,
  };
}

export interface SessionKeeper {
  /** Reads the file and shows the converter's values, then follows them. */
  start(): Promise<void>;
  /** The terminals of the last time, once; null when there are none. */
  takeTerminals(): SavedTerminals | null;
  /** Writes the terminals as they change; returns how to stop. */
  followTerminals(terminals: Terminals): () => void;
  dispose(): void;
}

export function createSessionKeeper(
  options: { read?: typeof readSession; write?: typeof writeSession; log?: LogFn } = {},
): SessionKeeper {
  const read = options.read ?? readSession;
  const write = options.write ?? writeSession;
  const log = options.log ?? logEvent;
  let saved: SavedTerminals | null = null;
  /** The terminals of the file are known; else nothing is written over them in this run. */
  let known = false;
  let stopEpoch: (() => void) | null = null;
  let disposed = false;
  // One at a time, the last one last.
  let queue: Promise<unknown> = Promise.resolve();

  /** Writes a section a moment after its last change; `settled` is what needs no write. */
  function saver(section: "terminals" | "epoch", settled: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
      changed(json: string): void {
        clearTimeout(timer);
        if (json === settled) return;
        timer = setTimeout(() => {
          settled = json;
          queue = queue.then(() => write(section, JSON.parse(json))).catch(() => undefined);
        }, SESSION_DELAY);
      },
      stop: () => clearTimeout(timer),
    };
  }

  /** Shows what was remembered, except where the user already wrote something. */
  function showEpoch(values: Partial<EpochValues>): void {
    const first = initialEpochState();
    for (const field of Object.keys(values) as (keyof EpochValues)[]) {
      if (epochState[field] === first[field]) Object.assign(epochState, { [field]: values[field] });
    }
  }

  function followEpoch(stored: Partial<EpochValues>): void {
    const values = saver("epoch", Object.keys(stored).length === 0 ? "{}" : "");
    const stop = $effect.root(() => {
      $effect(() => values.changed(JSON.stringify(epochSection())));
    });
    stopEpoch = () => {
      stop();
      values.stop();
    };
  }

  return {
    async start() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let late = false;
      const loaded = read()
        .then((session) => {
          known = !late;
          return session;
        })
        .catch((): Section => ({}))
        .then((session) => {
          clearTimeout(timer);
          if (disposed) return;
          if (known) saved = readTerminals(session.terminals);
          const epoch = readEpoch(session.epoch);
          showEpoch(epoch);
          followEpoch(epoch);
          void log("session.restore", {
            terminals: saved?.tabs.length ?? 0,
            epoch: Object.keys(epoch).length,
          });
        });
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          late = true;
          resolve();
        }, SESSION_LIMIT);
      });
      await Promise.race([loaded, limit]);
    },
    takeTerminals() {
      const taken = saved;
      saved = null;
      return taken;
    },
    followTerminals(terminals) {
      const tabs = saver("terminals", "");
      // Until the first terminal opens, what is remembered stays; from then on, also having none
      // is something to remember.
      let used = false;
      const stop = terminals.subscribe(({ list }) => {
        used ||= list.length > 0;
        if (used && known) tabs.changed(JSON.stringify(terminalsSection(terminals)));
      });
      return () => {
        stop();
        tabs.stop();
      };
    },
    dispose() {
      disposed = true;
      stopEpoch?.();
    },
  };
}
