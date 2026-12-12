// Language detection's memory (m1-language-registry, THINK decision 7): the command that clears
// the user's corrections, per language or all, after a confirmation.
import { t } from "../../lib/i18n";
import type { LanguageLearning } from "../../lib/languages";
import type { LanguageInfo } from "../../lib/languages";
import { hasEditor, type Handlers, type WorkbenchContext } from "./context";

const ALL = "*all*";

export function createClearLearning(
  ctx: WorkbenchContext,
  learning: LanguageLearning,
  languageById: (id: string) => LanguageInfo | undefined,
) {
  const nameOf = (id: string) => languageById(id)?.name ?? id;
  const corrections = (count: number) =>
    count === 1 ? t("learning.pick.countOne") : t("learning.pick.count", { count: String(count) });

  return async function clearLearning() {
    await learning.load();
    const counts = learning.counts();
    if (counts.length === 0) {
      ctx.say(t("learning.empty"));
      return;
    }
    const total = counts.reduce((n, c) => n + c.corrections, 0);
    const items = [
      ...counts
        .map((c) => ({
          id: c.language,
          label: nameOf(c.language),
          description: corrections(c.corrections),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      {
        id: ALL,
        label: t("learning.pick.all"),
        description: corrections(total),
      },
    ];
    const picked = await ctx.quickPick(t("learning.pick.title"), items);
    if (picked === null) {
      ctx.closePick();
      ctx.editor()?.focus();
      return;
    }
    const title =
      picked === ALL
        ? t("learning.confirm.titleAll")
        : t("learning.confirm.title", { language: nameOf(picked) });
    const answer = await ctx.quickPick(title, [
      { id: "cancel", label: t("learning.confirm.cancel") },
      { id: "clear", label: t("learning.confirm.clear") },
    ]);
    ctx.closePick();
    if (answer === "clear") {
      await learning.clear(picked === ALL ? null : picked);
      ctx.say(
        t("learning.cleared", {
          language: picked === ALL ? t("learning.pick.all") : nameOf(picked),
        }),
      );
    }
    ctx.editor()?.focus();
  };
}

export function languageCommands(
  ctx: WorkbenchContext,
  clearLearning: () => Promise<void>,
  changeLanguageMode: () => Promise<void>,
): Handlers {
  return {
    "workbench.action.editor.changeLanguageMode": {
      run: () => changeLanguageMode(),
      when: () => hasEditor(ctx) && !ctx.pickOpen(),
    },
    "workbench.action.clearLanguageLearning": {
      run: () => clearLearning(),
      when: () => !ctx.pickOpen(),
    },
  };
}
