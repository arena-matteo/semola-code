import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { MAX_MARKER_LENGTH, markerDropped, markerText } from "./log-access";
import { getLogInfo, openLogsFolder } from "../ipc/log";

afterEach(() => clearMocks());

describe("markerText", () => {
  it.each<[string, string | null]>([
    ["  start of test 3  ", "start of test 3"],
    ["", null],
    ["   \n\t ", null],
    ["caffè ☕", "caffè ☕"],
  ])("%j → %j", (raw, text) => expect(markerText(raw)).toBe(text));

  it("cuts the text to 1000 characters, counting characters, not UTF-16 units", () => {
    expect(MAX_MARKER_LENGTH).toBe(1000);
    expect(markerText("a".repeat(1500))).toBe("a".repeat(1000));
    const emoji = markerText("😀".repeat(1200))!;
    expect([...emoji]).toHaveLength(1000);
  });
});

describe("markerDropped", () => {
  it.each<[string, boolean]>([
    ["error", true],
    ["warn", true],
    ["off", true],
    ["info", false],
    ["debug", false],
    ["trace", false],
  ])("level %s → %s", (level, dropped) => expect(markerDropped(level)).toBe(dropped));
});

describe("log IPC", () => {
  it("calls get_log_info and open_logs_folder without arguments", async () => {
    const calls: [string, unknown][] = [];
    const info = { folder: "/d/logs", file: "/d/logs/a.log", level: "info", captureContent: true };
    mockIPC((cmd, payload) => {
      calls.push([cmd, payload]);
      return cmd === "get_log_info" ? info : null;
    });
    await expect(getLogInfo()).resolves.toEqual(info);
    await openLogsFolder();
    expect(calls.map(([c]) => c)).toEqual(["get_log_info", "open_logs_folder"]);
    expect(calls[1]![1]).toEqual({});
  });
});
