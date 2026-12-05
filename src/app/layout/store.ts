// Layout store: the single source of truth for the workbench layout (docs/ROADMAP.md
// §State management). Components subscribe to it and call its actions.
import { get, writable, type Readable } from "svelte/store";
import * as model from "./model";
import type { ActivityView, Container, LayoutState, PanelTab } from "./model";

export interface LayoutStore extends Readable<LayoutState> {
  /** Current value without subscribing. */
  current(): LayoutState;
  /** Size of the area shared by the resizable regions; re-applies the limits. */
  setContainer(container: Container): void;
  container(): Container;
  toggleSidebar(): void;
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
  const apply = (action: (state: LayoutState) => LayoutState) => store.update(action);
  return {
    subscribe: store.subscribe,
    current: () => get(store),
    setContainer(next) {
      container = { ...next };
      apply((s) => model.fitToContainer(s, container));
    },
    container: () => ({ ...container }),
    toggleSidebar: () => apply(model.toggleSidebar),
    togglePanel: () => apply(model.togglePanel),
    selectView: (view) => apply((s) => model.selectView(s, view)),
    selectPanelTab: (tab) => apply((s) => model.selectPanelTab(s, tab)),
    resizeSidebar: (width) => apply((s) => model.resizeSidebar(s, width, container)),
    resizePanel: (height) => apply((s) => model.resizePanel(s, height, container)),
    resetSidebar: () => apply((s) => model.resetSidebar(s, container)),
    resetPanel: () => apply((s) => model.resetPanel(s, container)),
  };
}

/** The app's layout store. */
export const layout = createLayoutStore();
