// Tabs (m1-tabs-documents, THINK decision 6): close, move between and keep editors. Declared by
// the editor feature since feature-views (THINK decision 2): the shell passes its context, which
// has what TabContext asks for.
import { get } from "svelte/store";
import type { CommandHandlers } from "../commands/registry";
import type { DocumentsStore, TabKey } from "./documents";

/** What the tab commands need from the workbench. */
export interface TabContext {
  documents: DocumentsStore;
  editor(): { focus(): void } | null;
  /** Hands the batched edits to the activity log before a close. */
  flushEdits(): void;
}

export function createTabActions(ctx: TabContext) {
  const documents = ctx.documents;
  const activeKey = () => get(documents).active;
  const tabCount = () => get(documents).tabs.length;

  function activate(key: TabKey) {
    documents.activate(key);
    if (typeof key === "number") ctx.editor()?.focus();
  }

  /** Runs a close and gives the focus to the document that is now shown. */
  async function closing(run: () => Promise<unknown>) {
    ctx.flushEdits();
    await run();
    if (documents.current()) ctx.editor()?.focus();
  }

  const closeTab = (key: TabKey) => closing(() => documents.close(key));
  const closeOthers = (key: TabKey) => closing(() => documents.closeOthers(key));
  const closeAll = () => closing(() => documents.closeAll());

  function step(delta: -1 | 1) {
    if (delta === 1) documents.next();
    else documents.previous();
    if (documents.current()) ctx.editor()?.focus();
  }

  return { activeKey, tabCount, activate, closeTab, closeOthers, closeAll, step };
}

export function tabCommands(
  ctx: TabContext,
  tabs: ReturnType<typeof createTabActions>,
): CommandHandlers {
  const { activeKey, tabCount } = tabs;
  const documents = ctx.documents;
  return {
    "workbench.action.closeActiveEditor": {
      run: () => activeKey() !== null && tabs.closeTab(activeKey()!),
      when: () => activeKey() !== null,
    },
    "workbench.action.closeOtherEditors": {
      run: () => tabs.closeOthers(activeKey()!),
      when: () => activeKey() !== null && tabCount() > 1,
    },
    "workbench.action.closeAllEditors": { run: () => tabs.closeAll(), when: () => tabCount() > 0 },
    "workbench.action.nextEditor": { run: () => tabs.step(1), when: () => tabCount() > 1 },
    "workbench.action.previousEditor": { run: () => tabs.step(-1), when: () => tabCount() > 1 },
    "workbench.action.moveEditorLeft": {
      run: () => documents.moveBy(activeKey()!, -1),
      when: () => activeKey() !== null && tabCount() > 1,
    },
    "workbench.action.moveEditorRight": {
      run: () => documents.moveBy(activeKey()!, 1),
      when: () => activeKey() !== null && tabCount() > 1,
    },
    "workbench.action.keepEditor": {
      run: () => documents.pin(documents.current()!.id),
      when: () => documents.current()?.preview === true,
    },
  };
}
