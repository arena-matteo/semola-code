import { call } from "./call";
import type { AppInfo, IpcError, IpcErrorCode, Settings, SettingsFile, UserThemes } from "./types";

const CODES: readonly IpcErrorCode[] = [
  "NotFound",
  "PermissionDenied",
  "OutOfScope",
  "Exists",
  "InvalidName",
  "Encoding",
  "Io",
  "Pty",
  "Internal",
];

/** Version, OS and data directory of the running app. */
export function getAppInfo(): Promise<AppInfo> {
  return call("get_app_info");
}

/** The user's color themes in `<data>/themes`, read-only (m1-themes). */
export function listUserThemes(): Promise<UserThemes> {
  return call("list_user_themes");
}

/** Reads a settings file from the data directory; a missing file reads as `{}`. */
export function readSettings(file: SettingsFile = "settings.json"): Promise<Settings> {
  return call("read_settings", { file });
}

/** Writes a settings file atomically into the data directory. */
export function writeSettings(json: Settings, file: SettingsFile = "settings.json"): Promise<void> {
  return call("write_settings", { file, json });
}

/** True when `value` has the shape of an error returned by a command. */
export function isIpcError(value: unknown): value is IpcError {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<IpcError>;
  return (
    typeof candidate.code === "string" &&
    (CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === "string" &&
    (candidate.path === undefined || typeof candidate.path === "string")
  );
}

/** One-line description of any rejection, for display until i18n messages exist. */
export function describeIpcError(error: unknown): string {
  if (isIpcError(error)) {
    return error.path
      ? `${error.code}: ${error.message} (${error.path})`
      : `${error.code}: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}
