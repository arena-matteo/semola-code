// Status-bar items (m1-status-bar, THINK decision 1): a small registry, as VS Code's
// createStatusBarItem. A feature registers an item and keeps its handle to update or remove it;
// the status bar lists the items per side, sorted by `order`. An item with a command is a button
// that runs it (source "statusBar"); an item without one is plain text.
import { writable, type Readable } from "svelte/store";

export type StatusBarSide = "left" | "right";

export interface StatusBarItemSpec {
  /** Unique id, e.g. "editor.eol". */
  id: string;
  side: StatusBarSide;
  /** Lower first, from left to right on both sides. */
  order: number;
  text: string;
  /** Tooltip. */
  tooltip?: string;
  /** Accessible name when the text alone is not enough. */
  ariaLabel?: string;
  /** Command run on click. */
  command?: string;
  /** Hidden items keep their place in the registry. Default: visible. */
  visible?: boolean;
}

export type StatusBarItem = Readonly<StatusBarItemSpec>;

export interface StatusBarItemHandle {
  update(change: Partial<Omit<StatusBarItemSpec, "id">>): void;
  dispose(): void;
}

export interface StatusBarState {
  left: StatusBarItem[];
  right: StatusBarItem[];
}

export interface StatusBarItems extends Readable<StatusBarState> {
  /** Adds an item; an id already registered is an error. */
  register(spec: StatusBarItemSpec): StatusBarItemHandle;
  get(id: string): StatusBarItem | undefined;
  /** Runs the item's command through `run`; false when it has none or is hidden. */
  click(id: string, run: (command: string, source: "statusBar") => unknown): boolean;
}

export function createStatusBarItems(): StatusBarItems {
  const items = new Map<string, StatusBarItem>();
  const state = writable<StatusBarState>({ left: [], right: [] });

  function publish() {
    const shown = [...items.values()].filter((item) => item.visible !== false);
    // Stable: equal orders keep the registration order.
    const side = (s: StatusBarSide) =>
      shown.filter((item) => item.side === s).sort((a, b) => a.order - b.order);
    state.set({ left: side("left"), right: side("right") });
  }

  return {
    subscribe: state.subscribe,

    register(spec) {
      if (items.has(spec.id)) throw new Error(`status-bar item ${spec.id} is already registered`);
      items.set(spec.id, { ...spec });
      publish();
      let disposed = false;
      return {
        update(change) {
          if (disposed) return;
          items.set(spec.id, { ...items.get(spec.id)!, ...change, id: spec.id });
          publish();
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          items.delete(spec.id);
          publish();
        },
      };
    },

    get: (id) => items.get(id),

    click(id, run) {
      const item = items.get(id);
      if (!item?.command || item.visible === false) return false;
      void run(item.command, "statusBar");
      return true;
    },
  };
}
