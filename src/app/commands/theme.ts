// Color Theme… (m1-themes, THINK decision 5): the families (bundled, then the user's), the
// current one active; moving through the list previews a family; Enter saves `ui.theme` to the
// user settings; Esc or a click outside restores the theme. Light or dark keeps following
// `ui.colorScheme` and the OS.
import { t } from "../../lib/i18n";
import { activeSettingsStore } from "../../lib/settings/app";
import type { SettingOption } from "../../lib/settings/form";
import type { ThemeFamily } from "../style/bundled-themes";
import { THEME_SETTING, type SchemeController } from "../style/scheme";
import type { QuickPickItem } from "../QuickPick.svelte";
import { hasEditor, type Handlers, type WorkbenchContext } from "./context";

/** A family's name: translated for bundled families, from its themes' names for the user's. */
export function familyLabel(family: ThemeFamily): string {
  if (!family.user) return t(`theme.family.${family.id}`);
  const name = (family.variants.light ?? family.variants.dark)?.name ?? family.id;
  const variant = /\s(?:light|dark)$/i.exec(name);
  return (variant ? name.slice(0, variant.index).trimEnd() : name) || family.id;
}

export function themeItems(families: readonly ThemeFamily[]): QuickPickItem[] {
  return families.map((family) => {
    const only = family.variants.light ? (family.variants.dark ? null : "light") : "dark";
    const notes = [
      ...(family.user ? [t("theme.user")] : []),
      ...(only ? [t(`theme.only.${only}`)] : []),
    ];
    return {
      id: family.id,
      label: familyLabel(family),
      ...(notes.length > 0 ? { description: notes.join(" · ") } : {}),
    };
  });
}

/** The families as the drop-down of `ui.theme` in the Settings tab lists them. */
export function themeChoices(families: readonly ThemeFamily[]): SettingOption[] {
  return themeItems(families).map(({ id, label, description }) => ({
    value: id,
    label: description ? `${label} (${description})` : label,
  }));
}

export function createSelectTheme(
  ctx: WorkbenchContext,
  controller: () => SchemeController | null,
  /** Reads the user's themes again before listing (m1-themes S4); none by default. */
  reloadUserThemes: () => Promise<void> = async () => undefined,
) {
  return async function selectTheme() {
    const themes = controller();
    if (!themes) return;
    await reloadUserThemes();
    const before = themes.family();
    const picked = await ctx.quickPick(
      t("theme.pick.title"),
      themeItems(themes.families()),
      before,
      (id) => themes.preview(id),
    );
    ctx.closePick();
    if (picked === null) {
      themes.preview(null);
      ctx.log("theme.pick", { family: before, outcome: "cancelled" });
      if (hasEditor(ctx)) ctx.editor()?.focus();
      return;
    }
    // The family first, then the preview ends: the theme does not flash back.
    themes.setFamily(picked);
    themes.preview(null);
    const store = ctx.settings() ?? activeSettingsStore();
    let outcome = "saved";
    try {
      await store?.update(THEME_SETTING, picked);
    } catch {
      outcome = "failed";
      ctx.say(t("theme.saveFailed"), true);
    }
    ctx.log("theme.pick", { family: picked, outcome });
    if (hasEditor(ctx)) ctx.editor()?.focus();
  };
}

export function themeCommands(ctx: WorkbenchContext, selectTheme: () => Promise<void>): Handlers {
  return {
    "workbench.action.selectTheme": {
      run: () => selectTheme(),
      when: () => !ctx.pickOpen(),
    },
  };
}
