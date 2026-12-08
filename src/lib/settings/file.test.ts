import { describe, expect, it } from "vitest";
import { isSettingsFile, settingsFilePath } from "./file";

describe("settings.json path", () => {
  it.each([
    ["/opt/semola/data", "/opt/semola/data/settings.json"],
    ["/opt/semola/data/", "/opt/semola/data/settings.json"],
    ["C:\\Semola\\data", "C:\\Semola\\data\\settings.json"],
    ["C:\\Semola\\data\\", "C:\\Semola\\data\\settings.json"],
  ])("%s → %s", (dir, path) => expect(settingsFilePath(dir)).toBe(path));

  it.each<[string, string, boolean, boolean]>([
    ["/opt/semola/data/settings.json", "/opt/semola/data", false, true],
    ["/opt/semola/data//settings.json", "/opt/semola/data/", false, true],
    ["/opt/semola/data/Settings.json", "/opt/semola/data", false, false],
    ["/opt/semola/data/keybindings.json", "/opt/semola/data", false, false],
    ["/opt/semola/settings.json", "/opt/semola/data", false, false],
    ["c:/semola/DATA/settings.json", "C:\\Semola\\data", true, true],
    ["C:\\Semola\\data\\settings.json", "C:\\Semola\\data", true, true],
  ])("%s in %s (windows %s) → %s", (path, dir, windows, expected) =>
    expect(isSettingsFile(path, dir, windows)).toBe(expected),
  );
});
