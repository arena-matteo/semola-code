// The bundled themes (m1-themes, THINK decision 3): six families, each light and dark, in
// src/themes. Original values inspired by the styles named; Semola Classic is the default and
// the base for tokens any theme leaves out.
import { parseTheme, type Scheme, type Theme } from "./themes";
import { PALETTES } from "./tokens";
import semolaClassicLight from "../../themes/semola-classic-light.json";
import semolaClassicDark from "../../themes/semola-classic-dark.json";
import semolaLight from "../../themes/semola-light.json";
import semolaDark from "../../themes/semola-dark.json";
import githubLight from "../../themes/github-style-light.json";
import githubDark from "../../themes/github-style-dark.json";
import solarizedLight from "../../themes/solarized-style-light.json";
import solarizedDark from "../../themes/solarized-style-dark.json";
import modernLight from "../../themes/modern-light.json";
import modernDark from "../../themes/modern-dark.json";
import gruvboxLight from "../../themes/gruvbox-style-light.json";
import gruvboxDark from "../../themes/gruvbox-style-dark.json";

export const DEFAULT_FAMILY = "semola-classic";

/** Every bundled theme, in the order of the theme list. */
export const BUNDLED_THEMES: readonly Theme[] = [
  semolaClassicLight,
  semolaClassicDark,
  semolaLight,
  semolaDark,
  githubLight,
  githubDark,
  solarizedLight,
  solarizedDark,
  modernLight,
  modernDark,
  gruvboxLight,
  gruvboxDark,
].map((json) => parseTheme(json, PALETTES));

/** A family: its id and its variants by scheme. */
export interface ThemeFamily {
  id: string;
  /** Whether it comes from the user's themes folder. */
  user: boolean;
  variants: Partial<Record<Scheme, Theme>>;
}

/** Groups themes into families, in the order of their first theme; later themes replace earlier. */
export function families(themes: readonly Theme[], user = false): ThemeFamily[] {
  const byId = new Map<string, ThemeFamily>();
  for (const theme of themes) {
    const family = byId.get(theme.family) ?? { id: theme.family, user, variants: {} };
    family.variants[theme.type] = theme;
    byId.set(theme.family, family);
  }
  return [...byId.values()];
}

export const BUNDLED_FAMILIES: readonly ThemeFamily[] = families(BUNDLED_THEMES);
