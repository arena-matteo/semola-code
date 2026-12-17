// The terminal's colors (m1-terminal-panel, THINK decision 2): background, text, cursor and
// selection from the theme's tokens. The 16 ANSI colors that programs ask for come from the syntax
// palette, else from the theme's syntax colors, by hue (CR-002, THINK r5 1): the green of a program
// is the palette's green, whatever the palette uses it for; with no color near that hue it is the
// fixed one (VS Code's defaults).
import type { TextKind } from "./highlight";

export interface TerminalColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

type Ansi = Omit<
  TerminalColors,
  "background" | "foreground" | "cursor" | "cursorAccent" | "selectionBackground"
>;

export const ANSI: Readonly<Record<"light" | "dark", Readonly<Ansi>>> = {
  light: {
    black: "#000000",
    red: "#cd3131",
    green: "#107c10",
    yellow: "#949800",
    blue: "#0451a5",
    magenta: "#bc05bc",
    cyan: "#0598bc",
    white: "#555555",
    brightBlack: "#666666",
    brightRed: "#cd3131",
    brightGreen: "#14ce14",
    brightYellow: "#b5ba00",
    brightBlue: "#0451a5",
    brightMagenta: "#bc05bc",
    brightCyan: "#0598bc",
    brightWhite: "#a5a5a5",
  },
  dark: {
    black: "#000000",
    red: "#cd3131",
    green: "#0dbc79",
    yellow: "#e5e510",
    blue: "#2472c8",
    magenta: "#bc3fbc",
    cyan: "#11a8cd",
    white: "#e5e5e5",
    brightBlack: "#666666",
    brightRed: "#f14c4c",
    brightGreen: "#23d18b",
    brightYellow: "#f5f543",
    brightBlue: "#3b8eea",
    brightMagenta: "#d670d6",
    brightCyan: "#29b8db",
    brightWhite: "#e5e5e5",
  },
};

const FALLBACK = {
  light: { bg: "#ffffff", fg: "#1f1f1f", accent: "#0a64d8", selection: "#b3d4fc" },
  dark: { bg: "#1e1e1e", fg: "#d4d4d4", accent: "#3b8eea", selection: "#264f78" },
};

/** The syntax categories a palette can color (`--wb-syntax-c-<name>`, lib/editor/syntax.ts). */
export const PALETTE_CATEGORIES = [
  "comment",
  "doc-comment",
  "keyword",
  "control-keyword",
  "definition-keyword",
  "modifier",
  "atom",
  "string",
  "escape",
  "regexp",
  "number",
  "type",
  "primitive-type",
  "class-name",
  "namespace",
  "variable",
  "variable-definition",
  "constant",
  "property",
  "function-call",
  "function-definition",
  "method",
  "operator",
  "deref-operator",
  "punctuation",
  "bracket",
  "tag",
  "attribute",
  "meta",
  "heading",
  "link",
  "invalid",
] as const;

/** The theme's syntax colors (`--wb-syntax-<name>`). */
export const THEME_TOKENS = [
  "keyword",
  "control",
  "string",
  "number",
  "comment",
  "type",
  "function",
  "variable",
  "property",
  "operator",
  "punctuation",
  "tag",
  "attribute",
  "meta",
  "heading",
  "link",
  "invalid",
] as const;

type Hue = "red" | "yellow" | "green" | "cyan" | "blue" | "magenta";

/** The hue, in degrees, that each color name stands for. */
export const HUES: Readonly<Record<Hue, number>> = {
  red: 0,
  yellow: 55,
  green: 130,
  cyan: 190,
  blue: 215,
  magenta: 300,
};

/** A syntax color stands for a hue when it is at most this far from it. */
export const HUE_LIMIT = 25;
/** Grayer colors have no hue to speak of. */
const MIN_SATURATION = 0.2;
/** Nor do tinted whites and blacks, whose saturation is high: the parts must differ this much. */
const MIN_CHROMA = 0.15;

const BRIGHT: Readonly<Record<Hue, keyof Ansi>> = {
  red: "brightRed",
  yellow: "brightYellow",
  green: "brightGreen",
  cyan: "brightCyan",
  blue: "brightBlue",
  magenta: "brightMagenta",
};

type Rgb = readonly [number, number, number];

/** `#rgb`, `#rrggbb` or `#rrggbbaa` (the alpha is ignored); null for anything else. */
function parseHex(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  const at = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return [at(0), at(2), at(4)];
}

const toHex = (rgb: Rgb) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** A color's hue in degrees, or null when it is too gray, or nearly white or black. */
export function hueOf(value: string): number | null {
  const rgb = parseHex(value);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => c / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const range = max - min;
  const light = (max + min) / 2;
  if (range < MIN_CHROMA || range / (1 - Math.abs(2 * light - 1)) < MIN_SATURATION) return null;
  const sector =
    max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return sector * 60;
}

export const hueDistance = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** For each hue the nearest of `colors` within the limit, each color used once, nearest first. */
function byHue(colors: readonly string[], wanted: readonly Hue[]): Partial<Record<Hue, string>> {
  const pairs = [...new Set(colors)].flatMap((color) => {
    const hue = hueOf(color);
    if (hue === null) return [];
    return wanted
      .map((name) => ({ name, color, distance: hueDistance(hue, HUES[name]) }))
      .filter((pair) => pair.distance <= HUE_LIMIT);
  });
  const found: Partial<Record<Hue, string>> = {};
  const used = new Set<string>();
  for (const { name, color } of pairs.sort((a, b) => a.distance - b.distance)) {
    if (found[name] || used.has(color)) continue;
    found[name] = color;
    used.add(color);
  }
  return found;
}

/** `color` moved by `part` towards `target`. */
function mix(color: string, target: string, part: number): string {
  const [a, b] = [parseHex(color), parseHex(target)];
  if (!a || !b) return color;
  return toHex([0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * part) as unknown as Rgb);
}

/** The sixteen colors: the palette's, else the theme's, else the fixed ones. */
function ansiColors(
  scheme: "light" | "dark",
  read: (variable: string) => string,
  foreground: string,
): Ansi {
  const values = (prefix: string, names: readonly string[]) =>
    names.map((name) => read(prefix + name).trim()).filter(Boolean);
  const names = Object.keys(HUES) as Hue[];
  const palette = byHue(values("--wb-syntax-c-", PALETTE_CATEGORIES), names);
  const theme = byHue(
    values("--wb-syntax-", THEME_TOKENS).filter((c) => !Object.values(palette).includes(c)),
    names.filter((name) => !palette[name]),
  );
  const ansi: Ansi = { ...ANSI[scheme] };
  for (const name of names) {
    const color = palette[name] ?? theme[name];
    if (!color) continue;
    ansi[name] = color;
    ansi[BRIGHT[name]] = mix(color, foreground, 0.3);
  }
  return ansi;
}

/** The colors for `scheme`, reading the theme's CSS variables through `read`. */
export function terminalColors(
  scheme: "light" | "dark",
  read: (variable: string) => string,
): TerminalColors {
  const f = FALLBACK[scheme];
  const v = (name: string, fallback: string) => read(name).trim() || fallback;
  const background = v("--wb-panel-bg", f.bg);
  const foreground = v("--wb-panel-text", f.fg);
  return {
    background,
    foreground,
    cursor: v("--wb-accent", f.accent),
    cursorAccent: background,
    selectionBackground: v("--wb-selection-bg", f.selection),
    ...ansiColors(scheme, read, foreground),
  };
}

/** The colors of the text the terminal colors by itself (painter.ts), as `#rrggbb`. */
export function textColors(
  read: (variable: string) => string,
  ansi: Pick<TerminalColors, "red" | "yellow" | "green" | "foreground">,
): Record<TextKind, string> {
  const plain = (color: string) => {
    const rgb = parseHex(color);
    return rgb ? toHex(rgb) : null;
  };
  const text = plain(ansi.foreground) ?? "#808080";
  /** The palette's color of a category, else the theme's token. */
  const syntax = (category: string, token: string) =>
    plain(read(`--wb-syntax-c-${category}`)) ?? plain(read(`--wb-syntax-${token}`)) ?? text;
  const link = syntax("link", "link");
  return {
    command: syntax("function-call", "function"),
    option: syntax("attribute", "attribute"),
    string: syntax("string", "string"),
    number: syntax("number", "number"),
    path: link,
    link,
    operator: syntax("operator", "operator"),
    variable: syntax("variable", "variable"),
    comment: syntax("comment", "comment"),
    error: plain(ansi.red) ?? text,
    warning: plain(ansi.yellow) ?? text,
    success: plain(ansi.green) ?? text,
  };
}

/** `textColors` of the page's current theme. */
export function currentTextColors(
  root: HTMLElement = document.documentElement,
): Record<TextKind, string> {
  const style = getComputedStyle(root);
  return textColors((name) => style.getPropertyValue(name), currentColors(root));
}

/** The colors of the page's current theme. */
export function currentColors(root: HTMLElement = document.documentElement): TerminalColors {
  const scheme = root.dataset.scheme === "dark" ? "dark" : "light";
  const style = getComputedStyle(root);
  return terminalColors(scheme, (name) => style.getPropertyValue(name));
}
