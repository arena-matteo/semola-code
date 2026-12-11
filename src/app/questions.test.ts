// The install question's logic (xdg-portal-dialogs S5): when it is shown, what each answer does
// and what is logged.
import { describe, expect, it } from "vitest";
import { createNativeCheck, type InstallActions, type InstallOutcome } from "./questions";
import type { QuestionSupport } from "../lib/ipc/types";

function setup(opts: {
  support: QuestionSupport[];
  setting?: unknown;
  answer?: (actions: InstallActions) => Promise<InstallOutcome>;
}) {
  const logs: unknown[] = [];
  const copied: string[] = [];
  let declined = 0;
  let shown: InstallActions | null = null;
  const queue = [...opts.support];
  const check = createNativeCheck({
    support: async () => {
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      if (!next) throw new Error("no support");
      return next;
    },
    setting: () => opts.setting ?? "ask",
    decline: async () => {
      declined++;
    },
    copy: async (text) => {
      copied.push(text);
    },
    log: (name, fields) => logs.push([name, fields]),
    showInstall: async (actions) => {
      shown = actions;
      return opts.answer ? opts.answer(actions) : "later";
    },
  });
  return { check, logs, copied, declined: () => declined, shown: () => shown };
}

const missing: QuestionSupport = { native: false, installCommand: "sudo dnf install zenity" };
const unknown: QuestionSupport = { native: false, installCommand: null };
const present: QuestionSupport = { native: true, installCommand: null };

describe("createNativeCheck", () => {
  it("uses the OS's question when it can ask, without the install question", async () => {
    const s = setup({ support: [present] });
    await expect(s.check()).resolves.toBe(true);
    expect(s.shown()).toBeNull();
    expect(s.logs).toEqual([]);
  });

  it("skips the install question once declined", async () => {
    const s = setup({ support: [missing], setting: "declined" });
    await expect(s.check()).resolves.toBe(false);
    expect(s.shown()).toBeNull();
  });

  it("offers the command; No saves the setting and logs it", async () => {
    const s = setup({ support: [missing], answer: async () => "declined" });
    await expect(s.check()).resolves.toBe(false);
    expect(s.shown()!.command).toBe("sudo dnf install zenity");
    expect(s.declined()).toBe(1);
    expect(s.logs).toEqual([["dialog.zenityPrompt", { choice: "declined" }]]);
  });

  it("Esc is 'later': nothing saved, logged", async () => {
    const s = setup({ support: [unknown] });
    await expect(s.check()).resolves.toBe(false);
    expect(s.shown()!.command).toBeNull();
    expect(s.declined()).toBe(0);
    expect(s.logs).toEqual([["dialog.zenityPrompt", { choice: "later" }]]);
  });

  it("Copy copies the command; Check again finds zenity or says it is still missing", async () => {
    const s = setup({
      support: [missing, missing, present],
      answer: async (actions) => {
        await actions.copy();
        expect(await actions.check()).toBe(false);
        expect(await actions.check()).toBe(true);
        return "installed";
      },
    });
    await expect(s.check()).resolves.toBe(true);
    expect(s.copied).toEqual(["sudo dnf install zenity"]);
    expect(s.logs).toEqual([
      ["dialog.zenityPrompt", { choice: "copied" }],
      ["dialog.zenityPrompt", { choice: "checked" }],
      ["dialog.zenityPrompt", { choice: "installed" }],
    ]);
    expect(s.declined()).toBe(0);
  });

  it("treats a failed lookup as 'cannot ask'", async () => {
    const s = setup({ support: [] });
    await expect(s.check()).resolves.toBe(false);
    expect(s.shown()!.command).toBeNull();
  });
});
