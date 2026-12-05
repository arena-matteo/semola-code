import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { LogLevel } from "@tauri-apps/plugin-log";
import { formatEvent, installErrorCapture, logContent, logEvent } from "./log";

type Call = { cmd: string; args: Record<string, unknown> };
let calls: Call[];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  calls = [];
  mockIPC((cmd, payload) => {
    calls.push({ cmd, args: (payload ?? {}) as Record<string, unknown> });
    return null;
  });
});

afterEach(() => clearMocks());

describe("formatEvent", () => {
  it("matches the Rust event shape", () => {
    expect(formatEvent("ui.ready")).toBe("ui.ready");
    expect(formatEvent("ui.ready", {})).toBe("ui.ready");
    expect(formatEvent("editor.open", { path: "/a", bytes: 3 })).toBe(
      'editor.open {"path":"/a","bytes":3}',
    );
  });
});

describe("logEvent and logContent", () => {
  it("logEvent sends the message through the log plugin at the chosen level", async () => {
    await logEvent("ui.ready", { theme: "light" });
    await logEvent("ui.slow", undefined, "warn");
    expect(calls.map((c) => [c.cmd, c.args.level, c.args.message])).toEqual([
      ["plugin:log|log", LogLevel.Info, 'ui.ready {"theme":"light"}'],
      ["plugin:log|log", LogLevel.Warn, "ui.slow"],
    ]);
  });

  it("logContent calls log_content with kind, source and text", async () => {
    await logContent("clipboard", "clipboard", "copied text");
    expect(calls).toEqual([
      { cmd: "log_content", args: { kind: "clipboard", source: "clipboard", text: "copied text" } },
    ]);
  });

  it("never rejects when the backend fails", async () => {
    clearMocks();
    mockIPC(() => {
      throw new Error("backend down");
    });
    await expect(logEvent("x")).resolves.toBeUndefined();
    await expect(logContent("file", "/a", "t")).resolves.toBeUndefined();
  });
});

describe("installErrorCapture", () => {
  it("logs uncaught errors and unhandled rejections until removed", async () => {
    const remove = installErrorCapture(window);
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: "boom",
        filename: "http://localhost:1420/src/App.svelte",
        lineno: 12,
        colno: 3,
        error: new Error("boom"),
      }),
    );
    const rejection = Object.assign(new Event("unhandledrejection"), { reason: "nope" });
    window.dispatchEvent(rejection);
    await flush();

    expect(calls.map((c) => c.args.level)).toEqual([LogLevel.Error, LogLevel.Error]);
    const [first, second] = calls.map((c) => String(c.args.message));
    expect(first.startsWith("error.frontend ")).toBe(true);
    expect(JSON.parse(first.slice("error.frontend ".length))).toMatchObject({
      kind: "error",
      message: "boom",
      source: "http://localhost:1420/src/App.svelte",
      line: 12,
      column: 3,
    });
    expect(JSON.parse(second.slice("error.frontend ".length))).toEqual({
      kind: "unhandledrejection",
      message: "nope",
    });

    remove();
    window.dispatchEvent(new ErrorEvent("error", { message: "after" }));
    await flush();
    expect(calls).toHaveLength(2);
  });

  it("describes non-string rejection reasons", async () => {
    const remove = installErrorCapture(window);
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: { code: 7 } }));
    window.dispatchEvent(
      Object.assign(new Event("unhandledrejection"), { reason: new Error("bad") }),
    );
    await flush();
    remove();
    const fields = calls.map((c) =>
      JSON.parse(String(c.args.message).slice("error.frontend ".length)),
    );
    expect(fields[0]).toEqual({ kind: "unhandledrejection", message: '{"code":7}' });
    expect(fields[1]).toMatchObject({ kind: "unhandledrejection", message: "bad" });
    expect(typeof fields[1].stack).toBe("string");
  });
});
