// The outline's contribution (m1-outline-json-xml): its commands, the outline.followCursor
// setting and the texts of its view.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import type { SettingSpec } from "../../settings/schema";
import commands from "./commands.json";
import settings from "./settings.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const outline: Contribution = {
  id: "outline",
  commands: commands as Record<string, CommandInfo>,
  settings: settings.settings as unknown as Record<string, SettingSpec>,
  messages: { en, it },
};
