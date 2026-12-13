// Syntax color palettes (m1-syntax-palettes, THINK decisions 2 and 3): a named set of colors per
// category (`syntax.ts`), for the light and the dark variant, with exceptions for one language.
// A palette is applied as one stylesheet: the general colors as root variables, each language's
// exceptions as rules on `.cm-editor[data-language="<id>"]`, so an exception never reaches
// another language. Several palettes stack (the active family's adjustments, then the active
// palette): a higher layer's general color also wins over a lower layer's exception.
import { CATEGORY_IDS, categoryVariable, type CategoryId } from "./syntax";

export const PALETTE_VERSION = 1;
/** A palette id, also its file name in `<data>/syntax-palettes` (checked again in Rust). */
export const PALETTE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A language id as the registry writes it; anything else could break out of the CSS selector. */
export const LANGUAGE_ID = /^[a-z0-9][a-z0-9+#._-]{0,63}$/;
const COLOR = /^#[0-9a-f]{6}$/;

export type Variant = "light" | "dark";
export type CategoryColors = Partial<Record<CategoryId, string>>;
export interface Colors {
  light: CategoryColors;
  dark: CategoryColors;
}

export interface SyntaxPalette extends Colors {
  version: typeof PALETTE_VERSION;
  id: string;
  name: string;
  /** Set: the adjustments of this color theme family, used only with it. */
  theme?: string;
  /** Exceptions for one language id. */
  languages: Record<string, Colors>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const known = new Set<string>(CATEGORY_IDS);

/** A palette's id from its name: `My Dark Night!` → `my-dark-night`. */
export function paletteId(name: string): string {
  const id = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return id || "palette";
}

function readColors(value: unknown, where: string, issues: string[]): CategoryColors {
  const out: CategoryColors = {};
  if (value === undefined) return out;
  if (!isObject(value)) {
    issues.push(`${where}: not an object`);
    return out;
  }
  for (const [key, color] of Object.entries(value)) {
    if (!known.has(key)) issues.push(`${where}.${key}: unknown category`);
    else if (typeof color !== "string" || !COLOR.test(color.toLowerCase()))
      issues.push(`${where}.${key}: not a #rrggbb color`);
    else out[key as CategoryId] = color.toLowerCase();
  }
  return out;
}

/** Reads a palette object; what cannot be used is left out and listed in `issues`. */
export function parsePalette(json: unknown): { palette: SyntaxPalette | null; issues: string[] } {
  const issues: string[] = [];
  if (!isObject(json)) return { palette: null, issues: ["not an object"] };
  if (json.version !== PALETTE_VERSION) return { palette: null, issues: ["version"] };
  const name = typeof json.name === "string" ? json.name.trim().slice(0, 80) : "";
  if (!name) return { palette: null, issues: ["name"] };
  const id = typeof json.id === "string" && PALETTE_ID.test(json.id) ? json.id : paletteId(name);
  if (json.id !== undefined && json.id !== id) issues.push("id");
  const palette: SyntaxPalette = {
    version: PALETTE_VERSION,
    id,
    name,
    light: readColors(json.light, "light", issues),
    dark: readColors(json.dark, "dark", issues),
    languages: {},
  };
  if (json.theme !== undefined) {
    if (typeof json.theme === "string" && PALETTE_ID.test(json.theme)) palette.theme = json.theme;
    else issues.push("theme");
  }
  if (json.languages !== undefined && !isObject(json.languages)) issues.push("languages");
  for (const [language, colors] of Object.entries(isObject(json.languages) ? json.languages : {})) {
    if (!LANGUAGE_ID.test(language)) {
      issues.push(`languages.${language}: not a language id`);
      continue;
    }
    const c = isObject(colors) ? colors : {};
    if (!isObject(colors)) issues.push(`languages.${language}: not an object`);
    const light = readColors(c.light, `languages.${language}.light`, issues);
    const dark = readColors(c.dark, `languages.${language}.dark`, issues);
    if (Object.keys(light).length + Object.keys(dark).length > 0)
      palette.languages[language] = { light, dark };
  }
  return { palette, issues };
}

const sorted = (colors: CategoryColors): CategoryColors =>
  Object.fromEntries(CATEGORY_IDS.filter((id) => colors[id]).map((id) => [id, colors[id]]));

/** The palette as its file's JSON: fixed key order, empty exceptions dropped. */
export function serializePalette(palette: SyntaxPalette): Record<string, unknown> {
  const languages = Object.fromEntries(
    Object.keys(palette.languages)
      .sort()
      .map((id) => [
        id,
        { light: sorted(palette.languages[id]!.light), dark: sorted(palette.languages[id]!.dark) },
      ])
      .filter(
        ([, c]) =>
          Object.keys((c as Colors).light).length + Object.keys((c as Colors).dark).length > 0,
      ),
  );
  return {
    version: PALETTE_VERSION,
    id: palette.id,
    name: palette.name,
    ...(palette.theme ? { theme: palette.theme } : {}),
    light: sorted(palette.light),
    dark: sorted(palette.dark),
    languages,
  };
}

/** The colors in force for one variant: general and per language, layers merged lowest first. */
export function mergeLayers(
  layers: readonly SyntaxPalette[],
  variant: Variant,
): { general: CategoryColors; languages: Record<string, CategoryColors> } {
  const general: CategoryColors = {};
  const languages: Record<string, CategoryColors> = {};
  for (const layer of layers) {
    for (const [id, color] of Object.entries(layer[variant]) as [CategoryId, string][]) {
      general[id] = color;
      // A higher layer's general color wins over a lower layer's exception.
      for (const own of Object.values(languages)) delete own[id];
    }
    for (const [language, colors] of Object.entries(layer.languages))
      languages[language] = { ...languages[language], ...colors[variant] };
  }
  for (const [language, colors] of Object.entries(languages))
    if (Object.keys(colors).length === 0) delete languages[language];
  return { general, languages };
}

const declarations = (colors: CategoryColors) =>
  (Object.entries(colors) as [CategoryId, string][])
    .map(([id, color]) => `${categoryVariable(id)}: ${color};`)
    .join(" ");

/** The stylesheet of the layers for one variant; empty when they set nothing. */
export function paletteCss(layers: readonly SyntaxPalette[], variant: Variant): string {
  const { general, languages } = mergeLayers(layers, variant);
  const rules: string[] = [];
  if (Object.keys(general).length) rules.push(`:root { ${declarations(general)} }`);
  for (const language of Object.keys(languages).sort()) {
    if (!LANGUAGE_ID.test(language)) continue;
    rules.push(`.cm-editor[data-language="${language}"] { ${declarations(languages[language]!)} }`);
  }
  return rules.join("\n");
}
