// Remembers the layout of each workspace (m1-layout-persistence, THINK decisions 3 to 8): restored
// when the app starts and when the workspace changes, written a moment after the last change.
import type { WorkspaceKey } from "../../lib/ipc/workspace";
import { readWorkspaceState, writeWorkspaceState } from "../../lib/ipc/workspace";
import { logEvent } from "../../lib/log";
import type { WorkspaceState, WorkspaceStore } from "../../lib/workspace/workspace";
import type { LogFn } from "./actions";
import { DEFAULT_LAYOUT, UNBOUNDED, clampPanelHeight, clampSidebarWidth } from "./model";
import type { ActivityView, LayoutState, PanelTab } from "./model";
import type { LayoutStore } from "./store";

/** A change is written this long after the last one: a drag of a bar is one write. */
export const SAVE_DELAY = 300;

const VIEWS: readonly ActivityView[] = ["explorer", "search", "outline"];
const TABS: readonly PanelTab[] = ["terminal", "output", "epoch"];

/**
 * The layout in the `layout` section of a workspace's state, each value checked alone: a wrong one
 * is the default. Null when there is nothing usable.
 */
export function readLayout(section: unknown): LayoutState | null {
  if (typeof section !== "object" || section === null) return null;
  const from = section as Record<string, unknown>;
  const found: Partial<LayoutState> = {};
  if (typeof from.sidebarVisible === "boolean") found.sidebarVisible = from.sidebarVisible;
  if (typeof from.panelVisible === "boolean") found.panelVisible = from.panelVisible;
  if (Number.isFinite(from.sidebarWidth)) {
    found.sidebarWidth = clampSidebarWidth(from.sidebarWidth as number, UNBOUNDED.width);
  }
  if (Number.isFinite(from.panelHeight)) {
    found.panelHeight = clampPanelHeight(from.panelHeight as number, UNBOUNDED.height);
  }
  const view = VIEWS.find((v) => v === from.activeView);
  if (view) found.activeView = view;
  const tab = TABS.find((v) => v === from.activePanelTab);
  if (tab) found.activePanelTab = tab;
  return Object.keys(found).length > 0 ? { ...DEFAULT_LAYOUT, ...found } : null;
}

function keyOf(state: WorkspaceState): WorkspaceKey {
  return { file: state.file, folders: state.folders.map((folder) => folder.path) };
}

function sameKey(a: WorkspaceKey, b: WorkspaceKey): boolean {
  if (a.file !== null || b.file !== null) return a.file === b.file;
  return a.folders.length === b.folders.length && a.folders.every((f) => b.folders.includes(f));
}

/** The same project under another key: folders added to an untitled one, or saved to a file. */
function continues(before: WorkspaceKey, after: WorkspaceKey): boolean {
  if (before.file !== null || before.folders.length === 0) return false;
  if (!before.folders.every((folder) => after.folders.includes(folder))) return false;
  return after.file === null || after.folders.length === before.folders.length;
}

export interface LayoutKeeper {
  /** Restores the layout of the workspace open now, then follows both; done when it is shown. */
  start(): Promise<void>;
  dispose(): void;
}

export function createLayoutKeeper(options: {
  store: LayoutStore;
  workspace: Pick<WorkspaceStore, "subscribe" | "state">;
  read?: typeof readWorkspaceState;
  write?: typeof writeWorkspaceState;
  log?: LogFn;
}): LayoutKeeper {
  const { store, workspace } = options;
  const read = options.read ?? readWorkspaceState;
  const write = options.write ?? writeWorkspaceState;
  const log = options.log ?? logEvent;

  const chosen = () => JSON.stringify(store.chosen());
  let key = keyOf(workspace.state());
  /** The layout that needs no write: the one read, written, or found on the screen. */
  let settled = chosen();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One at a time, so that a workspace is never read before its last write.
  let queue: Promise<unknown> = Promise.resolve();
  let stops: (() => void)[] = [];

  function save(): void {
    clearTimeout(timer);
    const layout = chosen();
    if (layout === settled) return;
    settled = layout;
    const target = key;
    queue = queue.then(() => write(target, "layout", JSON.parse(layout))).catch(() => undefined);
  }

  function changed(): void {
    clearTimeout(timer);
    if (chosen() !== settled) timer = setTimeout(save, SAVE_DELAY);
  }

  /** Shows the layout of `key`, unless the user moves something before it is read. */
  async function restore(): Promise<void> {
    const target = key;
    const before = settled;
    const reading = queue.then(() => read(target));
    queue = reading.catch(() => undefined);
    const state = await reading.catch(() => ({}) as Record<string, unknown>);
    if (target !== key) return;
    const layout = readLayout(state.layout);
    if (chosen() !== before) {
      void log("layout.restore", { outcome: "late" });
    } else if (layout) {
      store.restore(layout);
      settled = chosen();
      clearTimeout(timer);
      void log("layout.restore", { outcome: "done" });
    } else {
      void log("layout.restore", { outcome: "none" });
    }
  }

  function follow(state: WorkspaceState): void {
    const next = keyOf(state);
    if (sameKey(key, next)) return;
    // The last change belongs to the workspace that was open.
    save();
    const goesOn = continues(key, next);
    key = next;
    if (goesOn) {
      settled = "";
      save();
    } else {
      void restore();
    }
  }

  return {
    async start() {
      key = keyOf(workspace.state());
      const shown = restore();
      stops = [store.subscribe(changed), workspace.subscribe(follow)];
      await shown;
    },
    dispose() {
      save();
      stops.forEach((stop) => stop());
      stops = [];
    },
  };
}
