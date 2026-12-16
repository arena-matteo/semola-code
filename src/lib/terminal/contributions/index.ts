// The terminal's contribution (m1-terminal-panel): its commands and keys, the terminal.colorText
// setting and the texts of its view.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import type { SettingSpec } from "../../settings/schema";
import commands from "./commands.json";
import settings from "./settings.json";
import keys from "./keymap.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const terminal: Contribution = {
  id: "terminal",
  commands: commands as Record<string, CommandInfo>,
  keys,
  settings: settings.settings as unknown as Record<string, SettingSpec>,
  messages: { en, it },
};
