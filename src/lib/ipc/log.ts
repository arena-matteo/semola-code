// Log access commands (m1-log-access): the folder is opened by Rust on `<data>/logs` only.
import { call } from "./call";
import type { LogInfo } from "./types";

export function getLogInfo(): Promise<LogInfo> {
  return call("get_log_info");
}

/** Opens `<data>/logs` in the OS file manager; rejects with an IpcError. */
export function openLogsFolder(): Promise<void> {
  return call("open_logs_folder");
}
