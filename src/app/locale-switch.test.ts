// The status-bar language switch in the mounted status bar, with a fake backend.
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import StatusBar from "../lib/statusbar/StatusBar.svelte";
import { setCurrentLocale } from "../lib/i18n/state.svelte";

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: [string, Record<string, unknown>][];

function render(settings: unknown, failWrite = false) {
  calls = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log") return null;
    calls.push([cmd, args]);
    if (cmd === "read_settings") return settings;
    if (cmd === "write_settings") {
      if (failWrite) throw { code: "PermissionDenied", message: "permission denied" };
      return null;
    }
    throw new Error(`unexpected ${cmd}`);
  });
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
  clearMocks();
  setCurrentLocale("en");
});

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};

describe("status-bar language switch", () => {
  it("shows the current language and switches the UI and settings.json both ways", async () => {
    render({ "ui.colorScheme": "dark" });
    const button = q('[data-item="locale"]')!;
    expect(button.textContent!.trim()).toBe("EN");
    expect(button.getAttribute("aria-label")).toBe("Switch the interface to Italian");
    expect(q("footer")!.getAttribute("aria-label")).toBe("Status bar");

    button.click();
    await settle();
    expect(button.textContent!.trim()).toBe("IT");
    expect(button.getAttribute("aria-label")).toBe("Passa l'interfaccia all'inglese");
    expect(q("footer")!.getAttribute("aria-label")).toBe("Barra di stato");
    expect(calls).toEqual([
      ["read_settings", { file: "settings.json" }],
      [
        "write_settings",
        { file: "settings.json", json: { "ui.colorScheme": "dark", "ui.locale": "it" } },
      ],
    ]);
    expect(q('[data-item="locale-error"]')).toBeNull();

    button.click();
    await settle();
    expect(button.textContent!.trim()).toBe("EN");
    expect(calls.at(-1)![1].json).toEqual({ "ui.colorScheme": "dark", "ui.locale": "en" });
  });

  it("shows the error when saving fails, and still switches", async () => {
    render({}, true);
    q('[data-item="locale"]')!.click();
    await settle();
    expect(q('[data-item="locale"]')!.textContent!.trim()).toBe("IT");
    expect(q('[data-item="locale-error"]')!.textContent).toContain(
      "Impossibile salvare l'impostazione della lingua: PermissionDenied: permission denied",
    );
  });
});
