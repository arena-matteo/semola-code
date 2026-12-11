// The questions the app asks before losing changes (xdg-portal-dialogs, THINK decision 3): Save /
// Don't Save / Cancel when a tab with changes closes. By default Rust shows the OS's question
// (`confirm_save`); where the OS cannot (Linux without zenity), the shell installs its in-app
// question here. A contribution point of the gateway client: features call askSave, not
// confirm_save.
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call } from "./call";
import { confirmSave } from "./files";
import type { DiscardPrompt, QuestionSupport, SaveChoice, SavePrompt } from "./types";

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

/** Whether the OS can ask the questions now, and the command that installs what is missing. */
export function questionSupport(): Promise<QuestionSupport> {
  return call("question_support");
}

/** Rust asks the front end for the close question (where the OS cannot ask it). */
export const CLOSE_REQUESTED = "close-requested";

/** Calls `handler` with the close question's texts each time the window close needs it. */
export function onCloseRequested(handler: (prompt: DiscardPrompt) => void): Promise<UnlistenFn> {
  return listen<DiscardPrompt>(CLOSE_REQUESTED, (event) => handler(event.payload));
}

/** "Discard" in the close question: Rust clears the guard and closes the window. */
export function discardAndClose(): Promise<void> {
  return call("discard_and_close");
}
