// UI translation (m1-i18n-foundation, ED-15). Catalogs: src/lib/i18n/locales/<locale>.json.
// Every user-facing string goes through t(), in .svelte files (checked by a test) and in
// TypeScript modules alike. The current locale is reactive state, so the UI follows a change
// live. The `ui.locale` setting ("system" | "en" | "it", default "system") chooses it; "system"
// takes the first of the OS languages that has a catalog, else English, and follows changes.
import { logEvent, type EventFields } from "../log";
import { CATALOGS, LOCALES, type Locale, type MessageKey } from "./locales";
import { currentLocale, setCurrentLocale } from "./state.svelte";

export { CATALOGS, LOCALES, type Locale, type MessageKey };
export type MessageParams = Record<string, string | number>;

/**
 * The message for `key` in the current locale, else in English, else the key itself, with
 * `{name}` placeholders filled from `params` (unknown placeholders stay as they are).
 */
export function t(key: MessageKey | (string & {}), params?: MessageParams): string {
  const template = CATALOGS[currentLocale()][key] ?? CATALOGS.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}

export function getLocale(): Locale {
  return currentLocale();
}

/** Key in settings.json. */
export const LOCALE_SETTING = "ui.locale";
export type LocaleSetting = "system" | Locale;
export type LocaleSource = "system" | "setting";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** A valid setting value, or "system" for anything else (absent, wrong type, unknown word). */
export function parseLocaleSetting(value: unknown): LocaleSetting {
  return isLocale(value) ? value : "system";
}

/** The first language tag (e.g. "it-IT") whose primary subtag has a catalog, else English. */
export function systemLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const primary = tag.toLowerCase().split(/[-_]/)[0];
    if (isLocale(primary)) return primary;
  }
  return "en";
}

export function resolveLocale(setting: LocaleSetting, languages: readonly string[]): Locale {
  return setting === "system" ? systemLocale(languages) : setting;
}

let active: LocaleController | null = null;

/** The controller the app started (App.svelte), used by the status-bar switch; null in tests. */
export function activeLocaleController(): LocaleController | null {
  return active;
}

export interface LocaleController {
  /** Applies a new value of the `ui.locale` setting. */
  setSetting(value: unknown): void;
  current(): { locale: Locale; source: LocaleSource };
  dispose(): void;
}

type LanguageTarget = Pick<Window, "addEventListener" | "removeEventListener">;

/**
 * Applies the locale now (setting "system" until `setSetting` is called) and again whenever the
 * setting or, under "system", the OS languages change (`languagechange`). Each change sets the
 * reactive locale and `lang` on `root`, and is logged once as `ui.locale {locale, source}`.
 */
export function createLocaleController(
  options: {
    root?: HTMLElement;
    languages?: () => readonly string[];
    target?: LanguageTarget | null;
    log?: (name: string, fields?: EventFields) => unknown;
  } = {},
): LocaleController {
  const root = options.root ?? document.documentElement;
  const languages =
    options.languages ??
    (() => (typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language])));
  const target =
    options.target === undefined ? (typeof window === "undefined" ? null : window) : options.target;
  const log = options.log ?? logEvent;
  let setting: LocaleSetting = "system";
  let state: { locale: Locale; source: LocaleSource } | null = null;

  const update = () => {
    const source: LocaleSource = setting === "system" ? "system" : "setting";
    const locale = resolveLocale(setting, languages());
    if (state && state.locale === locale && state.source === source) return;
    state = { locale, source };
    setCurrentLocale(locale);
    root.lang = locale;
    log("ui.locale", { locale, source });
  };
  const onLanguageChange = () => {
    if (setting === "system") update();
  };

  target?.addEventListener("languagechange", onLanguageChange);
  update();

  const controller: LocaleController = {
    setSetting(value) {
      setting = parseLocaleSetting(value);
      update();
    },
    current: () => state!,
    dispose: () => {
      target?.removeEventListener("languagechange", onLanguageChange);
      if (active === controller) active = null;
    },
  };
  active = controller;
  return controller;
}
