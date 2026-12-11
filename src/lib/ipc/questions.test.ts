import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { askSave, setSaveAsker } from "./questions";
import type { SavePrompt } from "./types";

const prompt: SavePrompt = {
  title: "Unsaved changes",
  message: "Save the changes to a.txt?",
  save: "Save",
  discard: "Don't Save",
  cancel: "Cancel",
};

afterEach(() => {
  setSaveAsker(null);
  clearMocks();
});

describe("askSave", () => {
  it("asks Rust for the OS's question by default", async () => {
    const calls: [string, unknown][] = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return "discard";
    });
    await expect(askSave(prompt)).resolves.toBe("discard");
    expect(calls).toEqual([["confirm_save", { prompt }]]);
  });

  it("uses the installed asker, and the OS's again after null", async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      return "cancel";
    });
    const asked: SavePrompt[] = [];
    setSaveAsker(async (p) => {
      asked.push(p);
      return "save";
    });
    await expect(askSave(prompt)).resolves.toBe("save");
    expect(asked).toEqual([prompt]);
    expect(calls).toEqual([]);
    setSaveAsker(null);
    await expect(askSave(prompt)).resolves.toBe("cancel");
    expect(calls).toEqual(["confirm_save"]);
  });
});
