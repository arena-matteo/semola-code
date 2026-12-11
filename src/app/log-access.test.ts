// Log access in the mounted workbench (m1-log-access, S2) with a fake backend: the three commands,
// the marker box, the status-bar messages and the Full log item.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createDocumentsStore } from "../lib/editor/documents";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { createSettingsStore } from "../lib/settings/store";
import type { AppInfo, LogInfo } from "../lib/ipc/types";

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};
const LOG: LogInfo = {
  folder: "/opt/semola/data/logs",
  file: "/opt/semola/data/logs/semola-1.log",
  level: "info",
  captureContent: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let commands: CommandRegistry;
let markers: string[];
let copied: string[];
let opened: number;
let access: {
  info: ReturnType<typeof vi.fn<() => Promise<LogInfo>>>;
  openFolder: ReturnType<typeof vi.fn<() => Promise<void>>>;
  marker: (text: string) => unknown;
  copy: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
};

async function render(log: LogInfo | null = LOG) {
  if (app) unmount(app);
  app = null;
  target?.remove();
  mockIPC(() => null);
  markers = [];
  copied = [];
  opened = 0;
  access = {
    info: vi.fn(() => (log ? Promise.resolve(log) : Promise.reject(new Error("no log")))),
    openFolder: vi.fn(async () => {
      opened++;
    }),
    marker: (text: string) => markers.push(text),
    copy: vi.fn(async (text: string) => {
      copied.push(text);
    }),
  };
  commands = createCommandRegistry(() => undefined);
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: () => undefined,
      mac: false,
      documents: createDocumentsStore(),
      content: () => undefined,
      settings: createSettingsStore({ read: async () => ({}), write: async () => undefined }),
      commands,
      logAccess: access,
    },
  });
  await settle();
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const box = () => q<HTMLInputElement>('[role="dialog"] input');
const message = () => q('[data-item="message"]')!.textContent!.replace("×", "").trim();
const typeAndPress = (text: string, key: string) => {
  const input = box()!;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  flushSync();
};

describe("log access in the workbench", () => {
  it("registers the three commands, enabled once the log is known", async () => {
    await render();
    expect(access.info).toHaveBeenCalledTimes(1);
    for (const id of [
      "workbench.action.openLogsFolder",
      "workbench.action.copyLogPath",
      "workbench.action.addLogMarker",
    ]) {
      expect(commands.get(id)).toMatchObject({ category: "command.category.developer" });
      expect(commands.enabled(id)).toBe(true);
    }
  });

  it("disables them when the log is not running", async () => {
    await render(null);
    expect(commands.enabled("workbench.action.openLogsFolder")).toBe(false);
    expect(commands.enabled("workbench.action.copyLogPath")).toBe(false);
    expect(commands.enabled("workbench.action.addLogMarker")).toBe(false);
    expect(q('[data-item="full-log"]')).toBeNull();
    await render({ ...LOG, file: null });
    expect(commands.enabled("workbench.action.openLogsFolder")).toBe(true);
    expect(commands.enabled("workbench.action.addLogMarker")).toBe(false);
  });

  it("adds a trimmed marker from the input box, confirms it and gives the focus back", async () => {
    await render();
    const gear = q<HTMLButtonElement>('[data-view="settings"]')!;
    gear.focus();
    await commands.run("workbench.action.addLogMarker", "palette");
    flushSync();
    expect(document.activeElement).toBe(box());
    expect(box()!.getAttribute("aria-label")).toBe("Log marker");
    expect(box()!.maxLength).toBe(1000);
    expect(q("#input-box-prompt")!.textContent).toBe(
      "Text to write in the log (Enter to add, Esc to cancel)",
    );
    typeAndPress("  start of test 3  ", "Enter");
    expect(markers).toEqual(["start of test 3"]);
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(gear);
    expect(message()).toBe("Marker added to the log");
    q<HTMLButtonElement>('[data-item="message"] button')!.click();
    flushSync();
    expect(message()).toBe("");
  });

  it("writes nothing for an empty marker, Esc or a click outside", async () => {
    await render();
    await commands.run("workbench.action.addLogMarker", "palette");
    flushSync();
    typeAndPress("   ", "Enter");
    await commands.run("workbench.action.addLogMarker", "palette");
    flushSync();
    typeAndPress("not this", "Escape");
    await commands.run("workbench.action.addLogMarker", "palette");
    flushSync();
    q(".backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    flushSync();
    expect(box()).toBeNull();
    expect(markers).toEqual([]);
    expect(message()).toBe("");
  });

  it("warns instead of confirming when the running level would drop the marker", async () => {
    await render({ ...LOG, level: "warn" });
    await commands.run("workbench.action.addLogMarker", "palette");
    flushSync();
    typeAndPress("x", "Enter");
    expect(markers).toEqual([]);
    expect(message()).toContain("Marker not written: the log level of this run is warn.");
  });

  it("copies the log path, or shows it when the clipboard is refused", async () => {
    await render();
    await commands.run("workbench.action.copyLogPath", "palette");
    flushSync();
    expect(copied).toEqual([LOG.file]);
    expect(message()).toBe("Log path copied");
    access.copy.mockRejectedValueOnce(new Error("denied"));
    await commands.run("workbench.action.copyLogPath", "palette");
    flushSync();
    expect(message()).toBe(`Log file: ${LOG.file}`);
  });

  it("opens the logs folder, and reports why when it cannot", async () => {
    await render();
    await commands.run("workbench.action.openLogsFolder", "palette");
    flushSync();
    expect(opened).toBe(1);
    expect(message()).toBe("");
    access.openFolder.mockRejectedValueOnce({ code: "Io", message: "no file manager" });
    await commands.run("workbench.action.openLogsFolder", "palette");
    flushSync();
    expect(message()).toContain("Could not open the logs folder: Io: no file manager");
  });

  it("finds the commands in the palette, in Italian too", async () => {
    await render();
    setCurrentLocale("it");
    flushSync();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F1", code: "F1", cancelable: true }));
    flushSync();
    const input = q<HTMLInputElement>('[role="combobox"]')!;
    input.value = "marcatore";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    const first = q('[role="option"] .title')!.textContent;
    expect(first).toBe("Sviluppo: Aggiungi marcatore al log…");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect(box()!.getAttribute("aria-label")).toBe("Marcatore del log");
  });

  it("shows Full log only while content capture is on, and opens Settings on the log rows", async () => {
    await render({ ...LOG, captureContent: false });
    expect(q('[data-item="full-log"]')).toBeNull();
    await render();
    const item = q<HTMLButtonElement>('[data-item="full-log"]')!;
    expect(item.textContent!.trim()).toBe("Full log");
    expect(item.title).toContain("changes apply at the next start");
    item.click();
    flushSync();
    expect(q("#editor-tab-settings")!.getAttribute("aria-selected")).toBe("true");
    expect(q<HTMLInputElement>("input[type=search]")!.value).toBe("log");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-key]")].map(
      (r) => r.dataset.key,
    );
    expect(rows).toEqual(["log.captureContent", "log.level", "dialogs.zenity"]); // "dialogs"
    // The gear keeps the user's own search.
    const search = q<HTMLInputElement>("input[type=search]")!;
    search.value = "scheme";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    q<HTMLButtonElement>('[data-view="settings"]')!.click();
    flushSync();
    expect(q<HTMLInputElement>("input[type=search]")!.value).toBe("scheme");
  });
});
