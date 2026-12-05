import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createLayoutActions } from "./actions";
import { createLayoutStore } from "./store";

function setup() {
  const store = createLayoutStore();
  const events: [string, unknown][] = [];
  const actions = createLayoutActions(store, (name, fields) => events.push([name, fields]));
  return { store, events, actions };
}

afterEach(() => clearMocks());

describe("layout actions and their log events", () => {
  it("toggles log the region, the new visibility and the source", () => {
    const { store, events, actions } = setup();
    actions.toggle("sidebar", "keyboard");
    actions.toggle("panel", "button");
    actions.toggle("panel", "keyboard");
    expect(store.current()).toMatchObject({ sidebarVisible: false, panelVisible: true });
    expect(events).toEqual([
      ["layout.toggle", { region: "sidebar", visible: false, via: "keyboard" }],
      ["layout.toggle", { region: "panel", visible: false, via: "button" }],
      ["layout.toggle", { region: "panel", visible: true, via: "keyboard" }],
    ]);
  });

  it("activity-bar clicks log a view change and/or a side-bar toggle", () => {
    const { events, actions } = setup();
    actions.selectView("explorer"); // active view: hides the side bar
    actions.selectView("search"); // other view: shows it and switches
    actions.selectView("search"); // active again: hides
    expect(events).toEqual([
      ["layout.toggle", { region: "sidebar", visible: false, via: "activityBar" }],
      ["layout.view", { view: "search" }],
      ["layout.toggle", { region: "sidebar", visible: true, via: "activityBar" }],
      ["layout.toggle", { region: "sidebar", visible: false, via: "activityBar" }],
    ]);
  });

  it("panel tabs log only real changes; resizes log the final size", () => {
    const { store, events, actions } = setup();
    actions.selectPanelTab("terminal");
    actions.selectPanelTab("output");
    store.resizeSidebar(333);
    store.resizeSidebar(345);
    actions.commitResize("sidebar");
    store.resizePanel(10);
    actions.commitResize("panel");
    expect(events).toEqual([
      ["layout.panelTab", { tab: "output" }],
      ["layout.resize", { region: "sidebar", size: 345 }],
      ["layout.resize", { region: "panel", size: 100 }],
    ]);
  });

  it("by default the events reach the log plugin", async () => {
    const calls: unknown[] = [];
    mockIPC((cmd, payload) => {
      calls.push([cmd, (payload as { message?: string }).message]);
      return null;
    });
    createLayoutActions(createLayoutStore()).toggle("panel", "keyboard");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([
      ["plugin:log|log", 'layout.toggle {"region":"panel","visible":false,"via":"keyboard"}'],
    ]);
  });
});
