// What the explorer shows (m1-explorer-multiroot): follows the explorer.showHiddenFiles setting,
// connected by the app root (App.svelte) like the scheme and the language. With explorer.colorNames
// the names take the color of their icon (m1-file-icons). `icons` counts the changes of
// files.associations, which the icons follow.
export const explorerOptions = $state({ showHidden: true, colorNames: true, icons: 0 });

export function setShowHidden(value: unknown): void {
  explorerOptions.showHidden = value !== false;
}

export const COLOR_NAMES_SETTING = "explorer.colorNames";

export function setColorNames(value: unknown): void {
  explorerOptions.colorNames = value !== false;
}

/** files.associations changed: the icons are chosen again. */
export function refreshIcons(): void {
  explorerOptions.icons++;
}
