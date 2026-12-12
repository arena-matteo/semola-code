// Change Language Mode (m1-language-picker, THINK decisions 1-3, 6-9) with a stubbed workbench.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createDocumentsStore } from "../../lib/editor/documents";
import { associations, createLearning, languageById, languages } from "../../lib/languages";
import { createSettingsStore } from "../../lib/settings/store";
import { setCurrentLocale } from "../../lib/i18n/state.svelte";
import type { WorkbenchContext } from "./context";
import { AUTO_DETECT, createChangeLanguageMode, languageItems } from "./language-mode";

afterEach(() => {
  clearMocks();
  associations.set({});
  setCurrentLocale("en");
});

const file = (text: string) => ({
  text,
  encoding: "UTF-8",
  hadBom: false,
  eol: "lf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: text.length,
});

async function setup(answers: (string | null)[], workspaceFile: string | null = null) {
  mockIPC(async (cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd === "set_dirty") return null;
    if (cmd === "read_file") return file(args.path === "/d/notes.txt" ? '{"a": 1}\n' : "x\n");
    throw new Error(`unexpected ${cmd}`);
  });
  setCurrentLocale("en");
  const documents = createDocumentsStore();
  await documents.openPath("/d/notes.txt");
  const userFile: Record<string, unknown>[] = [];
  const settings = createSettingsStore({
    read: async () => userFile.at(-1) ?? {},
    write: async (json) => void userFile.push(structuredClone(json)),
  });
  // The shell follows the setting (App.svelte).
  settings.onChange("files.associations", (value) => {
    associations.set(value);
    documents.redetectLanguages();
  });
  const workspaceWrites: [string, unknown][] = [];
  let raw: Record<string, unknown> = { settings: {} };
  const workspace = {
    state: () => ({ file: workspaceFile, folders: [], raw, error: null }),
    updateSetting: vi.fn(async (key: string, value: unknown) => {
      workspaceWrites.push([key, value]);
      const next = { ...(raw.settings as object), [key]: value };
      raw = { ...raw, settings: next };
      settings.setLayer("workspace", next);
      return "done";
    }),
  };
  const corrections: unknown[][] = [];
  const learning = createLearning(
    { read: async () => ({}), write: async () => undefined },
    () => undefined,
    languageById,
  );
  learning.recordCorrection = vi.fn(async (...args: unknown[]) => void corrections.push(args));
  const picks: { title: string; ids: string[]; active?: string }[] = [];
  const logs: [string, unknown][] = [];
  const ctx = {
    documents,
    workspace,
    settings: () => settings,
    quickPick: vi.fn(async (title: string, items: { id: string }[], active?: string) => {
      picks.push({ title, ids: items.map((i) => i.id), active });
      return answers.shift() ?? null;
    }),
    closePick: vi.fn(),
    pickOpen: () => false,
    say: vi.fn(),
    log: (name: string, fields: unknown) => void logs.push([name, fields]),
    editor: () => null,
  } as unknown as WorkbenchContext;
  const run = createChangeLanguageMode(ctx, { learning, languages, languageById });
  return { documents, settings, userFile, workspaceWrites, corrections, picks, logs, ctx, run };
}

describe("Change Language Mode…", () => {
  it("lists Auto Detect, then every language by name with its extensions", () => {
    const items = languageItems(languages);
    expect(items[0]).toMatchObject({ id: AUTO_DETECT, label: "Auto Detect" });
    expect(items).toHaveLength(languages.length + 1);
    const names = items.slice(1).map((i) => i.label);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(items.find((i) => i.id === "json")?.description).toContain(".json");
  });

  it("Only now: the document only, no settings, nothing learned", async () => {
    const env = await setup(["json", "now"]);
    expect(env.documents.current()!.language).toBe("text");
    await env.run();
    expect(env.picks[0]).toMatchObject({
      title: "Select the language of this file",
      active: "text",
    });
    expect(env.picks[1]).toMatchObject({
      title: "Remember JSON for…",
      ids: ["now", "file", "extension"],
      active: "now",
    });
    expect(env.documents.current()).toMatchObject({
      language: "json",
      languageBy: "override",
      languageOverride: "json",
    });
    expect(env.userFile).toEqual([]);
    expect(env.corrections).toEqual([]);
    expect(env.logs).toEqual([
      ["language.pick", { id: "json", scope: "now", by: expect.any(String) }],
    ]);
    expect(JSON.stringify(env.logs)).not.toContain("/d/");
  });

  it("Always for this file: the user settings without a workspace file, and a correction", async () => {
    const env = await setup(["json", "file"]);
    await env.run();
    expect(env.userFile.at(-1)).toEqual({ "files.associations": { "/d/notes.txt": "json" } });
    expect(env.documents.current()).toMatchObject({
      language: "json",
      languageBy: "override",
      languageOverride: null,
    });
    expect(env.corrections).toHaveLength(1);
    expect(env.corrections[0]!.slice(0, 3)).toEqual(["ext:.txt", "text", "json"]);
    expect(env.logs.at(-1)).toEqual(["language.pick", expect.objectContaining({ scope: "file" })]);
  });

  it("All .txt files: the workspace file when one is open", async () => {
    const env = await setup(["json", "extension"], "/w/team.semola-workspace");
    await env.run();
    expect(env.picks[1]!.ids).toEqual(["now", "file", "extension"]);
    expect(env.workspaceWrites).toEqual([["files.associations", { "*.txt": "json" }]]);
    expect(env.userFile).toEqual([]);
    expect(env.documents.current()).toMatchObject({ language: "json", languageBy: "override" });
    expect(env.corrections).toHaveLength(1);
  });

  it("a remembered choice equal to detection teaches nothing", async () => {
    const env = await setup(["text", "extension"]);
    await env.run();
    expect(env.userFile.at(-1)).toEqual({ "files.associations": { "*.txt": "text" } });
    expect(env.corrections).toEqual([]);
  });

  it("Auto Detect drops the session choice and the file's entry; says when a pattern stays", async () => {
    const env = await setup(["json", "now", "yaml", "file", AUTO_DETECT]);
    await env.run();
    await env.run();
    expect(env.userFile.at(-1)).toEqual({ "files.associations": { "/d/notes.txt": "yaml" } });
    await env.settings.update("files.associations", {
      "/d/notes.txt": "yaml",
      "*.txt": "markdown",
    });
    await env.run();
    expect(env.userFile.at(-1)).toEqual({ "files.associations": { "*.txt": "markdown" } });
    expect(env.documents.current()).toMatchObject({ language: "markdown", languageOverride: null });
    expect(env.ctx.say).toHaveBeenCalledWith(
      "Still Markdown: the rule *.txt in files.associations applies",
    );
    expect(env.logs.at(-1)).toEqual([
      "language.pick",
      { id: "markdown", scope: "auto", by: "override" },
    ]);
  });

  it("cancelling either pick changes nothing", async () => {
    for (const answers of [[null], ["json", null]]) {
      const env = await setup(answers);
      await env.run();
      expect(env.documents.current()!.languageBy).not.toBe("override");
      expect(env.userFile).toEqual([]);
      expect(env.logs).toEqual([]);
    }
  });

  it("says when the settings cannot be saved", async () => {
    const env = await setup(["json", "file"]);
    env.settings.update = () => Promise.reject(new Error("io"));
    await env.run();
    expect(env.ctx.say).toHaveBeenCalledWith(
      "The language choice could not be saved in the settings",
      true,
    );
    expect(env.documents.current()!.languageBy).not.toBe("override");
    expect(env.corrections).toEqual([]);
  });
});
