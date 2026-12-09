// What the explorer shows (m1-explorer-multiroot): follows the explorer.showHiddenFiles setting,
// connected by the app root (App.svelte) like the scheme and the language.
export const explorerOptions = $state({ showHidden: true });

export function setShowHidden(value: unknown): void {
  explorerOptions.showHidden = value !== false;
}
