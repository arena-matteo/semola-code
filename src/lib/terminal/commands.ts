// The terminal's commands (m1-terminal-panel, THINK decision 3), declared by the feature: the
// shell passes a context with the panel and the mounted view.
import type { CommandHandlers, CommandSource } from "../commands/registry";

/** What the commands need from the view. */
export interface TerminalViewApi {
  focus(): void;
  clear(): void;
  kill(): Promise<void>;
  hasFocus(): boolean;
  openFind(): void;
}

export interface TerminalContext {
  /** The panel is shown with the Terminal tab. */
  terminalShown(): boolean;
  /** Shows the panel on the Terminal tab (starting the terminal the first time) and focuses it. */
  showTerminal(): void;
  hidePanel(): void;
  /** The mounted view, once the terminal was opened. */
  terminal(): TerminalViewApi | null;
}

export function terminalCommands(ctx: TerminalContext): CommandHandlers {
  const exists = () => ctx.terminal() !== null;
  return {
    "workbench.action.terminal.toggleTerminal": {
      run: () => {
        if (ctx.terminalShown() && ctx.terminal()?.hasFocus()) ctx.hidePanel();
        else ctx.showTerminal();
      },
    },
    "workbench.action.terminal.clear": { run: () => ctx.terminal()?.clear(), when: exists },
    "workbench.action.terminal.kill": {
      run: () => void ctx.terminal()?.kill(),
      when: exists,
    },
    "workbench.action.terminal.focusFind": {
      run: () => {
        ctx.showTerminal();
        ctx.terminal()?.openFind();
      },
    },
  };
}

/** What the commands on the terminals' tabs need (CR-001, THINK r3 3). */
export interface TerminalTabsContext {
  /** At least one terminal is open. */
  any(): boolean;
  openNew(source: CommandSource): void;
  /** Ends the active terminal's shell and removes its tab. */
  closeActive(): void;
}

export function terminalTabCommands(ctx: TerminalTabsContext): CommandHandlers {
  return {
    "workbench.action.terminal.new": { run: (source) => ctx.openNew(source) },
    "workbench.action.terminal.closeTab": { run: () => ctx.closeActive(), when: () => ctx.any() },
  };
}
