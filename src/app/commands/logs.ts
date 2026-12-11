// Log access (m1-log-access): open the logs folder, copy the log path, add a marker.
import { t } from "../../lib/i18n";
import { markerDropped, markerText } from "../../lib/commands/log-access";
import { describeIpcError } from "../../lib/ipc/app";
import type { Handlers, WorkbenchContext } from "./context";

export function createLogActions(ctx: WorkbenchContext) {
  /** Logs the marker typed in the box (after the box has closed). */
  function addMarker(raw: string) {
    const text = markerText(raw);
    const info = ctx.logInfo();
    if (!text || !info) return;
    if (markerDropped(info.level)) {
      ctx.say(t("message.markerDropped", { level: info.level }), true);
      return;
    }
    void ctx.logAccess.marker(text);
    ctx.say(t("message.markerAdded"));
  }

  async function copyLogPath() {
    const file = ctx.logInfo()?.file;
    if (!file) return;
    try {
      await ctx.logAccess.copy(file);
      ctx.say(t("message.pathCopied"));
    } catch {
      // The webview refused the clipboard: show the path so it can be selected.
      ctx.show(t("message.pathShown", { path: file }));
    }
  }

  async function openLogs() {
    try {
      await ctx.logAccess.openFolder();
    } catch (error) {
      ctx.say(t("message.openFolderFailed", { reason: describeIpcError(error) }), true);
    }
  }

  return { addMarker, copyLogPath, openLogs };
}

export function logCommands(
  ctx: WorkbenchContext,
  logs: ReturnType<typeof createLogActions>,
  openMarker: () => void,
): Handlers {
  return {
    "workbench.action.openLogsFolder": {
      run: () => logs.openLogs(),
      when: () => ctx.logInfo() !== null,
    },
    "workbench.action.copyLogPath": {
      run: () => logs.copyLogPath(),
      when: () => !!ctx.logInfo()?.file,
    },
    "workbench.action.addLogMarker": { run: () => openMarker(), when: () => !!ctx.logInfo()?.file },
  };
}
