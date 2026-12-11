// UI catalogs (m1-i18n-foundation, ED-15). Each module declares its texts in its own
// locales/<locale>.json, as a contribution (A4, src/lib/contributions); the shell installs the
// merged catalogs at start with setCatalogs.
export const LOCALES = ["en", "it"] as const;
export type Locale = (typeof LOCALES)[number];
export type MessageKey = string;

const catalogs: Record<Locale, Record<string, string>> = { en: {}, it: {} };

/** Every message, per locale; filled by setCatalogs. */
export const CATALOGS: Readonly<Record<Locale, Readonly<Record<string, string>>>> = catalogs;

/** Contribution point: replaces each locale's messages in place. */
export function setCatalogs(
  messages: Readonly<Record<Locale, Readonly<Record<string, string>>>>,
): void {
  for (const locale of LOCALES) {
    const catalog = catalogs[locale];
    for (const key of Object.keys(catalog)) delete catalog[key];
    Object.assign(catalog, messages[locale]);
  }
}
