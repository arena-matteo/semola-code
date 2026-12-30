// The autocomplete's settings (m1-autocomplete-basic, THINK decision 5): read at every request, so a
// change holds at once, also for the open documents. Connected by the app root (App.svelte).
export const AUTOCOMPLETE_SETTING = "editor.autocomplete";
export const LEARNED_SETTING = "editor.learnedSuggestions";

/** The value of a setting for a language. */
export type ReadSetting = (key: string, language: string) => unknown;

let read: ReadSetting | null = null;

/** Sets where the settings are read; without it (tests, before the start) both are on. */
export function setCompletionSettings(from: ReadSetting | null): void {
  read = from;
}

/** Whether the language's documents have suggestions at all. */
export const suggestionsOn = (language: string) => read?.(AUTOCOMPLETE_SETTING, language) !== false;

/** Whether the learned words are among them. */
export const learnedOn = (language: string) => read?.(LEARNED_SETTING, language) !== false;
