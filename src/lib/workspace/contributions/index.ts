// The workspace module's contribution (A4): the texts its own files use, and since feature-views
// its five commands (add and remove folder, open, save as, close workspace).
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import commands from "./commands.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const workspace: Contribution = {
  id: "workspace",
  commands: commands as Record<string, CommandInfo>,
  messages: { en, it },
};
