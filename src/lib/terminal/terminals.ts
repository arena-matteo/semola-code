// The open terminals and the active one (m1-terminal-panel CR-001, THINK r3 2-4). No DOM and no
// shell: each terminal's view and session live as long as its entry here.
import { get, writable, type Readable } from "svelte/store";

export interface TerminalEntry {
  /** Unique while the app runs. */
  key: number;
  /** Shown as "Terminal N": the lowest number free when it was opened. */
  number: number;
  /** The user's name for it, while it is open; undefined: "Terminal N" (CR-001, THINK r3 6). */
  name?: string;
  /** The working folder (a workspace folder); undefined: the home folder. */
  cwd: string | undefined;
  /** Its shell has ended; a key starts a new one (owner's decision). */
  ended: boolean;
  /**
   * Brought back at start and not shown yet: its shell starts when it is (m1-remember-session,
   * THINK decision 10).
   */
  waiting?: boolean;
  /** The folder remembered for it, when `cwd` is another because that one is not open now. */
  kept?: string;
}

/** A terminal of the last time the app was used. */
export type SavedTab = Pick<TerminalEntry, "number" | "name" | "cwd">;

export interface TerminalsState {
  /** In the order of the tabs. */
  list: readonly TerminalEntry[];
  /** The key of the active one; null when there is none. */
  active: number | null;
}

export interface Terminals extends Readable<TerminalsState> {
  state(): TerminalsState;
  /** Adds a terminal after the others and makes it active; returns its key. */
  open(cwd: string | undefined): number;
  /**
   * Brings back the tabs of the last time; `active` is a place in the list, null when another
   * one is about to open. Nothing when some are open.
   */
  restore(tabs: readonly SavedTab[], active: number | null): void;
  /** Removes a terminal; its right neighbor, else the left one, becomes active if it was. */
  close(key: number): void;
  activate(key: number): void;
  setEnded(key: number, ended: boolean): void;
  /** Names a terminal (at most NAME_LIMIT characters); an empty name gives back "Terminal N". */
  rename(key: number, name: string): void;
  /** Makes the next (+1) or previous (-1) terminal active, wrapping around. */
  step(delta: 1 | -1): void;
}

/** A terminal's name is cut at this length. */
export const NAME_LIMIT = 40;

/**
 * `folderFor` gives the working folder of a terminal brought back, from the one remembered: asked
 * when its shell starts.
 */
export function createTerminals(
  folderFor: (remembered: string) => string | undefined = (remembered) => remembered,
): Terminals {
  const store = writable<TerminalsState>({ list: [], active: null });
  const state = () => get(store);
  let nextKey = 1;
  function shown(entry: TerminalEntry): TerminalEntry {
    const cwd = entry.cwd === undefined ? undefined : folderFor(entry.cwd);
    const kept = cwd === entry.cwd ? {} : { kept: entry.cwd };
    return { ...entry, ...kept, cwd, waiting: false };
  }
  /** The terminal that becomes active is shown: it waits no longer. */
  const show = (list: readonly TerminalEntry[], active: number | null) =>
    store.set({
      list: list.map((t) => (t.key === active && t.waiting ? shown(t) : t)),
      active,
    });

  return {
    subscribe: store.subscribe,
    state,
    open(cwd) {
      const { list } = state();
      const used = new Set(list.map((t) => t.number));
      let number = 1;
      while (used.has(number)) number++;
      const key = nextKey++;
      store.set({ list: [...list, { key, number, cwd, ended: false }], active: key });
      return key;
    },
    restore(tabs, active) {
      if (state().list.length > 0 || tabs.length === 0) return;
      const list = tabs.map((tab) => ({ ...tab, key: nextKey++, ended: false, waiting: true }));
      show(list, active === null ? null : (list[active] ?? list[0]!).key);
    },
    close(key) {
      const { list, active } = state();
      const index = list.findIndex((t) => t.key === key);
      if (index === -1) return;
      const rest = list.filter((t) => t.key !== key);
      show(rest, active === key ? ((rest[index] ?? rest[index - 1])?.key ?? null) : active);
    },
    activate(key) {
      const { list, active } = state();
      if (key !== active && list.some((t) => t.key === key)) show(list, key);
    },
    setEnded(key, ended) {
      const { list, active } = state();
      if (!list.some((t) => t.key === key && t.ended !== ended)) return;
      store.set({ list: list.map((t) => (t.key === key ? { ...t, ended } : t)), active });
    },
    rename(key, name) {
      const { list, active } = state();
      const wanted = name.trim().slice(0, NAME_LIMIT).trim() || undefined;
      if (!list.some((t) => t.key === key && t.name !== wanted)) return;
      store.set({
        list: list.map((t) => (t.key === key ? { ...t, name: wanted } : t)),
        active,
      });
    },
    step(delta) {
      const { list, active } = state();
      const index = list.findIndex((t) => t.key === active);
      if (index === -1 || list.length < 2) return;
      show(list, list[(index + delta + list.length) % list.length]!.key);
    },
  };
}
