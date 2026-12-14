// The Outline section in the workbench (m1-outline-json-xml, THINK decision 4): under the
// Explorer's tree, only in the Explorer view, collapsible, and Focus on Outline View.
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import Workbench from "./Workbench.svelte";
import type { AppInfo } from "../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";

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

function render(): { store: LayoutStore; commands: CommandRegistry } {
  const store = createLayoutStore();
  const commands = createCommandRegistry(() => {});
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: { info, error: null, store, commands, log: () => {}, mac: false },
  });
  flushSync();
  return { store, commands };
}

const q = (s: string) => target.querySelector<HTMLElement>(s);
const section = () => q('aside [role="region"][aria-label="Outline"]');

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

describe("outline section in the workbench", () => {
  it("sits under the explorer in the Explorer view only", () => {
    const { store } = render();
    expect(section()).not.toBeNull();
    expect(q("aside .column .files + [role='region']")).toBe(section());
    expect(section()!.querySelector(".message")!.textContent).toBe(
      "The active tab has no text to outline.",
    );
    store.selectView("search");
    flushSync();
    expect(section()).toBeNull();
  });

  it("closes to its header and opens again", () => {
    render();
    q(".outline .title")!.click();
    flushSync();
    expect(section()!.querySelector(".filter")).toBeNull();
    q(".outline .title")!.click();
    flushSync();
    expect(section()!.querySelector(".filter")).not.toBeNull();
  });

  it("Focus on Outline View shows the Explorer view and opens the section", async () => {
    const { store, commands } = render();
    q(".outline .title")!.click();
    store.selectView("search");
    flushSync();
    await commands.run("outline.focus", "palette");
    await tick();
    flushSync();
    expect(store.current()).toMatchObject({ activeView: "explorer", sidebarVisible: true });
    expect(section()!.querySelector(".filter")).not.toBeNull();
  });
});
