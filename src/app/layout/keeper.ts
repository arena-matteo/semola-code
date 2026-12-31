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

const different = (a: LayoutState, b: LayoutState) => JSON.stringify(a) !== JSON.stringify(b);

/**
 * The stored layout with what the user changed (`mine`, from `before`) while it was read. A region
 * is one thing: who picks its tab or its size wants to see it.
 */
export function mergeLayout(
  stored: LayoutState,
  before: LayoutState,
  mine: LayoutState,
): LayoutState {
  const own = (field: keyof LayoutState) => mine[field] !== before[field];
  const from = (field: keyof LayoutState) => (own(field) ? mine : stored);
  const side = own("sidebarVisible") || own("sidebarWidth") || own("activeView");
  const panel = own("panelVisible") || own("panelHeight") || own("activePanelTab");
  return {
    sidebarVisible: (side ? mine : stored).sidebarVisible,
    panelVisible: (panel ? mine : stored).panelVisible,
    sidebarWidth: from("sidebarWidth").sidebarWidth,
    panelHeight: from("panelHeight").panelHeight,
    activeView: from("activeView").activeView,
    activePanelTab: from("activePanelTab").activePanelTab,
  };
}

/** A layout being read. */
interface Reading {
  /** The screen when the reading began. */
  before: LayoutState;
  /** The project got another key meanwhile: its layout goes on under that one. */
  moved: boolean;
  /** Another project was opened meanwhile: the screen then, and the last key of this one. */
  left: { layout: LayoutState; key: WorkspaceKey } | null;
}

export interface LayoutKeeper {
  /** Restores the layout of the workspace open now, then follows both; done when it is shown. */
  start(): Promise<void>;
  /** Done when the layout of the workspace open now is shown, at once when it is already. */
  shown(): Promise<void>;
  dispose(): void;
}

export function createLayoutKeeper(options: {
  store: LayoutStore;
  workspace: Pick<WorkspaceStore, "subscribe" | "state" | "project">;
  read?: typeof readWorkspaceState;
  write?: typeof writeWorkspaceState;
  log?: LogFn;
}): LayoutKeeper {
  const { store, workspace } = options;
  const read = options.read ?? readWorkspaceState;
  const write = options.write ?? writeWorkspaceState;
  const log = options.log ?? logEvent;

  const chosen = () => JSON.stringify(store.chosen());
  const first = store.chosen();
  let key = keyOf(workspace.state());
  let project = workspace.project();
  /** The layout that needs no write: the one read or written. */
  let settled = chosen();
  /** Nothing is written meanwhile: what is stored is not known yet. */
  let reading: Reading | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One at a time, so that a workspace is never read before its last write.
  let queue: Promise<unknown> = Promise.resolve();
  let stops: (() => void)[] = [];
  let showing: Promise<void> = Promise.resolve();

  function save(): void {
    clearTimeout(timer);
    const layout = chosen();
    if (reading || layout === settled) return;
    settled = layout;
    const target = key;
    queue = queue.then(() => write(target, "layout", JSON.parse(layout))).catch(() => undefined);
  }

  function changed(): void {
    clearTimeout(timer);
    if (!reading && chosen() !== settled) timer = setTimeout(save, SAVE_DELAY);
  }

  /**
   * Shows the layout of `key`; what the user moves while it is read stays as they put it. A project
   * just opened that has none takes the one on the screen (`opened`).
   */
  async function restore(before: LayoutState, opened: boolean): Promise<void> {
    const target = key;
    const mine: Reading = { before, moved: false, left: null };
    reading = mine;
    const work = queue.then(async () => {
      // Not readable now: nothing is written over it, until the user moves something.
      const state = await read(target).catch(() => null);
      if (!state) return { stored: null, failed: true };
      const stored = readLayout(state.layout);
      // Left in the meantime: only what the user moved there is added to it.
      const { left } = mine;
      if (left && (mine.moved || different(left.layout, before))) {
        const layout = mergeLayout(stored ?? before, before, left.layout);
        await write(left.key, "layout", { ...layout });
      }
      return { stored, failed: false };
    });
    queue = work.catch(() => undefined);
    const { stored, failed } = await work.catch(() => ({ stored: null, failed: true }));
    if (reading !== mine) return;
    reading = null;
    const now = store.chosen();
    const moved = different(now, before);
    if (stored) {
      store.restore(moved ? mergeLayout(stored, before, now) : stored);
      settled = moved ? JSON.stringify(stored) : chosen();
    } else {
      settled = opened && !failed ? "" : JSON.stringify(before);
    }
    if (mine.moved) settled = "";
    void log("layout.restore", {
      outcome: stored ? (moved ? "merged" : "done") : failed ? "failed" : "none",
    });
    changed();
  }

  function follow(state: WorkspaceState): void {
    const next = keyOf(state);
    // Folders added or removed and Save As go on with the same project, under another key.
    const goesOn = workspace.project() === project;
    project = workspace.project();
    if (sameKey(key, next)) return;
    // The last change belongs to the workspace that was open.
    if (!reading) save();
    else if (goesOn) reading.moved = true;
    else reading.left = { layout: store.chosen(), key };
    key = next;
    if (!goesOn) {
      showing = restore(store.chosen(), true);
    } else if (!reading) {
      settled = "";
      save();
    }
  }

  return {
    async start() {
      key = keyOf(workspace.state());
      project = workspace.project();
      showing = restore(first, false);
      stops = [store.subscribe(changed), workspace.subscribe(follow)];
      await showing;
    },
    shown: () => showing,
    dispose() {
      save();
      stops.forEach((stop) => stop());
      stops = [];
    },
  };
}
