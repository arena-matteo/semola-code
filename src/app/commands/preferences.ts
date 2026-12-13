// Preferences: the Settings tab, settings.json and the UI language (m1-settings-ui, m1-i18n).
import type { Handlers, WorkbenchContext } from "./context";
import type { FileActions } from "./files";

export function preferenceCommands(
  ctx: WorkbenchContext,
  openSettings: () => void,
  files: FileActions,
  switchLanguage: () => unknown,
  openSyntaxColors: () => void = () => undefined,
): Handlers {
  return {
    "workbench.action.openSettings": { run: () => openSettings() },
    "workbench.action.openSyntaxColors": { run: () => openSyntaxColors() },
    "workbench.action.openSettingsJson": {
      run: () => files.openSettingsFile(),
      when: () => ctx.info() !== null,
    },
    "workbench.action.switchLanguage": { run: () => switchLanguage() },
  };
}
