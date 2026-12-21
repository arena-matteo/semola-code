// The Epoch tab in the workbench (m1-epoch-converter, THINK 6-8 and 11): the command opens the
// panel on the third tab, a value is converted, a click copies it and the status bar says so,
// and what was typed survives switching tabs and closing the panel. Values are never logged.
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import type { AppInfo } from "../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createDocumentsStore } from "../lib/editor/documents";
import { resetEpochState } from "../lib/epoch/state.svelte";

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let logged: [string, unknown][] = [];
let clipboard: string[] = [];

function render(): { store: LayoutStore; commands: CommandRegistry } {
  mockIPC((cmd) => {
    switch (cmd) {
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        throw { code: "Internal", message: "no log" };
      default:
        return null;
    }
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void clipboard.push(text) },
  });
  const store = createLayoutStore();
  const commands = createCommandRegistry(() => {});
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store,
      commands,
      documents: createDocumentsStore(),
      log: async (name: string, fields: unknown) => void logged.push([name, fields]),
      mac: false,
    },
  });
  flushSync();
  return { store, commands };
}

const q = <T extends HTMLElement = HTMLElement>(s: string) => target.querySelector<T>(s);
const panel = () => q('section[aria-label="Panel"]');
const epochView = () => q('[role="region"][aria-label="Epoch converter"]');
const tab = (name: string) => q<HTMLButtonElement>(`[role="tab"][aria-label="${name}"]`)!;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

function type(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
  clearMocks();
  logged = [];
  clipboard = [];
  resetEpochState();
});

describe("Epoch in the workbench", () => {
  it("opens with the command on the third tab of the panel", async () => {
    const { store, commands } = render();
    store.togglePanel();
    flushSync();
    expect(panel()).toBeNull();
    expect(await commands.run("epoch.open", "palette")).toBe(true);
    await settle();
    expect(store.current().panelVisible).toBe(true);
    expect(store.current().activePanelTab).toBe("epoch");
    expect(tab("Epoch").getAttribute("aria-selected")).toBe("true");
    expect(epochView()).not.toBeNull();
    expect(logged).toContainEqual(["epoch.open", {}]);
  });

  it("converts, copies and says so in the status bar, never logging the value", async () => {
    const { commands } = render();
    commands.run("epoch.open", "palette");
    await settle();
    type(q<HTMLInputElement>('input[aria-label="Epoch value"]')!, "1700000000123456789");
    expect(q('[data-row="isoUtc"] output')!.textContent).toBe("2023-11-14T22:13:20.123456789Z");
    expect(q('[data-row="to-ms"] output')!.textContent).toBe("1700000000123");
    q<HTMLButtonElement>('[data-row="to-ms"] button.copy')!.click();
    await settle();
    expect(clipboard).toEqual(["1700000000123"]);
    expect(q('footer[aria-label="Status bar"]')!.textContent).toContain("Copied: Milliseconds");
    expect(JSON.stringify(logged)).not.toContain("1700000000");
  });

  it("keeps what was typed across tabs and when the panel closes", async () => {
    const { store, commands } = render();
    commands.run("epoch.open", "palette");
    await settle();
    type(q<HTMLInputElement>('input[aria-label="Date and time"]')!, "2026-07-04 12:00");
    tab("Output").click();
    await settle();
    expect(epochView()).toBeNull();
    tab("Epoch").click();
    await settle();
    expect(q<HTMLInputElement>('input[aria-label="Date and time"]')!.value).toBe(
      "2026-07-04 12:00",
    );
    store.togglePanel();
    flushSync();
    commands.run("epoch.open", "palette");
    await settle();
    expect(q<HTMLInputElement>('input[aria-label="Date and time"]')!.value).toBe(
      "2026-07-04 12:00",
    );
  });

  it("picks the zone in the quick pick, searching it by name", async () => {
    const { commands } = render();
    await commands.run("epoch.open", "palette");
    await settle();
    q<HTMLButtonElement>("#epoch-zone")!.click();
    await settle();
    const box = q<HTMLInputElement>('[role="dialog"][aria-label="Time zone"] input')!;
    expect(box).not.toBeNull();
    box.value = "rome";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect(q('[role="dialog"][aria-label="Time zone"]')).toBeNull();
    expect(q("#epoch-zone")!.dataset.value).toBe("Europe/Rome");
    type(q<HTMLInputElement>('input[aria-label="Epoch value"]')!, "1700000000");
    expect(q('[data-row="isoZone"] output')!.textContent).toBe("2023-11-14T23:13:20+01:00");
  });
});
