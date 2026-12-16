// Encoding and line breaks (m1-encoding-eol, THINK decision 6): reopen or save with an encoding,
// and the line breaks of the next save.
import { t } from "../../lib/i18n";
import { isUntitled } from "../../lib/editor/documents";
import {
  EOLS,
  encodingChoices,
  encodingLabel,
  type EncodingChoice,
} from "../../lib/editor/encodings";
import { describeIpcError } from "../../lib/ipc/app";
import type { Encoding, Eol } from "../../lib/ipc/types";
import type { QuickPickItem } from "../QuickPick.svelte";
import type { Handlers, WorkbenchContext } from "./context";

const choiceId = (c: EncodingChoice) => `${c.encoding}${c.bom ? "+bom" : ""}`;

export function createEncodingActions(ctx: WorkbenchContext) {
  const documents = ctx.documents;

  /** Change File Encoding: Reopen or Save with Encoding, then the encoding. */
  async function changeEncoding() {
    const doc = documents.current();
    if (!doc) return;
    const actions: QuickPickItem[] = [];
    // An untitled document has no file to read again (m1-untitled-files).
    if (!isUntitled(doc)) {
      actions.push({
        id: "reopen",
        label: t("encoding.pick.reopen"),
        description: t("encoding.pick.reopenDetail"),
      });
    }
    if (!doc.readOnly) {
      actions.push({
        id: "save",
        label: t("encoding.pick.save"),
        description: t("encoding.pick.saveDetail"),
      });
    }
    const action = await ctx.quickPick(t("encoding.pick.action"), actions, actions[0]?.id);
    if (action !== "reopen" && action !== "save") return ctx.closePick();
    let names: Encoding[];
    try {
      names = await ctx.encodings();
    } catch (reason) {
      ctx.closePick();
      ctx.say(describeIpcError(reason), true);
      return;
    }
    const current = { encoding: doc.encoding, bom: doc.bom };
    const choices = encodingChoices(names, action, current);
    const items = choices.map((c) => ({
      id: choiceId(c),
      label: c.bom ? t("encoding.withBom", { name: c.encoding }) : c.encoding,
      description: [
        encodingLabel(c.encoding),
        c.encoding === doc.encoding && (action === "reopen" || c.bom === doc.bom)
          ? t("encoding.pick.current")
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    }));
    const activeId = choiceId(action === "reopen" ? { ...current, bom: false } : current);
    const picked = await ctx.quickPick(
      t(action === "reopen" ? "encoding.pick.reopenTitle" : "encoding.pick.saveTitle"),
      items,
      activeId,
    );
    ctx.closePick();
    const choice = choices.find((c) => choiceId(c) === picked);
    if (!choice) return;
    ctx.flushEdits();
    if (action === "reopen") {
      await documents.reopenWithEncoding(doc.id, choice.encoding);
    } else {
      // The editor's latest text is the document's (reported on every change).
      await documents.saveWithEncoding(doc.id, choice.encoding, choice.bom);
    }
    ctx.editor()?.focus();
  }

  /** Change End of Line Sequence: LF, CRLF or CR for the next save. */
  async function changeEol() {
    const doc = documents.current();
    if (!doc || doc.readOnly) return;
    const items = EOLS.map((eol) => ({
      id: eol,
      label: t(`eol.${eol}`),
      description: eol === doc.eol ? t("encoding.pick.current") : "",
    }));
    const picked = await ctx.quickPick(t("eol.pick.title"), items, doc.eol);
    ctx.closePick();
    if (picked && (EOLS as readonly string[]).includes(picked)) {
      documents.setEol(doc.id, picked as Eol);
    }
    ctx.editor()?.focus();
  }

  return { changeEncoding, changeEol };
}

export function encodingCommands(
  ctx: WorkbenchContext,
  encoding: ReturnType<typeof createEncodingActions>,
): Handlers {
  const documents = ctx.documents;
  return {
    "workbench.action.editor.changeEncoding": {
      run: () => encoding.changeEncoding(),
      when: () => documents.current() !== null && !ctx.pickOpen(),
    },
    "workbench.action.editor.changeEOL": {
      run: () => encoding.changeEol(),
      when: () => documents.current() !== null && !documents.current()!.readOnly && !ctx.pickOpen(),
    },
  };
}
