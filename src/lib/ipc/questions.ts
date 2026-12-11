// The questions the app asks before losing changes (xdg-portal-dialogs, THINK decision 3): Save /
// Don't Save / Cancel when a tab with changes closes. By default Rust shows the OS's question
// (`confirm_save`); where the OS cannot (Linux without zenity), the shell installs its in-app
// question here. A contribution point of the gateway client: features call askSave, not
// confirm_save.
import { confirmSave } from "./files";
import type { SaveChoice, SavePrompt } from "./types";

export type SaveAsker = (prompt: SavePrompt) => Promise<SaveChoice>;

let saveAsker: SaveAsker | null = null;

/** Asks Save / Don't Save / Cancel; the installed asker, else the OS's question. */
export function askSave(prompt: SavePrompt): Promise<SaveChoice> {
  return saveAsker ? saveAsker(prompt) : confirmSave(prompt);
}

/** Installs the asker (the shell's in-app question), or goes back to the OS's with null. */
export function setSaveAsker(asker: SaveAsker | null): void {
  saveAsker = asker;
}
