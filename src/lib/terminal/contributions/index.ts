// The terminal's contribution (m1-terminal-panel): its commands, the Toggle Terminal key and the
// texts of its view.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import commands from "./commands.json";
import keys from "./keymap.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const terminal: Contribution = {
  id: "terminal",
  commands: commands as Record<string, CommandInfo>,
  keys,
  messages: { en, it },
};
