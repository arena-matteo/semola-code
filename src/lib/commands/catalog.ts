// The workbench's commands (m1-command-palette, THINK decision 3): id, title and category as i18n
// keys. Handlers are given when the workbench registers them; keys are in keymap.json.
export const CATEGORIES = {
  view: "command.category.view",
  file: "command.category.file",
  preferences: "command.category.preferences",
  developer: "command.category.developer",
  editor: "command.category.editor",
  go: "command.category.go",
  find: "command.category.find",
  selection: "command.category.selection",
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
  "workbench.action.openLogsFolder",
  "workbench.action.copyLogPath",
  "workbench.action.addLogMarker",
  "workbench.action.closeActiveEditor",
  "workbench.action.closeOtherEditors",
  "workbench.action.closeAllEditors",
  "workbench.action.nextEditor",
  "workbench.action.previousEditor",
  "workbench.action.moveEditorLeft",
  "workbench.action.moveEditorRight",
  "workbench.action.keepEditor",
  "workbench.action.editor.changeEncoding",
  "workbench.action.editor.changeEOL",
  "workbench.action.gotoLine",
  "workbench.action.editor.changeIndentation",
  "editor.action.indentUsingSpaces",
  "editor.action.indentUsingTabs",
  "editor.action.detectIndentation",
  "actions.find",
  "editor.action.startFindReplaceAction",
  "editor.action.nextMatchFindAction",
  "editor.action.previousMatchFindAction",
  "editor.action.replaceOne",
  "editor.action.replaceAll",
  "toggleFindCaseSensitive",
  "toggleFindWholeWord",
  "toggleFindRegex",
  "togglePreserveCase",
  "toggleFindInSelection",
  "closeFindWidget",
  "editor.action.insertCursorAbove",
  "editor.action.insertCursorBelow",
  "editor.action.addSelectionToNextFindMatch",
  "editor.action.selectHighlights",
  "workbench.action.addRootFolder",
  "workbench.action.removeRootFolder",
  "workbench.action.openWorkspace",
  "workbench.action.saveWorkspaceAs",
  "workbench.action.closeFolder",
  "workbench.files.action.refreshFilesExplorer",
  "workbench.files.action.collapseExplorerFolders",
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
  "workbench.action.openLogsFolder": info("workbench.action.openLogsFolder", "developer"),
  "workbench.action.copyLogPath": info("workbench.action.copyLogPath", "developer"),
  "workbench.action.addLogMarker": info("workbench.action.addLogMarker", "developer"),
  "workbench.action.closeActiveEditor": info("workbench.action.closeActiveEditor", "view"),
  "workbench.action.closeOtherEditors": info("workbench.action.closeOtherEditors", "view"),
  "workbench.action.closeAllEditors": info("workbench.action.closeAllEditors", "view"),
  "workbench.action.nextEditor": info("workbench.action.nextEditor", "view"),
  "workbench.action.previousEditor": info("workbench.action.previousEditor", "view"),
  "workbench.action.moveEditorLeft": info("workbench.action.moveEditorLeft", "view"),
  "workbench.action.moveEditorRight": info("workbench.action.moveEditorRight", "view"),
  "workbench.action.keepEditor": info("workbench.action.keepEditor", "view"),
  // m1-encoding-eol (THINK decision 6): no default keys.
  "workbench.action.editor.changeEncoding": info("workbench.action.editor.changeEncoding", "file"),
  "workbench.action.editor.changeEOL": info("workbench.action.editor.changeEOL", "file"),
  // m1-status-bar (THINK decisions 3-5).
  "workbench.action.gotoLine": info("workbench.action.gotoLine", "go"),
  "workbench.action.editor.changeIndentation": info(
    "workbench.action.editor.changeIndentation",
    "editor",
  ),
  "editor.action.indentUsingSpaces": info("editor.action.indentUsingSpaces", "editor"),
  "editor.action.indentUsingTabs": info("editor.action.indentUsingTabs", "editor"),
  "editor.action.detectIndentation": info("editor.action.detectIndentation", "editor"),
  // m1-editing-essentials (THINK decisions 4, 6).
  "actions.find": info("actions.find", "find"),
  "editor.action.startFindReplaceAction": info("editor.action.startFindReplaceAction", "find"),
  "editor.action.nextMatchFindAction": info("editor.action.nextMatchFindAction", "find"),
  "editor.action.previousMatchFindAction": info("editor.action.previousMatchFindAction", "find"),
  "editor.action.replaceOne": info("editor.action.replaceOne", "find"),
  "editor.action.replaceAll": info("editor.action.replaceAll", "find"),
  toggleFindCaseSensitive: info("toggleFindCaseSensitive", "find"),
  toggleFindWholeWord: info("toggleFindWholeWord", "find"),
  toggleFindRegex: info("toggleFindRegex", "find"),
  togglePreserveCase: info("togglePreserveCase", "find"),
  toggleFindInSelection: info("toggleFindInSelection", "find"),
  closeFindWidget: info("closeFindWidget", "find"),
  // Multi-cursor (m1-editing-essentials, THINK decision 5).
  "editor.action.insertCursorAbove": info("editor.action.insertCursorAbove", "selection"),
  "editor.action.insertCursorBelow": info("editor.action.insertCursorBelow", "selection"),
  "editor.action.addSelectionToNextFindMatch": info(
    "editor.action.addSelectionToNextFindMatch",
    "selection",
  ),
  "editor.action.selectHighlights": info("editor.action.selectHighlights", "selection"),
  // m1-explorer-multiroot (THINK decisions 3, 4): no default keys.
  "workbench.action.addRootFolder": info("workbench.action.addRootFolder", "file"),
  "workbench.action.removeRootFolder": info("workbench.action.removeRootFolder", "file"),
  "workbench.action.openWorkspace": info("workbench.action.openWorkspace", "file"),
  "workbench.action.saveWorkspaceAs": info("workbench.action.saveWorkspaceAs", "file"),
  "workbench.action.closeFolder": info("workbench.action.closeFolder", "file"),
  "workbench.files.action.refreshFilesExplorer": info(
    "workbench.files.action.refreshFilesExplorer",
    "view",
  ),
  "workbench.files.action.collapseExplorerFolders": info(
    "workbench.files.action.collapseExplorerFolders",
    "view",
  ),
};
