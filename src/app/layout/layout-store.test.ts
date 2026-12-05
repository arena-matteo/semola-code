import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { DEFAULT_LAYOUT, LIMITS } from "./model";
import { createLayoutStore, layout } from "./store";

describe("layout store", () => {
  it("exposes the default state and notifies subscribers on every action", () => {
    const store = createLayoutStore();
    const seen: boolean[] = [];
    const stop = store.subscribe((s) => seen.push(s.sidebarVisible));
    store.toggleSidebar();
    store.selectView("explorer");
    stop();
    expect(seen).toEqual([true, false, true]);
    expect(store.current()).toEqual(DEFAULT_LAYOUT);
  });

  it("clamps resizes against the container it was given", () => {
    const store = createLayoutStore();
    store.resizeSidebar(2000);
    expect(store.current().sidebarWidth).toBe(LIMITS.sidebarMax);
    store.setContainer({ width: 700, height: 500 });
    expect(store.current().sidebarWidth).toBe(400);
    store.resizePanel(1000);
    expect(store.current().panelHeight).toBe(350);
    store.resetPanel();
    store.resetSidebar();
    expect(get(store)).toMatchObject({ sidebarWidth: 260, panelHeight: 220 });
    expect(store.container()).toEqual({ width: 700, height: 500 });
  });

  it("panel tabs and toggles", () => {
    const store = createLayoutStore();
    store.togglePanel();
    expect(store.current().panelVisible).toBe(false);
    store.selectPanelTab("output");
    expect(store.current()).toMatchObject({ panelVisible: true, activePanelTab: "output" });
  });

  it("the app store starts from the defaults", () => {
    expect(layout.current()).toEqual(DEFAULT_LAYOUT);
  });
});
