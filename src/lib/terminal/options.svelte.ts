// The terminal's options (m1-terminal-panel CR-002, THINK r5 6): follows the terminal.colorText
// setting, connected by the app root (App.svelte) like the outline's.
export const COLOR_TEXT_SETTING = "terminal.colorText";

export const terminalOptions = $state({ colorText: true });

export function setColorText(value: unknown): void {
  terminalOptions.colorText = value !== false;
}
