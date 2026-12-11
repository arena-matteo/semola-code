// The shell's contribution (A4): the commands, keys, settings and texts that are not a feature's.
import type { Contribution } from "../../../lib/contributions";
import type { CommandInfo } from "../../../lib/commands/catalog";
import type { SettingSpec } from "../../../lib/settings/schema";
import commands from "./commands.json";
import keys from "./keymap.json";
import settings from "./settings.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const workbench: Contribution = {
  id: "workbench",
  commands: commands as Record<string, CommandInfo>,
  keys,
  settings: settings.settings as unknown as Record<string, SettingSpec>,
  messages: { en, it },
};
