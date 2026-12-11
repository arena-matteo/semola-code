// The commands' catalog (m1-command-palette, THINK decision 3): id, title and category as i18n
// keys. The modules declare their commands as contributions (A4, src/lib/contributions); the shell
// installs the merged list at start with setCommands. Handlers are given when the workbench
// registers them.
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

/** Every command id, in contribution order; filled by setCommands. */
export const COMMAND_IDS: string[] = [];

export type CommandId = string;

/** Title and category of every command; filled by setCommands. */
export const COMMANDS: Record<CommandId, CommandInfo> = {};

/** Contribution point: replaces the catalog's content in place (the exports keep their identity). */
export function setCommands(commands: Readonly<Record<string, CommandInfo>>): void {
  COMMAND_IDS.length = 0;
  for (const id of Object.keys(COMMANDS)) delete COMMANDS[id];
  for (const [id, info] of Object.entries(commands)) {
    COMMAND_IDS.push(id);
    COMMANDS[id] = { ...info };
  }
}
