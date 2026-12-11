// Indentation (m1-status-bar, THINK decision 3): per document, never makes it modified.
import { t } from "../../lib/i18n";
import { INDENT_SIZES, detectIndentation, type Indentation } from "../../lib/editor/indentation";
import { SAMPLE_CHARS } from "../../lib/editor/large";
import type { Handlers, WorkbenchContext } from "./context";
import { hasEditor } from "./context";

export function createIndentationActions(ctx: WorkbenchContext) {
  const documents = ctx.documents;

  function setIndentation(change: Indentation) {
    const doc = documents.current();
    if (doc) documents.setIndentation(doc.id, change);
  }

  async function pickIndentSize(useTabs: boolean) {
    const doc = documents.current();
    if (!doc) return;
    const items = INDENT_SIZES.map((size) => ({
      id: String(size),
      label: String(size),
      description:
        doc.indentation.useTabs === useTabs && doc.indentation.size === size
          ? t("encoding.pick.current")
          : "",
    }));
    const picked = await ctx.quickPick(
      t("indent.pick.sizeTitle"),
      items,
      String(doc.indentation.size),
    );
    ctx.closePick();
    const size = Number(picked);
    if (picked !== null && (INDENT_SIZES as readonly number[]).includes(size)) {
      setIndentation({ useTabs, size });
    }
    ctx.editor()?.focus();
  }

  function detectIndent() {
    const editor = ctx.editor();
    if (!editor || !documents.current()) return;
    // Large documents: from the first 1 MB only (m1-large-file-mode).
    const sample = documents.current()?.large
      ? editor.view().state.sliceDoc(0, SAMPLE_CHARS)
      : editor.getText();
    setIndentation(detectIndentation(sample));
    editor.focus();
  }

  /** The indentation item's click: the three actions, then what each asks. */
  async function changeIndentation() {
    const doc = documents.current();
    if (!doc) return;
    const items = [
      {
        id: "editor.action.indentUsingSpaces",
        label: t("command.editor.action.indentUsingSpaces"),
        description: t("indent.pick.spacesDetail"),
      },
      {
        id: "editor.action.indentUsingTabs",
        label: t("command.editor.action.indentUsingTabs"),
        description: t("indent.pick.tabsDetail"),
      },
      {
        id: "editor.action.detectIndentation",
        label: t("command.editor.action.detectIndentation"),
        description: t("indent.pick.detectDetail"),
      },
    ];
    const active = doc.indentation.useTabs ? items[1]!.id : items[0]!.id;
    const picked = await ctx.quickPick(t("indent.pick.title"), items, active);
    if (picked === "editor.action.indentUsingSpaces") return pickIndentSize(false);
    if (picked === "editor.action.indentUsingTabs") return pickIndentSize(true);
    ctx.closePick();
    if (picked === "editor.action.detectIndentation") detectIndent();
    else ctx.editor()?.focus();
  }

  return { setIndentation, pickIndentSize, detectIndent, changeIndentation };
}

export function indentationCommands(
  ctx: WorkbenchContext,
  indent: ReturnType<typeof createIndentationActions>,
): Handlers {
  const picking = () => ctx.documents.current() !== null && !ctx.pickOpen();
  return {
    "workbench.action.editor.changeIndentation": {
      run: () => indent.changeIndentation(),
      when: picking,
    },
    "editor.action.indentUsingSpaces": { run: () => indent.pickIndentSize(false), when: picking },
    "editor.action.indentUsingTabs": { run: () => indent.pickIndentSize(true), when: picking },
    "editor.action.detectIndentation": {
      run: () => indent.detectIndent(),
      when: () => hasEditor(ctx),
    },
  };
}
