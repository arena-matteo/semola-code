// The workspace module's contribution (A4): the texts its own files use, and since feature-views
// its commands (open, add and remove folder, open, save as, close workspace) and keys; since
// m1-file-watching the setting files.watcherExclude, since m1-layout-persistence the one that
// opens the last project again.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import type { SettingSpec } from "../../settings/schema";
import commands from "./commands.json";
import settings from "./settings.json";
import keys from "./keymap.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const workspace: Contribution = {
  id: "workspace",
  commands: commands as Record<string, CommandInfo>,
  keys,
  settings: settings.settings as unknown as Record<string, SettingSpec>,
  messages: { en, it },
};
