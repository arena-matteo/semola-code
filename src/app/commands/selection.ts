// Cursor and selection: Go to Line/Column (m1-status-bar, THINK decision 4) and multi-cursor
// (m1-editing-essentials, THINK decision 5).
import type { EditorView } from "@codemirror/view";
import {
  addSelectionToNextFindMatch,
  insertCursor,
  selectHighlights,
} from "../../lib/editor/multicursor";
import type { Handlers, WorkbenchContext } from "./context";
import { hasEditor } from "./context";

/** Runs an editor command on the active view and gives the editor the focus back. */
export function withView(ctx: WorkbenchContext, run: (view: EditorView) => boolean) {
  const view = ctx.editor()?.view() ?? null;
  if (!view) return;
  run(view);
  view.focus();
}

export function selectionCommands(
  ctx: WorkbenchContext,
  goto: { open(): void; isOpen(): boolean },
): Handlers {
  const editing = () => hasEditor(ctx);
  return {
    "workbench.action.gotoLine": {
      run: () => goto.open(),
      when: () => editing() && !goto.isOpen(),
    },
    "editor.action.insertCursorAbove": {
      run: () => withView(ctx, (view) => insertCursor(view, false)),
      when: editing,
    },
    "editor.action.insertCursorBelow": {
      run: () => withView(ctx, (view) => insertCursor(view, true)),
      when: editing,
    },
    "editor.action.addSelectionToNextFindMatch": {
      run: () => withView(ctx, addSelectionToNextFindMatch),
      when: editing,
    },
    "editor.action.selectHighlights": {
      run: () => withView(ctx, selectHighlights),
      when: editing,
    },
  };
}
