// Where settings.json lives (m1-settings-ui, THINK decision 6): in the data directory, which the
// file commands already allow, so the editor opens and saves it like any other file.
const FILE = "settings.json";

/** `dir` joined with settings.json, with the separator `dir` already uses. */
export function settingsFilePath(dataDir: string): string {
  const separator = dataDir.includes("\\") && !dataDir.includes("/") ? "\\" : "/";
  return dataDir.replace(/[\\/]+$/, "") + separator + FILE;
}

/** True when `path` is the settings.json of `dataDir` (any separator; case-insensitive on Windows). */
export function isSettingsFile(path: string, dataDir: string, windows: boolean): boolean {
  const normalize = (p: string) => {
    const unified = p.replace(/\\/g, "/").replace(/\/+/g, "/");
    return windows ? unified.toLowerCase() : unified;
  };
  return normalize(path) === normalize(settingsFilePath(dataDir));
}
