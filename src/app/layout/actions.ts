// Layout actions as the UI triggers them: each updates the store and writes its activity-log
// event (docs/ROADMAP.md §Logging): layout.toggle, layout.resize, layout.view, layout.panelTab.
import { logEvent, type EventFields } from "../../lib/log";
import type { ActivityView, PanelTab } from "./model";
import type { LayoutStore } from "./store";

export type Region = "sidebar" | "panel";
/** `tab`: the workbench itself, when Settings or Syntax Colors opens and closes (m1-syntax-palettes CR-002). */
export type ToggleSource = "keyboard" | "activityBar" | "button" | "palette" | "tab";
export type LogFn = (name: string, fields?: EventFields) => unknown;

export interface LayoutActions {
  toggle(region: Region, via: ToggleSource): void;
  selectView(view: ActivityView): void;
  /** Shows `view` in the side bar (never hides it), as the Show Explorer / Show Search commands. */
  showView(view: ActivityView, via: ToggleSource): void;
  selectPanelTab(tab: PanelTab): void;
  /** End of a splitter gesture: logs the final size once. */
  commitResize(region: Region): void;
}

export function createLayoutActions(store: LayoutStore, log: LogFn = logEvent): LayoutActions {
  const visible = (region: Region) =>
    region === "sidebar" ? store.current().sidebarVisible : store.current().panelVisible;
  const logToggle = (region: Region, via: ToggleSource) =>
    log("layout.toggle", { region, visible: visible(region), via });

  return {
    toggle(region, via) {
      if (region === "sidebar") store.toggleSidebar(via === "tab");
      else store.togglePanel();
      logToggle(region, via);
    },
    selectView(view) {
      const before = store.current();
      store.selectView(view);
      const after = store.current();
      if (after.activeView !== before.activeView) log("layout.view", { view });
      if (after.sidebarVisible !== before.sidebarVisible) logToggle("sidebar", "activityBar");
    },
    showView(view, via) {
      const before = store.current();
      if (before.activeView === view && before.sidebarVisible) return;
      store.selectView(view);
      const after = store.current();
      if (after.activeView !== before.activeView) log("layout.view", { view });
      if (after.sidebarVisible !== before.sidebarVisible) logToggle("sidebar", via);
    },
    selectPanelTab(tab) {
      const before = store.current().activePanelTab;
      store.selectPanelTab(tab);
      if (tab !== before) log("layout.panelTab", { tab });
    },
    commitResize(region) {
      const s = store.current();
      log("layout.resize", { region, size: region === "sidebar" ? s.sidebarWidth : s.panelHeight });
    },
  };
}
