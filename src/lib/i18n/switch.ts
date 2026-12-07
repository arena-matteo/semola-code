// Status-bar language switch (m1-i18n-foundation, owner decision): changes the UI language at
// once and stores it as `ui.locale` in settings.json, keeping every other key. settings.json is
// read first and written only if it holds a JSON object, so a broken file is never overwritten;
// the language still changes for this session when saving fails.
import { describeIpcError, readSettings, writeSettings } from "../ipc/app";
import type { Settings } from "../ipc/types";
import { setCurrentLocale } from "./state.svelte";
import { LOCALE_SETTING, activeLocaleController, getLocale, t, type Locale } from "./index";

export interface SwitchDeps {
  read: () => Promise<Settings>;
  write: (json: Settings) => Promise<void>;
}

const realDeps: SwitchDeps = { read: () => readSettings(), write: (json) => writeSettings(json) };

/** The language the switch moves to from `current`. */
export function otherLocale(current: Locale): Locale {
  return current === "it" ? "en" : "it";
}

/** Switches to the other language and saves it; resolves to an error message, or null. */
export async function switchLocale(deps: SwitchDeps = realDeps): Promise<string | null> {
  const next = otherLocale(getLocale());
  const controller = activeLocaleController();
  if (controller) controller.setSetting(next);
  else setCurrentLocale(next);
  try {
    const settings: unknown = await deps.read();
    if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
      return t("status.locale.error", { error: t("status.locale.notObject") });
    }
    await deps.write({ ...(settings as Settings), [LOCALE_SETTING]: next });
    return null;
  } catch (error) {
    return t("status.locale.error", { error: describeIpcError(error) });
  }
}
