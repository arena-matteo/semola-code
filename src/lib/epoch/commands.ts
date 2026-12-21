// The epoch converter's command (m1-epoch-converter, THINK 8): the shell opens the panel tab.
import type { CommandHandlers } from "../commands/registry";

export interface EpochContext {
  /** Shows the bottom panel with the Epoch tab. */
  open(): void;
}

export function epochCommands(ctx: EpochContext): CommandHandlers {
  return { "epoch.open": { run: () => ctx.open() } };
}
