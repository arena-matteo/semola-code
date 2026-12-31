// Workbench layout model: pure state and actions, no Svelte or Tauri dependency.
// The store (store.ts) wraps it; components read the store and call its actions.

export type ActivityView = "explorer" | "search" | "outline";
export type PanelTab = "terminal" | "output" | "epoch";

export interface LayoutState {
  sidebarVisible: boolean;
  panelVisible: boolean;
  /** Width of the side bar in CSS pixels. */
  sidebarWidth: number;
  /** Height of the panel in CSS pixels. */
  panelHeight: number;
  activeView: ActivityView;
  activePanelTab: PanelTab;
}

/** Space shared by the resizable regions: width of side bar + editor, height of editor + panel. */
export interface Container {
  width: number;
  height: number;
}

export const LIMITS = {
  sidebarMin: 170,
  sidebarMax: 600,
  /** Width always left to the editor next to the side bar. */
  editorMinWidth: 300,
  panelMin: 100,
  /** Height always left to the editor above the panel. */
  editorMinHeight: 150,
} as const;

export const DEFAULT_LAYOUT: Readonly<LayoutState> = {
  sidebarVisible: true,
  panelVisible: true,
  sidebarWidth: 260,
  panelHeight: 220,
  activeView: "explorer",
  activePanelTab: "terminal",
};

/** A container with no known size: only the absolute limits apply. */
export const UNBOUNDED: Readonly<Container> = { width: Infinity, height: Infinity };

function clamp(value: number, lower: number, upper: number): number {
  return Math.round(Math.min(Math.max(value, lower), Math.max(upper, lower)));
}

/** Side-bar width within its limits, leaving the editor at least `editorMinWidth`. */
export function clampSidebarWidth(width: number, containerWidth: number): number {
  const upper = Math.min(LIMITS.sidebarMax, containerWidth - LIMITS.editorMinWidth);
  return clamp(width, LIMITS.sidebarMin, upper);
}

/** Panel height within its limits, leaving the editor at least `editorMinHeight`. */
export function clampPanelHeight(height: number, containerHeight: number): number {
  return clamp(height, LIMITS.panelMin, containerHeight - LIMITS.editorMinHeight);
}

/** Bounds a splitter can move within, for aria-valuemin / aria-valuemax. */
export function sidebarBounds(containerWidth: number): { min: number; max: number } {
  return {
    min: LIMITS.sidebarMin,
    max: clampSidebarWidth(LIMITS.sidebarMax, containerWidth),
  };
}

export function panelBounds(containerHeight: number): { min: number; max: number } {
  const max = Number.isFinite(containerHeight)
    ? clampPanelHeight(containerHeight, containerHeight)
    : Infinity;
  return { min: LIMITS.panelMin, max };
}

export function toggleSidebar(state: LayoutState): LayoutState {
  return { ...state, sidebarVisible: !state.sidebarVisible };
}

export function togglePanel(state: LayoutState): LayoutState {
  return { ...state, panelVisible: !state.panelVisible };
}

/** Activity-bar click: the active view toggles the side bar; another view shows it (VS Code). */
export function selectView(state: LayoutState, view: ActivityView): LayoutState {
  if (view === state.activeView) return toggleSidebar(state);
  return { ...state, activeView: view, sidebarVisible: true };
}

/** Panel tab click: shows that tab and the panel. */
export function selectPanelTab(state: LayoutState, tab: PanelTab): LayoutState {
  return { ...state, activePanelTab: tab, panelVisible: true };
}

export function resizeSidebar(
  state: LayoutState,
  width: number,
  container: Container,
): LayoutState {
  if (!Number.isFinite(width)) return state;
  return { ...state, sidebarWidth: clampSidebarWidth(width, container.width) };
}

export function resizePanel(state: LayoutState, height: number, container: Container): LayoutState {
  if (!Number.isFinite(height)) return state;
  return { ...state, panelHeight: clampPanelHeight(height, container.height) };
}

export function resetSidebar(state: LayoutState, container: Container): LayoutState {
  return resizeSidebar(state, DEFAULT_LAYOUT.sidebarWidth, container);
}

export function resetPanel(state: LayoutState, container: Container): LayoutState {
  return resizePanel(state, DEFAULT_LAYOUT.panelHeight, container);
}

/** Re-applies the limits after the window (container) changed size. */
export function fitToContainer(state: LayoutState, container: Container): LayoutState {
  return resizePanel(
    resizeSidebar(state, state.sidebarWidth, container),
    state.panelHeight,
    container,
  );
}
