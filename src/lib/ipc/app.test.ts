import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { InvokeArgs } from "@tauri-apps/api/core";
import { describeIpcError, getAppInfo, isIpcError, readSettings, writeSettings } from "./app";
import type { AppInfo, IpcError } from "./types";

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

afterEach(() => clearMocks());

describe("ipc wrappers", () => {
  it("getAppInfo calls get_app_info", async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      return info;
    });
    await expect(getAppInfo()).resolves.toEqual(info);
    expect(calls).toEqual(["get_app_info"]);
  });

  it("readSettings and writeSettings pass the file name and the JSON", async () => {
    const calls: [string, InvokeArgs | undefined][] = [];
    let stored: unknown = {};
    mockIPC((cmd, payload) => {
      calls.push([cmd, payload]);
      if (cmd === "write_settings") stored = (payload as { json: unknown }).json;
      if (cmd === "read_settings") return stored;
      return null;
    });
    await writeSettings({ "editor.fontSize": 14 });
    await expect(readSettings()).resolves.toEqual({ "editor.fontSize": 14 });
    expect(calls).toEqual([
      ["write_settings", { file: "settings.json", json: { "editor.fontSize": 14 } }],
      ["read_settings", { file: "settings.json" }],
    ]);
  });

  it("a command error reaches the caller as an IpcError", async () => {
    const error: IpcError = { code: "OutOfScope", message: "'x' is not a settings file" };
    mockIPC(() => {
      throw error;
    });
    const rejection = await readSettings().catch((e: unknown) => e);
    expect(isIpcError(rejection)).toBe(true);
    expect(describeIpcError(rejection)).toBe("OutOfScope: 'x' is not a settings file");
  });
});

describe("isIpcError and describeIpcError", () => {
  it("accepts only the contract shape", () => {
    expect(isIpcError({ code: "Io", message: "m", path: "/p" })).toBe(true);
    expect(isIpcError({ code: "Nope", message: "m" })).toBe(false);
    expect(isIpcError({ code: "Io" })).toBe(false);
    expect(isIpcError({ code: "Io", message: "m", path: 3 })).toBe(false);
    expect(isIpcError(null)).toBe(false);
    expect(isIpcError("Io")).toBe(false);
  });

  it("describes errors with and without a path, and other rejections", () => {
    expect(
      describeIpcError({ code: "Io", message: "invalid JSON", path: "/d/settings.json" }),
    ).toBe("Io: invalid JSON (/d/settings.json)");
    expect(describeIpcError(new Error("boom"))).toBe("boom");
    expect(describeIpcError("plain")).toBe("plain");
  });
});
