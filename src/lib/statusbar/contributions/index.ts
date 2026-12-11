// The status bar's contribution (feature-views): the texts only its view uses. The items' texts
// (cursor, indentation, encoding, line breaks, language) stay in the shell's contribution, which
// builds the items from the open document.
import type { Contribution } from "../../contributions";
import en from "./locales/en.json";
import it from "./locales/it.json";

export const statusbar: Contribution = { id: "statusbar", messages: { en, it } };
