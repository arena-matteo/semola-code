// The log client (A4): the activity log's writers (tauri-plugin-log), the content log
// (`log_content`), and the log access commands (m1-log-access: the folder is opened by Rust on
// `<data>/logs` only). src/lib/log.ts builds the events on top of it.
import { error as logError, info as logInfo, warn as logWarn } from "@tauri-apps/plugin-log";
import { call } from "./call";
import type { ContentKind, LogInfo } from "./types";

export type LogLevelName = "info" | "warn" | "error";

const writers = { info: logInfo, warn: logWarn, error: logError } as const;

/** Writes one line to the activity log at the given level. */
export function writeLog(level: LogLevelName, message: string): Promise<void> {
  return writers[level](message);
}

/** Sends a content event to Rust, which redacts it and caps it at 1 MB. */
export function writeContent(kind: ContentKind, source: string, text: string): Promise<void> {
  return call("log_content", { kind, source, text });
}

export function getLogInfo(): Promise<LogInfo> {
  return call("get_log_info");
}

/** Opens `<data>/logs` in the OS file manager; rejects with an IpcError. */
export function openLogsFolder(): Promise<void> {
  return call("open_logs_folder");
}
