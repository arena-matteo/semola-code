// The workbench's command handlers, one module per area (A4, THINK decision 5). Each module takes
// the workbench context and returns its handlers; Workbench.svelte builds the context once and
// registers them all.
import type { CommandHandler, CommandHandlers, CommandRegistry } from "../../lib/commands/registry";
import { COMMAND_IDS, COMMANDS } from "../../lib/commands/catalog";
import type { DocumentsStore } from "../../lib/editor/documents";
import type { WorkspaceStore } from "../../lib/workspace/workspace";
import type { ExplorerTree } from "../../lib/explorer/tree";
import type { SettingsStore } from "../../lib/settings/store";
import type { AppInfo, Encoding, LogInfo } from "../../lib/ipc/types";
import type { LogFn } from "../layout/actions";
import type { EditorApi } from "../../lib/editor/CodeEditor.svelte";
import type { QuickPickItem } from "../QuickPick.svelte";

export type Handler = CommandHandler;

export type Handlers = CommandHandlers;

/** What the handlers need from the workbench; getters read its current state. */
export interface WorkbenchContext {
  documents: DocumentsStore;
  workspace: WorkspaceStore;
  tree: ExplorerTree;
  log: LogFn;
  editor(): EditorApi | null;
  info(): AppInfo | null;
  /** The settings store given to the workbench (tests), or null for the app's active one. */
  settings(): SettingsStore | null;
  /** Hands the batched edits to the activity log before a save, close or reload. */
  flushEdits(): void;
  /** A status-bar message; a warning stays until dismissed or replaced. */
  say(text: string, warning?: boolean): void;
  /** A message that stays (a path shown for copying). */
  show(text: string): void;
  /** Shows a quick pick; resolves to the picked id, or null when cancelled. */
  quickPick(
    title: string,
    items: QuickPickItem[],
    activeId?: string,
    /** Told the active row's id as the user moves through the list (a preview). */
    onactive?: (id: string) => void,
  ): Promise<string | null>;
  closePick(): void;
  pickOpen(): boolean;
  logInfo(): LogInfo | null;
  logAccess: {
    openFolder: () => Promise<void>;
    marker: (text: string) => unknown;
    copy: (text: string) => Promise<void>;
  };
  encodings: () => Promise<Encoding[]>;
}

/** The editor is there and shows a document. */
export const hasEditor = (ctx: WorkbenchContext) =>
  ctx.editor() !== null && ctx.documents.current() !== null;

/**
 * Registers the handlers in the catalog's order (the palette's order); every handler must be for
 * a command of the catalog. Returns the function that unregisters them.
 */
export function registerHandlers(
  registry: CommandRegistry,
  areas: readonly Handlers[],
): () => void {
  const all: Handlers = {};
  for (const area of areas) {
    for (const [id, handler] of Object.entries(area)) {
      if (!(id in COMMANDS)) throw new Error(`handler for unknown command: ${id}`);
      if (id in all) throw new Error(`two handlers for command: ${id}`);
      all[id] = handler;
    }
  }
  const stops = COMMAND_IDS.filter((id) => id in all).map((id) =>
    registry.register({ id, ...COMMANDS[id]!, ...all[id]! }),
  );
  return () => stops.forEach((stop) => stop());
}
