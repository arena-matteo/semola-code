// Change Language Mode (m1-language-picker, THINK decisions 1-3, 6-8): pick a language (or Auto
// Detect), then where the choice is remembered: only now (the open document), always for this
// file or for every file with its extension (files.associations, in the workspace file when one
// is open, else in the user settings). A remembered choice that differs from what detection says
// teaches the learning step (owner: "Solo se ricordata"). Logs language.pick without path or text.
import { t } from "../../lib/i18n";
import {
  ASSOCIATIONS_SETTING,
  extensionPattern,
  learningKey,
  matchingPattern,
  toAssociations,
  type Associations,
  type LanguageInfo,
  type LanguageLearning,
} from "../../lib/languages";
import { detectedLanguage, type DocText } from "../../lib/editor/documents";
import { activeSettingsStore } from "../../lib/settings/app";
import type { QuickPickItem } from "../QuickPick.svelte";
import type { WorkbenchContext } from "./context";

export const AUTO_DETECT = "*auto*";
export type PickScope = "now" | "file" | "extension";

export interface LanguageModeDeps {
  learning: LanguageLearning;
  languages: readonly LanguageInfo[];
  languageById: (id: string) => LanguageInfo | undefined;
}

const LEARNING_SAMPLE = 1024 * 1024;
const asString = (text: DocText) =>
  typeof text === "string" ? text.slice(0, LEARNING_SAMPLE) : text.sliceString(0, LEARNING_SAMPLE);

/** The rows of the language pick: Auto Detect, then every language by name. */
export function languageItems(languages: readonly LanguageInfo[]): QuickPickItem[] {
  return [
    { id: AUTO_DETECT, label: t("languageMode.auto"), description: t("languageMode.autoDetail") },
    ...[...languages]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => ({
        id: l.id,
        label: l.name,
        ...(l.extensions.length > 0 ? { description: l.extensions.slice(0, 4).join(" ") } : {}),
      })),
  ];
}

export function createChangeLanguageMode(ctx: WorkbenchContext, deps: LanguageModeDeps) {
  const nameOf = (id: string) => deps.languageById(id)?.name ?? id;
  const known = (id: string) => deps.languageById(id) !== undefined;
  const settings = () => ctx.settings() ?? activeSettingsStore();
  const hasWorkspaceFile = () => ctx.workspace.state().file !== null;

  /** The associations of the layer this command writes: the workspace file's, else the user's. */
  function writableAssociations(): Associations {
    if (hasWorkspaceFile()) {
      const raw = ctx.workspace.state().raw.settings as Record<string, unknown> | undefined;
      return toAssociations(raw?.[ASSOCIATIONS_SETTING]);
    }
    return toAssociations(settings()?.get(ASSOCIATIONS_SETTING));
  }

  /** Why it was not saved: of the workspace file, what the Explorer shows. */
  const notSaved = () =>
    (hasWorkspaceFile() && ctx.workspace.state().error) || t("languageMode.saveFailed");

  /** Writes files.associations to the workspace file or the user settings; false on failure. */
  async function writeAssociations(next: Associations): Promise<boolean> {
    const value = Object.keys(next).length > 0 ? next : undefined;
    if (hasWorkspaceFile()) {
      return (await ctx.workspace.updateSetting(ASSOCIATIONS_SETTING, value)) === "done";
    }
    const store = settings();
    if (!store) return false;
    try {
      await store.update(ASSOCIATIONS_SETTING, value ?? {});
      return true;
    } catch {
      return false;
    }
  }

  function done() {
    ctx.closePick();
    ctx.editor()?.focus();
  }

  async function autoDetect(id: number, path: string, previousBy: string) {
    const own = writableAssociations();
    if (path !== "" && path in own) {
      const rest = Object.fromEntries(Object.entries(own).filter(([key]) => key !== path));
      if (!(await writeAssociations(rest))) {
        ctx.say(notSaved(), true);
        return;
      }
    }
    ctx.documents.setLanguageOverride(id, null);
    const doc = ctx.documents.current();
    const pattern = matchingPattern(path, writableAssociations(), known);
    if (pattern !== null && doc) {
      ctx.say(t("languageMode.ruleStays", { pattern, language: nameOf(doc.language) }));
    }
    ctx.log("language.pick", {
      id: doc?.language ?? null,
      scope: "auto",
      by: previousBy,
    });
  }

  return async function changeLanguageMode() {
    const doc = ctx.documents.current();
    if (!doc) return;
    const picked = await ctx.quickPick(
      t("languageMode.pick.title"),
      languageItems(deps.languages),
      doc.language,
    );
    if (picked === null) return done();
    if (picked === AUTO_DETECT) {
      ctx.closePick();
      await autoDetect(doc.id, doc.path, doc.languageBy);
      ctx.editor()?.focus();
      return;
    }
    if (picked === doc.language && doc.languageBy === "override") return done();

    const pattern = doc.path === "" ? null : extensionPattern(doc.path);
    const scopes: QuickPickItem[] = [
      {
        id: "now",
        label: t("languageMode.scope.now"),
        description: t("languageMode.scope.nowDetail"),
      },
      ...(doc.path === ""
        ? []
        : [
            {
              id: "file",
              label: t("languageMode.scope.file"),
              description: t("languageMode.scope.fileDetail"),
            },
          ]),
      ...(pattern === null
        ? []
        : [
            {
              id: "extension",
              label: t("languageMode.scope.extension", { pattern }),
              description: t("languageMode.scope.extensionDetail"),
            },
          ]),
    ];
    const scope = (await ctx.quickPick(
      t("languageMode.scope.title", { language: nameOf(picked) }),
      scopes,
      "now",
    )) as PickScope | null;
    ctx.closePick();
    if (scope === null) {
      ctx.editor()?.focus();
      return;
    }
    const previousBy = doc.languageBy;
    if (scope === "now") {
      ctx.documents.setLanguageOverride(doc.id, picked);
    } else {
      const key = scope === "file" ? doc.path : pattern!;
      if (!(await writeAssociations({ ...writableAssociations(), [key]: picked }))) {
        ctx.say(notSaved(), true);
        ctx.editor()?.focus();
        return;
      }
      ctx.documents.setLanguageOverride(doc.id, null);
      // The associations' holder follows the settings store; the document follows the setting.
      const text = ctx.documents.latestText(doc.id) ?? "";
      const detected = detectedLanguage(doc.path, text);
      if (detected !== picked) {
        const sample = asString(text);
        await deps.learning.recordCorrection(
          learningKey(doc.path, sample),
          detected,
          picked,
          sample,
        );
      }
    }
    ctx.log("language.pick", { id: picked, scope, by: previousBy });
    ctx.editor()?.focus();
  };
}
