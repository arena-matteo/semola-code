// The status-bar warning for invalid settings (m1-settings-layering, owner decision).
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import StatusBar from "../lib/statusbar/StatusBar.svelte";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { setCurrentIssues } from "../lib/settings/issues.svelte";

let app: Record<string, unknown> | null = null;
let target: HTMLElement;

function render() {
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(StatusBar, {
    target,
    props: {
      info: null,
      sidebarVisible: true,
      panelVisible: true,
      sidebarTitle: "s",
      panelTitle: "p",
      ontogglesidebar: () => undefined,
      ontogglepanel: () => undefined,
    },
  });
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  setCurrentIssues([]);
  setCurrentLocale("en");
});

const item = () => target.querySelector<HTMLElement>('[data-item="settings-warning"]');

describe("invalid-settings warning", () => {
  it("is absent while every setting is valid", () => {
    render();
    expect(item()).toBeNull();
  });

  it("shows the count, an accessible label and one tooltip line per issue, live", () => {
    render();
    setCurrentIssues([
      { layer: "user", key: "ui.locale", value: "fr", reason: "enum", used: "system" },
      { layer: "user", key: "log.level", value: 3, reason: "type", used: "info" },
    ]);
    flushSync();
    const el = item()!;
    const details =
      'ui.locale = "fr" (user): not an allowed value; using "system"\nlog.level = 3 (user): wrong type; using "info"';
    expect(el.getAttribute("role")).toBe("status");
    expect(el.getAttribute("tabindex")).toBe("0");
    expect(el.getAttribute("aria-label")).toBe("2 invalid settings");
    expect(el.title).toBe(details);
    const describedBy = document.getElementById(el.getAttribute("aria-describedby")!)!;
    expect(describedBy.textContent).toBe(details);
    expect(el.textContent).toContain("2 invalid settings");

    setCurrentLocale("it");
    flushSync();
    expect(el.getAttribute("aria-label")).toBe("2 impostazioni non valide");
    expect(el.title).toContain("valore non ammesso");

    setCurrentIssues([]);
    flushSync();
    expect(item()).toBeNull();
  });
});
