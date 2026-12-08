// Log access commands (m1-log-access): the folder is opened by Rust on `<data>/logs` only.
import { invoke } from "@tauri-apps/api/core";
import type { LogInfo } from "./types";

export function getLogInfo(): Promise<LogInfo> {
  return invoke<LogInfo>("get_log_info");
}

/** Opens `<data>/logs` in the OS file manager; rejects with an IpcError. */
export function openLogsFolder(): Promise<void> {
  return invoke<void>("open_logs_folder");
}
