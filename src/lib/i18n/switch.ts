// Status-bar language switch (m1-i18n-foundation, owner decision): changes the UI language at
// once and stores it as `ui.locale` in settings.json, keeping every other key. Since
// m1-settings-layering it saves through the settings store, which reads settings.json first and
// writes it only if it holds a JSON object, so a broken file is never overwritten; the language
// still changes for this session when saving fails.
import { describeIpcError } from "../ipc/app";
import { activeSettingsStore, realSettingsIo } from "../settings/app";
import { SettingsWriteError, createSettingsStore, type SettingsStore } from "../settings/store";
import { setCurrentLocale } from "./state.svelte";
import { LOCALE_SETTING, activeLocaleController, getLocale, t, type Locale } from "./index";

/** The language the switch moves to from `current`. */
export function otherLocale(current: Locale): Locale {
  return current === "it" ? "en" : "it";
}

/** Switches to the other language and saves it; resolves to an error message, or null. */
export async function switchLocale(
  store: SettingsStore = activeSettingsStore() ?? createSettingsStore(realSettingsIo),
): Promise<string | null> {
  const next = otherLocale(getLocale());
  const controller = activeLocaleController();
  if (controller) controller.setSetting(next);
  else setCurrentLocale(next);
  try {
    await store.update(LOCALE_SETTING, next);
    return null;
  } catch (error) {
    const detail =
      error instanceof SettingsWriteError && error.reason === "notObject"
        ? t("status.locale.notObject")
        : describeIpcError(error instanceof SettingsWriteError ? error.cause : error);
    return t("status.locale.error", { error: detail });
  }
}
