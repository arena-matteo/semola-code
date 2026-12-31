// The context menu of the editor's text (m1-text-conversions, THINK decision 12): the clipboard,
// Select All and the Convert commands. The clipboard goes through the browser's own copy and cut,
// which CodeMirror handles as from the keyboard, and else through the clipboard API.
import { selectAll } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { t } from "../../lib/i18n";
import type { CommandRegistry } from "../../lib/commands/registry";
import type { MenuItem } from "../../lib/ui/ContextMenu.svelte";
import { CONVERT_COMMANDS, type ConvertId } from "./convert";
import type { WorkbenchContext } from "./context";

function selectedText(view: EditorView): string {
  const { state } = view;
  const ranges = state.selection.ranges.filter((range) => !range.empty);
  return ranges.map(({ from, to }) => state.sliceDoc(from, to)).join(state.lineBreak);
}

export function editorMenuItems(
  ctx: WorkbenchContext,
  commands: Pick<CommandRegistry, "run" | "enabled">,
  mac: boolean,
): MenuItem[] {
  const view = ctx.editor()?.view();
  const doc = ctx.documents.current();
  if (!view || !doc) return [];
  const locked = view.state.readOnly;
  const nothing = view.state.selection.ranges.every((range) => range.empty);
  const refused = (key: string) =>
    ctx.say(t("editor.menu.refused", { keys: mac ? `⌘${key}` : `Ctrl+${key}` }), true);

  async function copy(cut: boolean) {
    if (ctx.documents.current()?.id !== doc!.id) return;
    view!.focus();
    if (document.execCommand?.(cut ? "cut" : "copy")) return;
    const { state } = view!;
    try {
      await navigator.clipboard.writeText(selectedText(view!));
    } catch {
      return refused(cut ? "X" : "C");
    }
    // Only what was copied is taken away.
    if (cut && view!.state === state) {
      view!.dispatch(state.replaceSelection(""), { userEvent: "delete.cut" });
    }
  }

  async function paste() {
    view!.focus();
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return refused("V");
    }
    // The question of the system may have stayed open while another tab was chosen.
    if (ctx.documents.current()?.id !== doc!.id || view!.state.readOnly) return;
    // Nothing to paste, for example an image: the selection stays.
    if (text === "") return;
    // CodeMirror's own paste: one line for each cursor, whole lines above the current one.
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const getData = (type: string) => (type === "text/plain" ? text : "");
    Object.defineProperty(event, "clipboardData", { value: { getData } });
    view!.contentDOM.dispatchEvent(event);
  }

  return [
    {
      id: "cut",
      label: t("editor.menu.cut"),
      disabled: locked || nothing,
      run: () => void copy(true),
    },
    { id: "copy", label: t("editor.menu.copy"), disabled: nothing, run: () => void copy(false) },
    { id: "paste", label: t("editor.menu.paste"), disabled: locked, run: () => void paste() },
    { id: "selectAll", label: t("editor.menu.selectAll"), run: () => void selectAll(view) },
    ...(Object.keys(CONVERT_COMMANDS) as ConvertId[]).map((id) => ({
      id,
      label: t(`command.${id}`),
      disabled: !commands.enabled(id),
      run: () => void commands.run(id, "button"),
    })),
  ];
}
