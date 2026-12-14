import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  LIMITS,
  UNBOUNDED,
  clampPanelHeight,
  clampSidebarWidth,
  fitToContainer,
  panelBounds,
  resetPanel,
  resetSidebar,
  resizePanel,
  resizeSidebar,
  selectPanelTab,
  selectView,
  sidebarBounds,
  togglePanel,
  toggleSidebar,
  type LayoutState,
} from "./model";

const big = { width: 1600, height: 1000 };
const state = (patch: Partial<LayoutState> = {}): LayoutState => ({ ...DEFAULT_LAYOUT, ...patch });

describe("layout model: defaults and toggles", () => {
  it("starts with every region visible at the default sizes", () => {
    expect(DEFAULT_LAYOUT).toEqual({
      sidebarVisible: true,
      panelVisible: true,
      sidebarWidth: 260,
      panelHeight: 220,
      activeView: "explorer",
      activePanelTab: "terminal",
    });
  });

  it("toggles side bar and panel without touching anything else", () => {
    const s = state();
    expect(toggleSidebar(s)).toEqual({ ...s, sidebarVisible: false });
    expect(toggleSidebar(toggleSidebar(s))).toEqual(s);
    expect(togglePanel(s)).toEqual({ ...s, panelVisible: false });
    expect(s).toEqual(DEFAULT_LAYOUT); // actions do not mutate
  });

  it("activity bar: the active view toggles the side bar, another view shows it", () => {
    const s = state();
    expect(selectView(s, "explorer").sidebarVisible).toBe(false);
    expect(selectView(selectView(s, "explorer"), "explorer").sidebarVisible).toBe(true);
    const hidden = state({ sidebarVisible: false });
    expect(selectView(hidden, "search")).toEqual({
      ...hidden,
      activeView: "search",
      sidebarVisible: true,
    });
    expect(selectView(s, "search")).toEqual({ ...s, activeView: "search" });
    expect(selectView(s, "outline")).toEqual({ ...s, activeView: "outline" });
  });

  it("a panel tab click shows the panel on that tab", () => {
    expect(selectPanelTab(state({ panelVisible: false }), "output")).toEqual(
      state({ activePanelTab: "output" }),
    );
  });
});

describe("layout model: resize clamps", () => {
  it("keeps the side bar between its limits and leaves room for the editor", () => {
    expect(clampSidebarWidth(50, big.width)).toBe(LIMITS.sidebarMin);
    expect(clampSidebarWidth(5000, big.width)).toBe(LIMITS.sidebarMax);
    expect(clampSidebarWidth(321.6, big.width)).toBe(322);
    expect(clampSidebarWidth(550, 800)).toBe(800 - LIMITS.editorMinWidth);
    // A container too small for both: the side bar keeps its minimum.
    expect(clampSidebarWidth(400, 300)).toBe(LIMITS.sidebarMin);
    expect(clampSidebarWidth(5000, Infinity)).toBe(LIMITS.sidebarMax);
  });

  it("keeps the panel above its minimum and leaves room for the editor", () => {
    expect(clampPanelHeight(10, big.height)).toBe(LIMITS.panelMin);
    expect(clampPanelHeight(900, big.height)).toBe(big.height - LIMITS.editorMinHeight);
    expect(clampPanelHeight(300, 200)).toBe(LIMITS.panelMin);
    expect(clampPanelHeight(5000, Infinity)).toBe(5000);
  });

  it("resize actions clamp and ignore non-finite sizes", () => {
    const s = state();
    expect(resizeSidebar(s, 1000, big).sidebarWidth).toBe(LIMITS.sidebarMax);
    expect(resizeSidebar(s, Number.NaN, big)).toBe(s);
    expect(resizePanel(s, 40, big).panelHeight).toBe(LIMITS.panelMin);
    expect(resizePanel(s, Infinity, big)).toBe(s);
  });

  it("reset restores the default sizes within the current limits", () => {
    const s = state({ sidebarWidth: 500, panelHeight: 600 });
    expect(resetSidebar(s, big).sidebarWidth).toBe(260);
    expect(resetPanel(s, big).panelHeight).toBe(220);
    expect(resetPanel(s, { width: 1000, height: 300 }).panelHeight).toBe(150);
  });

  it("fitting to a smaller window re-applies both limits", () => {
    const s = state({ sidebarWidth: 600, panelHeight: 700 });
    expect(fitToContainer(s, { width: 700, height: 500 })).toEqual({
      ...s,
      sidebarWidth: 400,
      panelHeight: 350,
    });
    expect(fitToContainer(s, UNBOUNDED)).toEqual(s);
  });

  it("bounds for the splitters' aria values", () => {
    expect(sidebarBounds(big.width)).toEqual({ min: 170, max: 600 });
    expect(sidebarBounds(800)).toEqual({ min: 170, max: 500 });
    expect(panelBounds(big.height)).toEqual({ min: 100, max: 850 });
    expect(panelBounds(Infinity)).toEqual({ min: 100, max: Infinity });
  });
});
