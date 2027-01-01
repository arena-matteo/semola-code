// Layout store: the single source of truth for the workbench layout (docs/ROADMAP.md
// §State management). Components subscribe to it and call its actions.
import { get, writable, type Readable } from "svelte/store";
import * as model from "./model";
import type { ActivityView, Container, LayoutState, PanelTab } from "./model";

export interface LayoutStore extends Readable<LayoutState> {
  /** Current value without subscribing. */
  current(): LayoutState;
  /**
   * The layout as the user chose it, the one to remember (m1-layout-persistence, THINK decision 6):
   * the sizes of their last gestures, and a side bar closed for Settings or Syntax Colors as open.
   */
  chosen(): LayoutState;
  /** Whether the side bar is closed only to make room for Settings or Syntax Colors. */
  hiddenForTab(): boolean;
  /** Shows a remembered layout, within the limits of the window. */
  restore(layout: LayoutState): void;
  /** Size of the area shared by the resizable regions; re-applies the limits. */
  setContainer(container: Container): void;
  container(): Container;
  /** `byTab`: the workbench does it, for Settings or Syntax Colors; else it is the user's choice. */
  toggleSidebar(byTab?: boolean): void;
  togglePanel(): void;
  selectView(view: ActivityView): void;
  selectPanelTab(tab: PanelTab): void;
  resizeSidebar(width: number): void;
  resizePanel(height: number): void;
  resetSidebar(): void;
  resetPanel(): void;
}

export function createLayoutStore(initial: LayoutState = { ...model.DEFAULT_LAYOUT }): LayoutStore {
  const store = writable<LayoutState>(initial);
  let container: Container = { ...model.UNBOUNDED };
  /** The sizes of the user's last gestures: a small window shows less, and gives them back. */
  let wanted = sizes(initial);
  let forTab = false;
  // Everything is up to date before the subscribers hear of the new state.
  function apply(action: (state: LayoutState) => LayoutState, byTab = false): void {
    const next = action(get(store));
    forTab = !next.sidebarVisible && (forTab || byTab);
    store.set(next);
  }
  function resize(action: (state: LayoutState) => LayoutState, size: keyof typeof wanted): void {
    const before = get(store);
    const next = action(before);
    if (next === before) return;
    wanted = { ...wanted, [size]: next[size] };
    apply(() => next);
  }
  return {
    subscribe: store.subscribe,
    current: () => get(store),
    chosen: () => {
      const state = get(store);
      return { ...state, ...wanted, sidebarVisible: state.sidebarVisible || forTab };
    },
    hiddenForTab: () => forTab,
    restore(layout) {
      wanted = sizes(layout);
      const shown = model.fitToContainer(layout, container);
      const stays = forTab && layout.sidebarVisible;
      forTab = stays;
      apply(() => ({ ...shown, sidebarVisible: layout.sidebarVisible && !stays }));
    },
    setContainer(next) {
      container = { ...next };
      apply((s) => model.fitToContainer({ ...s, ...wanted }, container));
    },
    container: () => ({ ...container }),
    toggleSidebar: (byTab) => apply(model.toggleSidebar, byTab),
    togglePanel: () => apply(model.togglePanel),
    selectView: (view) => apply((s) => model.selectView(s, view)),
    selectPanelTab: (tab) => apply((s) => model.selectPanelTab(s, tab)),
    resizeSidebar: (width) =>
      resize((s) => model.resizeSidebar(s, width, container), "sidebarWidth"),
    resizePanel: (height) => resize((s) => model.resizePanel(s, height, container), "panelHeight"),
    resetSidebar: () => resize((s) => model.resetSidebar(s, container), "sidebarWidth"),
    resetPanel: () => resize((s) => model.resetPanel(s, container), "panelHeight"),
  };
}

function sizes(layout: LayoutState): Pick<LayoutState, "sidebarWidth" | "panelHeight"> {
  return { sidebarWidth: layout.sidebarWidth, panelHeight: layout.panelHeight };
}

/** The app's layout store. */
export const layout = createLayoutStore();
