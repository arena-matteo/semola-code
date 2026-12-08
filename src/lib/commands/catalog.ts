// The workbench's commands (m1-command-palette, THINK decision 3): id, title and category as i18n
// keys. Handlers are given when the workbench registers them; keys are in keymap.json.
export const CATEGORIES = {
  view: "command.category.view",
  file: "command.category.file",
  preferences: "command.category.preferences",
} as const;

export interface CommandInfo {
  title: string;
  category: string;
}

const info = (id: string, category: keyof typeof CATEGORIES): CommandInfo => ({
  title: `command.${id}`,
  category: CATEGORIES[category],
});

export const COMMAND_IDS = [
  "workbench.action.showCommands",
  "workbench.action.toggleSidebarVisibility",
  "workbench.action.togglePanel",
  "workbench.view.explorer",
  "workbench.view.search",
  "workbench.action.files.openFile",
  "workbench.action.files.save",
  "workbench.action.files.saveAs",
  "workbench.action.openSettings",
  "workbench.action.openSettingsJson",
  "workbench.action.switchLanguage",
] as const;

export type CommandId = (typeof COMMAND_IDS)[number];

export const COMMANDS: Record<CommandId, CommandInfo> = {
  "workbench.action.showCommands": info("workbench.action.showCommands", "view"),
  "workbench.action.toggleSidebarVisibility": info(
    "workbench.action.toggleSidebarVisibility",
    "view",
  ),
  "workbench.action.togglePanel": info("workbench.action.togglePanel", "view"),
  "workbench.view.explorer": info("workbench.view.explorer", "view"),
  "workbench.view.search": info("workbench.view.search", "view"),
  "workbench.action.files.openFile": info("workbench.action.files.openFile", "file"),
  "workbench.action.files.save": info("workbench.action.files.save", "file"),
  "workbench.action.files.saveAs": info("workbench.action.files.saveAs", "file"),
  "workbench.action.openSettings": info("workbench.action.openSettings", "preferences"),
  "workbench.action.openSettingsJson": info("workbench.action.openSettingsJson", "preferences"),
  "workbench.action.switchLanguage": info("workbench.action.switchLanguage", "preferences"),
};
