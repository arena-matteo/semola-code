import { describe, expect, it, vi } from "vitest";
import { createLearning, languageById } from "../../lib/languages";
import { setCurrentLocale } from "../../lib/i18n/state.svelte";
import type { WorkbenchContext } from "./context";
import { AUTO_DETECT, createChangeLanguageMode } from "./language-mode";
import { createClearLearning, languageCommands } from "./languages";

function setup(answers: (string | null)[]) {
  const writes: unknown[] = [];
  const learning = createLearning(
    { read: async () => ({}), write: async (m) => void writes.push(JSON.parse(JSON.stringify(m))) },
    () => undefined,
    languageById,
  );
  const picks: { title: string; items: { id: string; label: string; description?: string }[] }[] =
    [];
  const ctx = {
    quickPick: vi.fn(async (title: string, items: { id: string; label: string }[]) => {
      picks.push({ title, items });
      return answers.shift() ?? null;
    }),
    closePick: vi.fn(),
    pickOpen: () => false,
    say: vi.fn(),
    editor: () => null,
  } as unknown as WorkbenchContext;
  return { learning, ctx, picks, writes, clear: createClearLearning(ctx, learning, languageById) };
}

async function withCorrections(learning: ReturnType<typeof setup>["learning"]) {
  await learning.recordCorrection("ext:.h", "c", "cpp", "int a;");
  await learning.recordCorrection("ext:.h", "c", "cpp", "int b;");
  await learning.recordCorrection("ext:.m", "objective-c", "matlab", "x = 1;");
}

describe("Change Language Mode", () => {
  it("says why the workspace file was not saved: the Explorer may not be on the screen", async () => {
    setCurrentLocale("en");
    for (const error of ["it changed on the disk", null]) {
      for (const answers of [["cpp", "extension"], [AUTO_DETECT]]) {
        const { ctx, learning } = setup(answers);
        const setLanguageOverride = vi.fn();
        const document = { id: 1, path: "/a.foo", language: "plaintext", languageBy: "fallback" };
        const settings = { "files.associations": { "/a.foo": "cpp" } };
        Object.assign(ctx, {
          documents: { current: () => document, setLanguageOverride },
          settings: () => null,
          workspace: {
            state: () => ({ file: "/w.semola-workspace", raw: { settings }, error }),
            updateSetting: () => Promise.resolve("failed"),
          },
        });
        await createChangeLanguageMode(ctx, { learning, languages: [], languageById })();
        const text = error ?? "The language choice could not be saved in the settings";
        expect(ctx.say).toHaveBeenCalledWith(expect.stringContaining(text), true);
        expect(setLanguageOverride).not.toHaveBeenCalled();
      }
    }
  });
});

describe("Clear Language Detection Corrections…", () => {
  it("says there is nothing to clear", async () => {
    setCurrentLocale("en");
    const { ctx, clear } = setup([]);
    await clear();
    expect(ctx.quickPick).not.toHaveBeenCalled();
    expect(ctx.say).toHaveBeenCalledWith("No language corrections to clear");
  });

  it("lists the languages with their counts and All languages, then confirms", async () => {
    setCurrentLocale("en");
    const { learning, ctx, picks, clear } = setup(["cpp", "clear"]);
    await withCorrections(learning);
    await clear();
    expect(picks[0]!.title).toBe("Clear the corrections of which language?");
    expect(picks[0]!.items).toEqual([
      { id: "cpp", label: "C++", description: "2 corrections" },
      { id: "matlab", label: "MATLAB", description: "1 correction" },
      { id: "*all*", label: "All languages", description: "3 corrections" },
    ]);
    expect(picks[1]!.title).toBe("Clear the corrections of C++? Detection forgets them.");
    expect(picks[1]!.items.map((i) => i.id)).toEqual(["cancel", "clear"]);
    expect(learning.counts()).toEqual([{ language: "matlab", corrections: 1 }]);
    expect(ctx.say).toHaveBeenCalledWith("Language corrections cleared: C++");
  });

  it("clears all languages", async () => {
    setCurrentLocale("it");
    const { learning, picks, ctx, clear } = setup(["*all*", "clear"]);
    await withCorrections(learning);
    await clear();
    expect(picks[1]!.title).toBe(
      "Cancellare le correzioni di tutti i linguaggi? Il riconoscimento le dimentica.",
    );
    expect(learning.counts()).toEqual([]);
    expect(ctx.say).toHaveBeenCalledWith("Correzioni del linguaggio cancellate: Tutti i linguaggi");
    setCurrentLocale("en");
  });

  it("keeps everything when cancelled at either question", async () => {
    for (const answers of [[null], ["cpp", "cancel"], ["cpp", null]]) {
      const { learning, writes, clear } = setup(answers);
      await withCorrections(learning);
      const before = writes.length;
      await clear();
      expect(writes.length).toBe(before);
      expect(learning.counts()).toHaveLength(2);
    }
  });

  it("is a command, not runnable while a pick is open", () => {
    const { ctx } = setup([]);
    const run = vi.fn(async () => undefined);
    const handlers = languageCommands(ctx, run, run);
    expect(Object.keys(handlers).sort()).toEqual([
      "workbench.action.clearLanguageLearning",
      "workbench.action.editor.changeLanguageMode",
    ]);
    expect(handlers["workbench.action.clearLanguageLearning"]!.when?.()).toBe(true);
    // No editor in this context: Change Language Mode is not available.
    expect(handlers["workbench.action.editor.changeLanguageMode"]!.when?.()).toBe(false);
  });
});
