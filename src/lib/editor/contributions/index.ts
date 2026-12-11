// The editor module's contribution (A4): the texts its own files use, and since feature-views its
// views' (editor area, tab strip, find widget) commands, keys and texts.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import commands from "./commands.json";
import keys from "./keymap.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const editor: Contribution = {
  id: "editor",
  commands: commands as Record<string, CommandInfo>,
  keys,
  messages: { en, it },
};
