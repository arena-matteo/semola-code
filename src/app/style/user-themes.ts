// The user's themes (m1-themes, THINK decision 6): the `.json` files of `<data>/themes`, read by
// Rust (`list_user_themes`), parsed like the bundled ones with Semola Classic as base, grouped
// into families and given to the theme controller after the bundled families. A theme's family
// is its `family` key, else its file name without `-light`/`-dark`. User themes are not held to
// the contrast rule; how many fall short is logged. No theme content is logged.
import { listUserThemes } from "../../lib/ipc/app";
import { logEvent, type EventFields } from "../../lib/log";
import type { UserThemes } from "../../lib/ipc/types";
import { families } from "./bundled-themes";
import type { SchemeController } from "./scheme";
import { parseTheme, type Theme } from "./themes";
import { PALETTES, TEXT_ON, contrast } from "./tokens";

/** The family a theme file stands for when it names none: `Night-Owl-Dark.json` -> `night-owl`. */
export function familyFromFile(file: string): string {
  return (
    file
      .replace(/\.json$/i, "")
      .replace(/[-_ .](light|dark)$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "theme"
  );
}

/** Whether every text token of `theme` reaches 4.5:1 on its backgrounds. */
export function readable(theme: Theme): boolean {
  return TEXT_ON.every(([text, bg]) => contrast(theme.palette[text], theme.palette[bg]) >= 4.5);
}

/** Parses what Rust read; logs each refused or flawed file (name only). */
export function parseUserThemes(
  found: UserThemes,
  log: (name: string, fields?: EventFields) => unknown = logEvent,
): Theme[] {
  for (const { file, error } of found.errors) log("theme.user", { file, error });
  const themes: Theme[] = [];
  for (const { file, json } of found.themes) {
    const theme = parseTheme(json, PALETTES, familyFromFile(file));
    if (theme.issues.length > 0) log("theme.user", { file, issues: theme.issues.length });
    themes.push(theme);
  }
  log("theme.users", {
    count: themes.length,
    errors: found.errors.length,
    skipped: found.skipped,
    lowContrast: themes.filter((t) => !readable(t)).length,
  });
  return themes;
}

/** Reads the user's themes and gives their families to `controller`; a failure keeps the old. */
export async function loadUserThemes(
  controller: SchemeController | null,
  options: {
    io?: () => Promise<UserThemes>;
    log?: (name: string, fields?: EventFields) => unknown;
  } = {},
): Promise<void> {
  if (!controller) return;
  const log = options.log ?? logEvent;
  let found: UserThemes;
  try {
    found = await (options.io ?? listUserThemes)();
  } catch {
    log("theme.users", { outcome: "failed" });
    return;
  }
  controller.setUserFamilies(families(parseUserThemes(found, log), true));
}
