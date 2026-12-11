// The shell's questions where the OS cannot ask them (xdg-portal-dialogs, THINK decisions 3 and
// 6-8). Before each question Rust is asked again (`question_support`): when the OS can ask now
// (zenity installed meanwhile), its question is used. Otherwise, while the setting
// `zenity.prompt` is "ask", the install question comes first: the command to copy (or a generic
// sentence), Check again, No (the setting becomes "declined", logged) or later (Esc); then the
// question is asked inside the app. Every answer to the install question is logged.
import type { QuestionSupport } from "../lib/ipc/types";

export const ZENITY_SETTING = "zenity.prompt";

/** How the install question ended. */
export type InstallOutcome = "installed" | "declined" | "later";

/** What the install question's buttons do; the view calls them. */
export interface InstallActions {
  /** The command for this system, or null: the view shows the generic sentence. */
  command: string | null;
  copy(): Promise<void>;
  /** True when the OS can ask now; the view then closes with "installed". */
  check(): Promise<boolean>;
}

export interface QuestionDeps {
  support(): Promise<QuestionSupport>;
  /** The current value of the setting, "ask" when unknown. */
  setting(): unknown;
  /** Saves the setting in the user's settings. */
  decline(): Promise<void>;
  copy(text: string): Promise<void>;
  log(name: string, fields: Record<string, unknown>): void;
  /** Shows the install question; resolves when it closes. */
  showInstall(actions: InstallActions): Promise<InstallOutcome>;
}

/**
 * Runs before an in-app question: true when the OS's question should be used instead (it can ask
 * now), false when the question is asked inside the app.
 */
export function createNativeCheck(deps: QuestionDeps): () => Promise<boolean> {
  const event = (choice: string) => deps.log("dialog.zenityPrompt", { choice });
  return async () => {
    const support = await deps
      .support()
      .catch((): QuestionSupport => ({ native: false, installCommand: null }));
    if (support.native) return true;
    if (deps.setting() === "declined") return false;
    const outcome = await deps.showInstall({
      command: support.installCommand,
      async copy() {
        if (support.installCommand) await deps.copy(support.installCommand);
        event("copied");
      },
      async check() {
        const now = await deps.support().catch(() => ({ native: false }));
        event(now.native ? "installed" : "checked");
        return now.native;
      },
    });
    if (outcome === "declined") {
      event("declined");
      await deps.decline().catch(() => undefined);
    } else if (outcome === "later") {
      event("later");
    }
    return outcome === "installed";
  };
}
