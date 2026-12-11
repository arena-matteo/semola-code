// The workspace module's contribution (A4): the texts its own files use.
import type { Contribution } from "../../contributions";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const workspace: Contribution = { id: "workspace", messages: { en, it } };
