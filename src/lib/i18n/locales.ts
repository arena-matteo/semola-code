// The UI catalogs (m1-i18n-foundation): English is the default and the fallback. Each catalog
// is a flat JSON object of key → message, with `{name}` placeholders.
import en from "./locales/en.json";
import it from "./locales/it.json";

export const LOCALES = ["en", "it"] as const;
export type Locale = (typeof LOCALES)[number];
export type MessageKey = keyof typeof en;

export const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = { en, it };
