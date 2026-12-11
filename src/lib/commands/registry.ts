// Command registry (m1-command-palette, THINK decision 1). Every user action is a command, so the
// palette, the keymap and later the menus reach the same handler. Running one is logged as
// `command.run {id, source}`; the ids run in this session are remembered, most recent first, in
// memory only (owner decision).
import { logEvent, type EventFields } from "../log";

/** Where a run came from; "statusBar" is a click on a status-bar item (m1-status-bar). */
export type CommandSource = "keyboard" | "palette" | "button" | "statusBar";

export interface Command {
  id: string;
  /** i18n key of the title, e.g. "Toggle Panel". */
  title: string;
  /** i18n key of the category shown before the title, e.g. "View". */
  category: string;
  run(source: CommandSource): unknown;
  /** False while the command cannot run (it is then hidden from the palette). */
  when?(): boolean;
}

/** A command's behaviour, as a module declares it; the catalog gives its title and category. */
export type CommandHandler = Pick<Command, "run" | "when">;

/** Handlers by command id. */
export type CommandHandlers = Record<string, CommandHandler>;

export interface CommandRegistry {
  /** Adds `command`; throws when its id is taken. Returns the function that removes it. */
  register(command: Command): () => void;
  get(id: string): Command | undefined;
  /** Every registered command, in registration order. */
  list(): Command[];
  enabled(id: string): boolean;
  /** Runs `id` if it exists and is enabled; true when it ran without throwing. */
  run(id: string, source: CommandSource): Promise<boolean>;
  /** Ids run in this session, most recent first, each once. */
  recent(): string[];
}

type Log = (name: string, fields?: EventFields, level?: "info" | "warn" | "error") => unknown;

const MAX_RECENT = 20;

export function createCommandRegistry(log: Log = logEvent): CommandRegistry {
  const commands = new Map<string, Command>();
  let recent: string[] = [];

  const registry: CommandRegistry = {
    register(command) {
      if (commands.has(command.id)) throw new Error(`command already registered: ${command.id}`);
      commands.set(command.id, command);
      return () => {
        if (commands.get(command.id) === command) commands.delete(command.id);
      };
    },
    get: (id) => commands.get(id),
    list: () => [...commands.values()],
    enabled(id) {
      const command = commands.get(id);
      if (!command) return false;
      try {
        return command.when?.() ?? true;
      } catch {
        return false;
      }
    },
    async run(id, source) {
      const command = commands.get(id);
      if (!command || !registry.enabled(id)) return false;
      recent = [id, ...recent.filter((other) => other !== id)].slice(0, MAX_RECENT);
      void log("command.run", { id, source });
      try {
        await command.run(source);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void log("command.error", { id, message }, "error");
        return false;
      }
    },
    recent: () => [...recent],
  };
  return registry;
}
