// The epoch converter's contribution (m1-epoch-converter): its command and the texts of its view.
import type { Contribution } from "../../contributions";
import type { CommandInfo } from "../../commands/catalog";
import commands from "./commands.json";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const epoch: Contribution = {
  id: "epoch",
  commands: commands as Record<string, CommandInfo>,
  messages: { en, it },
};
