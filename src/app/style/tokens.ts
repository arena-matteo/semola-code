// Design tokens: the palette of each scheme, as CSS variables. Since m1-themes the values come
// from a theme (src/themes, parsed by themes.ts); PALETTES are Semola Classic's, the default and
// the base of every other theme (Xcode-like, inspired by macOS/Xcode system colors; no Apple
// asset is used).
import { parseTheme, type Palette, type PaletteKey, type Scheme } from "./themes";
import classicLight from "../../themes/semola-classic-light.json";
import classicDark from "../../themes/semola-classic-dark.json";

export type { Palette, PaletteKey, Scheme };

export const PALETTES: Readonly<Record<Scheme, Readonly<Palette>>> = {
  light: parseTheme(classicLight, null).palette,
  dark: parseTheme(classicDark, null).palette,
};

/** Text tokens and every background they are drawn on (checked for contrast). */
export const TEXT_ON: ReadonlyArray<readonly [keyof Palette, keyof Palette]> = [
  ["sidebarText", "sidebarBg"],
  ["sidebarMuted", "sidebarBg"],
  ["editorText", "editorBg"],
  ["editorMuted", "editorBg"],
  ["gutterText", "gutterBg"],
  ["gutterText", "activeLineBg"],
  ["editorText", "activeLineBg"],
  ["editorText", "selectionBg"],
  ["editorText", "matchBracketBg"],
  ["editorText", "foldPlaceholderBg"],
  ["tabText", "tabActiveBg"],
  ["tabText", "tabsBg"],
  ["titleText", "titleBg"],
  ["titleMuted", "titleBg"],
  ["panelText", "panelBg"],
  ["panelMuted", "panelBg"],
  ["segmentText", "segmentActiveBg"],
  ["segmentMuted", "segmentBg"],
  ["statusText", "statusBg"],
  ["warningText", "warningBg"],
  ["syntaxKeyword", "editorBg"],
  ["syntaxKeyword", "activeLineBg"],
  ["syntaxControl", "editorBg"],
  ["syntaxControl", "activeLineBg"],
  ["syntaxString", "editorBg"],
  ["syntaxString", "activeLineBg"],
  ["syntaxNumber", "editorBg"],
  ["syntaxNumber", "activeLineBg"],
  ["syntaxComment", "editorBg"],
  ["syntaxComment", "activeLineBg"],
  ["syntaxType", "editorBg"],
  ["syntaxType", "activeLineBg"],
  ["syntaxFunction", "editorBg"],
  ["syntaxFunction", "activeLineBg"],
  ["syntaxVariable", "editorBg"],
  ["syntaxVariable", "activeLineBg"],
  ["syntaxProperty", "editorBg"],
  ["syntaxProperty", "activeLineBg"],
  ["syntaxOperator", "editorBg"],
  ["syntaxOperator", "activeLineBg"],
  ["syntaxPunctuation", "editorBg"],
  ["syntaxPunctuation", "activeLineBg"],
  ["syntaxTag", "editorBg"],
  ["syntaxTag", "activeLineBg"],
  ["syntaxAttribute", "editorBg"],
  ["syntaxAttribute", "activeLineBg"],
  ["syntaxMeta", "editorBg"],
  ["syntaxMeta", "activeLineBg"],
  ["syntaxHeading", "editorBg"],
  ["syntaxHeading", "activeLineBg"],
  ["syntaxLink", "editorBg"],
  ["syntaxLink", "activeLineBg"],
  ["syntaxInvalid", "editorBg"],
  ["syntaxInvalid", "activeLineBg"],
];

/** CSS custom property of a token: `sidebarBg` -> `--wb-sidebar-bg`. */
export function cssVariable(token: keyof Palette): string {
  return `--wb-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`not a #rrggbb color: ${hex}`);
  const [r, g, b] = match.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two #rrggbb colors (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
