// The layout across restarts in the mounted workbench (m1-layout-persistence, AC2): what the user
// does with the mouse in one window is what the next one shows, project by project.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import { createLayoutKeeper, SAVE_DELAY } from "./layout/keeper";
import { createLayoutStore } from "./layout/store";
import { createWorkspaceStore } from "../lib/workspace/workspace";
import type { AppInfo } from "../lib/ipc/types";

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
let disk: Record<string, Record<string, unknown>> = {};

const q = (selector: string) => target.querySelector<HTMLElement>(selector);

function backend() {
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    const key = JSON.stringify([args.file, args.folders]);
    switch (cmd) {
      case "read_workspace_state":
        return disk[key] ?? {};
      case "write_workspace_state":
        disk[key] = { ...disk[key], [args.section as string]: args.json };
        return null;
      case "list_dir":
        return { path: args.path, entries: [], skipped: 0 };
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        return { folder: "/l", file: "/l/s.log", level: "info", captureContent: false };
      case "terminal_spawn":
        return "t1";
      default:
        return null;
    }
  });
}

/** Starts the app on these folders, as App.svelte does. */
async function start(folders: string[]) {
  backend();
  const store = createLayoutStore();
  const workspace = createWorkspaceStore();
  const log = () => undefined;
  const keeper = createLayoutKeeper({ store, workspace, log });
  target = document.createElement("div");
  document.body.appendChild(target);
  workspace.applyStartup({ workspace: null, error: null, folders });
  const startup = keeper.start();
  app = mount(Workbench, { target, props: { info, error: null, store, workspace, log, startup } });
  await startup;
  flushSync();
}

async function stop() {
  await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY + 50));
  if (app) await unmount(app);
  app = null;
  target.remove();
}

afterEach(async () => {
  if (app) await stop();
  clearMocks();
  disk = {};
});

describe("the layout across restarts", () => {
  it("each project comes back as it was left", async () => {
    await start(["/a"]);
    q('[data-view="outline"]')!.click();
    const [side] = target.querySelectorAll<HTMLElement>('[role="separator"]');
    const key = (name: string) =>
      side!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    key("ArrowRight");
    flushSync();
    key("ArrowRight");
    flushSync();
    q("#panel-tab-output")!.click();
    flushSync();
    q('[data-toggle="panel"]')!.click();
    flushSync();
    await stop();

    await start(["/b"]);
    expect(q("aside")?.dataset.view).toBe("explorer");
    expect(q("aside")?.style.width).toBe("260px");
    expect(q("section:not(.hidden)")).not.toBeNull();
    q('[data-toggle="sidebar"]')!.click();
    flushSync();
    await stop();

    await start(["/a"]);
    expect(q("aside")?.dataset.view).toBe("outline");
    expect(q("aside")?.style.width).toBe("280px");
    expect(q("section:not(.hidden)")).toBeNull();
    q('[data-toggle="panel"]')!.click();
    flushSync();
    expect(q("#panel-tab-output")!.getAttribute("aria-selected")).toBe("true");
    await stop();

    await start(["/b"]);
    expect(q("aside")).toBeNull();
    await vi.waitFor(() => expect(Object.keys(disk)).toHaveLength(2));
  });
});
