// The open terminals and the active one (m1-terminal-panel CR-001, THINK r3 2-4). No DOM and no
// shell: each terminal's view and session live as long as its entry here.
import { get, writable, type Readable } from "svelte/store";

export interface TerminalEntry {
  /** Unique while the app runs. */
  key: number;
  /** Shown as "Terminal N": the lowest number free when it was opened. */
  number: number;
  /** The working folder (a workspace folder); undefined: the home folder. */
  cwd: string | undefined;
  /** Its shell has ended; a key starts a new one (owner's decision). */
  ended: boolean;
}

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
  /** Removes a terminal; its right neighbor, else the left one, becomes active if it was. */
  close(key: number): void;
  activate(key: number): void;
  setEnded(key: number, ended: boolean): void;
}

export function createTerminals(): Terminals {
  const store = writable<TerminalsState>({ list: [], active: null });
  const state = () => get(store);
  let nextKey = 1;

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
    close(key) {
      const { list, active } = state();
      const index = list.findIndex((t) => t.key === key);
      if (index === -1) return;
      const rest = list.filter((t) => t.key !== key);
      store.set({
        list: rest,
        active: active === key ? ((rest[index] ?? rest[index - 1])?.key ?? null) : active,
      });
    },
    activate(key) {
      const { list, active } = state();
      if (key !== active && list.some((t) => t.key === key)) store.set({ list, active: key });
    },
    setEnded(key, ended) {
      const { list, active } = state();
      if (!list.some((t) => t.key === key && t.ended !== ended)) return;
      store.set({ list: list.map((t) => (t.key === key ? { ...t, ended } : t)), active });
    },
  };
}
