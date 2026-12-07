// The current UI locale as Svelte 5 reactive state: templates that call t() read it, so they
// update when it changes. Only src/lib/i18n/index.ts writes it.
import type { Locale } from "./locales";

let locale = $state<Locale>("en");

export function currentLocale(): Locale {
  return locale;
}

export function setCurrentLocale(next: Locale): void {
  locale = next;
}
