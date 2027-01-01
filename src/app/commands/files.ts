// File commands: open, save, save as (m1-editor-core); a saved settings.json or workspace file
// applies at once.
import { tick } from "svelte";
import { isUntitled } from "../../lib/editor/documents";
import type { CommandSource } from "../../lib/commands/registry";
import { activeSettingsStore } from "../../lib/settings/app";
import { isSettingsFile, settingsFilePath } from "../../lib/settings/file";
import { writeSettings } from "../../lib/ipc/app";
import { isWorkspaceFile } from "../../lib/workspace/workspace";
import type { Handlers, WorkbenchContext } from "./context";

/** The save-format suggestion (m1-suggest-save-format): told of each save, asked for Save As. */
export interface SaveFormatHooks {
  saved(id: number): void;
  suggestionFor(id: number): { name: string } | null;
}

export function createFileActions(ctx: WorkbenchContext, saveFormat?: SaveFormatHooks) {
  const isSettingsPath = (path: string) => {
    const info = ctx.info();
    return info !== null && isSettingsFile(path, info.dataDir, info.os === "windows");
  };

  /** Opens settings.json in the editor, creating it as {} when it does not exist yet. */
  async function openSettingsFile() {
    const info = ctx.info();
    if (!info) return;
    const path = settingsFilePath(info.dataDir);
    if ((await ctx.documents.openPath(path, { create: () => writeSettings({}) })) === "opened") {
      ctx.editor()?.focus();
    }
  }

  /** New Untitled File (m1-untitled-files): a tab without a file, ready to type in. */
  async function newUntitledFile(source: CommandSource) {
    ctx.documents.newUntitled();
    ctx.log("file.new", { source });
    await tick(); // the editor shows the new document
    ctx.editor()?.focus();
  }

  async function openFile() {
    if ((await ctx.documents.open()) === "opened") ctx.editor()?.focus();
  }

  const canSave = () =>
    ctx.editor() !== null && ctx.documents.current() !== null && !ctx.documents.current()!.readOnly;

  async function saveFile(action: "save" | "saveAs") {
    ctx.flushEdits();
    const editor = ctx.editor();
    const documents = ctx.documents;
    if (!editor || !documents.current()) return;
    const text = documents.current()?.large ? editor.getDoc() : editor.getText();
    const id = documents.current()!.id;
    // The store proposes an untitled document's name, and the user has just typed the one it got:
    // no suggestion before or after its first save.
    const untitled = isUntitled(documents.current()!);
    const outcome = await (action === "save"
      ? documents.save(text)
      : documents.saveAs(text, untitled ? null : saveFormat?.suggestionFor(id)?.name));
    if (outcome === "saved" && action === "save" && !untitled) saveFormat?.saved(id);
    // A hand edit of settings.json applies at once (and updates the warning).
    const path = documents.current()?.path ?? "";
    if (outcome === "saved" && isSettingsPath(path)) {
      (ctx.settings() ?? activeSettingsStore())?.load().catch(() => undefined);
    }
    ctx.editor()?.focus();
  }

  /** The Explorer shows why it is refused, and may not be on the screen. */
  async function readAgain(path: string) {
    const { workspace } = ctx;
    if (!(await workspace.reloadIfOpen(path))) return;
    const { error } = workspace.state();
    if (error) ctx.say(error, true);
  }

  // A hand edit of the open workspace file applies at once (m1-explorer-multiroot).
  ctx.documents.setOnSaved((path) => {
    if (isWorkspaceFile(path)) void readAgain(path);
  });

  return { openSettingsFile, newUntitledFile, openFile, canSave, saveFile };
}

export type FileActions = ReturnType<typeof createFileActions>;

export function fileCommands(files: FileActions): Handlers {
  return {
    "workbench.action.files.newUntitledFile": { run: (source) => files.newUntitledFile(source) },
    "workbench.action.files.openFile": { run: () => files.openFile() },
    "workbench.action.files.save": { run: () => files.saveFile("save"), when: files.canSave },
    "workbench.action.files.saveAs": { run: () => files.saveFile("saveAs"), when: files.canSave },
  };
}
