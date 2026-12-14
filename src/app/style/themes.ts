// Theme engine (m1-themes, THINK decisions 1 and 2): a subset of the VS Code color theme JSON
// (`name`, `type`, `colors`, `tokenColors`, plus our `family`) turned into a palette, the tokens
// the shell and the editor read as `--wb-*` CSS variables. `colors` keys are VS Code workbench
// ids (a fixed table) or `semola.<token>`; `tokenColors` rules give the 17 syntax tokens through
// a fixed table of TextMate scopes, the most specific matching scope winning. A token the theme
// does not set comes from the base palette (Semola Classic of the same type). Unknown keys are
// ignored; values that are not colors are reported as issues.

export type Scheme = "light" | "dark";

/** Every palette token, in the order of the CSS variables. */
export const PALETTE_KEYS = [
  "activityBg",
  "activityIcon",
  "activityActiveBg",
  "sidebarBg",
  "sidebarText",
  "sidebarMuted",
  "editorBg",
  "editorText",
  "editorMuted",
  "gutterBg",
  "gutterText",
  "activeLineBg",
  "selectionBg",
  "cursor",
  "matchBracketBg",
  "foldPlaceholderBg",
  "tabsBg",
  "tabActiveBg",
  "tabText",
  "panelBg",
  "panelText",
  "panelMuted",
  "segmentBg",
  "segmentActiveBg",
  "segmentText",
  "segmentMuted",
  "statusBg",
  "statusText",
  "border",
  "accent",
  "iconExplorer",
  "iconSearch",
  "iconOutline",
  "portableDot",
  "notPortableDot",
  "warningBg",
  "warningText",
  "warningBorder",
  "titleBg",
  "titleText",
  "titleMuted",
  "syntaxKeyword",
  "syntaxControl",
  "syntaxString",
  "syntaxNumber",
  "syntaxComment",
  "syntaxType",
  "syntaxFunction",
  "syntaxVariable",
  "syntaxProperty",
  "syntaxOperator",
  "syntaxPunctuation",
  "syntaxTag",
  "syntaxAttribute",
  "syntaxMeta",
  "syntaxHeading",
  "syntaxLink",
  "syntaxInvalid",
] as const;

export type PaletteKey = (typeof PALETTE_KEYS)[number];
export type Palette = Record<PaletteKey, string>;
export type SyntaxKey = Extract<PaletteKey, `syntax${string}`>;
export type ChromeKey = Exclude<PaletteKey, SyntaxKey>;

/** VS Code workbench color ids and the token each gives (the first per token is the one written). */
export const COLOR_IDS: ReadonlyArray<readonly [string, ChromeKey]> = [
  ["activityBar.background", "activityBg"],
  ["activityBar.inactiveForeground", "activityIcon"],
  ["sideBar.background", "sidebarBg"],
  ["sideBar.foreground", "sidebarText"],
  ["editor.background", "editorBg"],
  ["editor.foreground", "editorText"],
  ["editorGutter.background", "gutterBg"],
  ["editorLineNumber.foreground", "gutterText"],
  ["editor.lineHighlightBackground", "activeLineBg"],
  ["editor.selectionBackground", "selectionBg"],
  ["editorCursor.foreground", "cursor"],
  ["editorBracketMatch.background", "matchBracketBg"],
  ["editorGroupHeader.tabsBackground", "tabsBg"],
  ["tab.activeBackground", "tabActiveBg"],
  ["tab.activeForeground", "tabText"],
  ["panel.background", "panelBg"],
  ["statusBar.background", "statusBg"],
  ["statusBar.foreground", "statusText"],
  ["panel.border", "border"],
  ["focusBorder", "accent"],
  ["inputValidation.warningBackground", "warningBg"],
  ["inputValidation.warningForeground", "warningText"],
  ["inputValidation.warningBorder", "warningBorder"],
  ["titleBar.activeBackground", "titleBg"],
  ["titleBar.activeForeground", "titleText"],
  ["titleBar.inactiveForeground", "titleMuted"],
];

/**
 * Tokens a theme may leave out that come from its own palette rather than the base (m1-title-bar,
 * THINK decision 3): a dark user theme without title-bar colors gets a dark title bar.
 */
export const DERIVED: Readonly<Partial<Record<PaletteKey, PaletteKey>>> = {
  titleBg: "tabsBg",
  titleText: "tabText",
  titleMuted: "sidebarMuted",
};

/** The TextMate scopes each syntax token follows (the first is the one written). */
export const SYNTAX_SCOPES: Readonly<Record<SyntaxKey, readonly string[]>> = {
  syntaxKeyword: ["keyword", "storage", "storage.type"],
  syntaxControl: ["keyword.control"],
  syntaxString: ["string"],
  syntaxNumber: ["constant.numeric"],
  syntaxComment: ["comment"],
  syntaxType: ["entity.name.type", "support.type", "support.class", "entity.name.class"],
  syntaxFunction: ["entity.name.function", "support.function"],
  syntaxVariable: ["variable"],
  syntaxProperty: ["variable.other.property", "support.type.property-name"],
  syntaxOperator: ["keyword.operator"],
  syntaxPunctuation: ["punctuation"],
  syntaxTag: ["entity.name.tag"],
  syntaxAttribute: ["entity.other.attribute-name"],
  syntaxMeta: ["meta.annotation", "storage.type.annotation", "meta.preprocessor"],
  syntaxHeading: ["markup.heading"],
  syntaxLink: ["markup.underline.link"],
  syntaxInvalid: ["invalid"],
};

const SEMOLA_PREFIX = "semola.";
const isPaletteKey = (key: string): key is PaletteKey =>
  (PALETTE_KEYS as readonly string[]).includes(key);

/** A theme ready to apply. */
export interface Theme {
  name: string;
  type: Scheme;
  /** The family id (both variants of a family share it). */
  family: string;
  palette: Palette;
  /** What was ignored or wrong (no theme content beyond keys). */
  issues: string[];
  /** Tokens taken from the base palette. */
  missing: PaletteKey[];
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** `#RGB`, `#RGBA`, `#RRGGBB` or `#RRGGBBAA`, else null. */
export function parseColor(value: unknown): Rgba | null {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
}

const toHex = ({ r, g, b }: Rgba) =>
  `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** A color as opaque `#rrggbb`, composited over `under` when it is translucent. */
export function opaque(color: Rgba, under: Rgba): string {
  if (color.a >= 1) return toHex(color);
  const mix = (c: number, u: number) => c * color.a + u * (1 - color.a);
  return toHex({
    r: mix(color.r, under.r),
    g: mix(color.g, under.g),
    b: mix(color.b, under.b),
    a: 1,
  });
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The scopes of a tokenColors rule (a string, comma-separated, or an array). */
export function scopesOf(rule: Record<string, unknown>): string[] {
  const scope = rule.scope;
  const list = Array.isArray(scope) ? scope : typeof scope === "string" ? scope.split(",") : [];
  return list
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** How well a rule scope matches a target scope: its length if it is the target or a parent. */
export function matchLength(ruleScope: string, target: string): number {
  // A selector with several parts ("source.js keyword") applies by its last part.
  const last = ruleScope.split(/\s+/).at(-1)!;
  return target === last || target.startsWith(`${last}.`) ? last.length : -1;
}

/**
 * Parses a theme object. `base` gives the tokens it does not set; `fallbackFamily` names the
 * family when the object has none.
 */
export function parseTheme(
  json: unknown,
  base: Readonly<Record<Scheme, Palette>> | null,
  fallbackFamily = "",
): Theme {
  const issues: string[] = [];
  const obj = isObject(json) ? json : {};
  if (!isObject(json)) issues.push("not an object");
  const type: Scheme = obj.type === "light" || obj.type === "hc-light" ? "light" : "dark";
  if (obj.type !== "light" && obj.type !== "dark") issues.push("type");
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : fallbackFamily;
  const family =
    typeof obj.family === "string" && /^[a-z0-9][a-z0-9-]*$/.test(obj.family)
      ? obj.family
      : fallbackFamily;
  const basePalette = base?.[type];
  const set: Partial<Record<PaletteKey, Rgba>> = {};

  const colors = isObject(obj.colors) ? obj.colors : {};
  const byId = new Map<string, ChromeKey>(COLOR_IDS);
  // A `semola.<token>` key wins over a VS Code id for the same token.
  const exact = new Set<PaletteKey>();
  for (const [id, value] of Object.entries(colors)) {
    const own = id.startsWith(SEMOLA_PREFIX);
    const token = own ? id.slice(SEMOLA_PREFIX.length) : byId.get(id);
    if (token === undefined || !isPaletteKey(token)) continue;
    const color = parseColor(value);
    if (!color) issues.push(`colors.${id}`);
    else if (own || !exact.has(token)) {
      set[token] = color;
      if (own) exact.add(token);
    }
  }

  const rules = Array.isArray(obj.tokenColors) ? obj.tokenColors.filter(isObject) : [];
  for (const [token, targets] of Object.entries(SYNTAX_SCOPES) as [SyntaxKey, string[]][]) {
    if (set[token] !== undefined) continue;
    let best = -1;
    let found: Rgba | null = null;
    for (const rule of rules) {
      const settings = isObject(rule.settings) ? rule.settings : {};
      const color = parseColor(settings.foreground);
      if (!color) continue;
      for (const scope of scopesOf(rule)) {
        for (const target of targets) {
          const length = matchLength(scope, target);
          // Later rules win ties, as in VS Code.
          if (length >= 0 && length >= best) {
            best = length;
            found = color;
          }
        }
      }
    }
    if (found) set[token] = found;
  }
  // A rule without a scope sets the editor's default foreground.
  if (set.editorText === undefined) {
    for (const rule of rules) {
      const settings = isObject(rule.settings) ? rule.settings : {};
      const color = parseColor(settings.foreground);
      if (scopesOf(rule).length === 0 && color) set.editorText = color;
    }
  }

  const missing: PaletteKey[] = [];
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const black: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const baseBg = parseColor(basePalette?.editorBg) ?? (type === "light" ? white : black);
  const editorBg = set.editorBg ? parseColor(opaque(set.editorBg, baseBg))! : baseBg;
  const palette = {} as Palette;
  for (const key of PALETTE_KEYS) {
    const color = set[key];
    const from = DERIVED[key];
    if (color) palette[key] = opaque(color, editorBg);
    else {
      missing.push(key);
      palette[key] =
        from !== undefined
          ? palette[from]
          : (basePalette?.[key] ?? toHex(type === "light" ? black : white));
    }
  }
  return { name, type, family, palette, issues, missing };
}

/** A palette written as a theme object, the inverse of parseTheme for a complete palette. */
export function themeJson(
  name: string,
  family: string,
  type: Scheme,
  palette: Palette,
): Record<string, unknown> {
  const written = new Set<PaletteKey>();
  const colors: Record<string, string> = {};
  for (const [id, token] of COLOR_IDS) {
    if (written.has(token)) continue;
    colors[id] = palette[token];
    written.add(token);
  }
  for (const key of PALETTE_KEYS) {
    if (key.startsWith("syntax") || written.has(key)) continue;
    colors[`${SEMOLA_PREFIX}${key}`] = palette[key];
  }
  const tokenColors = (Object.keys(SYNTAX_SCOPES) as SyntaxKey[]).map((token) => ({
    scope: SYNTAX_SCOPES[token][0],
    settings: { foreground: palette[token] },
  }));
  return { name, type, family, colors, tokenColors };
}
