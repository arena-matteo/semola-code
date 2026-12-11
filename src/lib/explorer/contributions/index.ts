// The explorer's contribution (feature-views): its view's texts, Refresh and Collapse All, and
// the setting explorer.showHiddenFiles.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import type { SettingSpec } from "../../settings/schema";
import commands from "./commands.json";
import settings from "./settings.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const explorer: Contribution = {
  id: "explorer",
  commands: commands as Record<string, CommandInfo>,
  settings: settings.settings as unknown as Record<string, SettingSpec>,
  messages: { en, it },
};
