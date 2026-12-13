// Export and import of syntax palettes (m1-syntax-palettes, THINK decision 7). Export writes the
// palette's own JSON. Import reads our format (`version` 1) or a VS Code color theme file, whose
// `tokenColors` (TextMate scopes, the most specific matching scope winning, as the theme engine
// does) and `semanticTokenColors` (`type.modifier:language`) become colors of the categories, for
// the file's variant (light or dark); a scope or selector ending with a known language id becomes
// an exception for that language. Nothing is executed; colors are validated.
import {
  PALETTE_VERSION,
  parsePalette,
  serializePalette,
  type CategoryColors,
  type SyntaxPalette,
  type Variant,
} from "../../lib/editor/palettes";
import type { CategoryId } from "../../lib/editor/syntax";
import { matchLength, opaque, parseColor, scopesOf } from "./themes";

/** Each category's TextMate scopes (the most specific matching rule wins). */
export const CATEGORY_SCOPES: Readonly<Record<CategoryId, readonly string[]>> = {
  comment: ["comment"],
  docComment: ["comment.block.documentation", "comment.documentation"],
  keyword: ["keyword", "storage"],
  controlKeyword: ["keyword.control"],
  definitionKeyword: ["storage.type.function", "storage.type.class", "keyword.declaration"],
  modifier: ["storage.modifier"],
  atom: ["constant.language"],
  string: ["string"],
  escape: ["constant.character.escape"],
  regexp: ["string.regexp"],
  number: ["constant.numeric"],
  type: ["entity.name.type", "support.type", "storage.type"],
  primitiveType: ["support.type.primitive", "storage.type.primitive", "keyword.type"],
  className: ["entity.name.type.class", "entity.name.class", "support.class"],
  namespace: ["entity.name.namespace", "entity.name.type.namespace", "entity.name.type.module"],
  variable: ["variable"],
  variableDefinition: ["variable.other.definition", "variable.other.declaration"],
  constant: ["variable.other.constant", "constant.other"],
  property: [
    "variable.other.property",
    "variable.other.object.property",
    "support.variable.property",
  ],
  functionCall: ["entity.name.function", "support.function"],
  functionDefinition: ["entity.name.function.definition", "entity.name.function.declaration"],
  method: ["entity.name.function.member", "entity.name.function.method", "support.function.method"],
  operator: ["keyword.operator"],
  derefOperator: [
    "punctuation.accessor",
    "keyword.operator.accessor",
    "punctuation.separator.dot-access",
  ],
  punctuation: ["punctuation"],
  bracket: [
    "punctuation.bracket",
    "meta.brace",
    "punctuation.section",
    "punctuation.definition.block",
  ],
  tag: ["entity.name.tag"],
  attribute: ["entity.other.attribute-name"],
  heading: ["markup.heading"],
  link: ["markup.underline.link"],
  meta: ["meta.annotation", "meta.decorator", "storage.type.annotation", "meta.preprocessor"],
  invalid: ["invalid"],
};

/** VS Code semantic token types (KB §q, S99) and the category each stands for. */
const SEMANTIC: Readonly<Record<string, CategoryId>> = {
  namespace: "namespace",
  class: "className",
  struct: "className",
  interface: "className",
  enum: "className",
  type: "type",
  typeParameter: "type",
  parameter: "variable",
  variable: "variable",
  property: "property",
  enumMember: "constant",
  event: "property",
  function: "functionCall",
  method: "method",
  macro: "meta",
  decorator: "meta",
  label: "variable",
  keyword: "keyword",
  comment: "comment",
  string: "string",
  number: "number",
  regexp: "regexp",
  operator: "operator",
};

export interface ImportResult {
  palette: SyntaxPalette;
  /** `palette-file`: our format (not "semola": the log hides user names, and that is one). */
  source: "palette-file" | "vscode";
  /** Colors read. */
  colors: number;
  /** Rules, keys or values not used. */
  ignored: number;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The palette as the text of an exported file. */
export function exportPalette(palette: SyntaxPalette): string {
  return `${JSON.stringify(serializePalette(palette), null, 2)}\n`;
}

/**
 * Reads an imported file's JSON as a new palette named `name` (the id and the name are the
 * caller's: the import never replaces a palette). Null when it is neither format.
 */
export function importPalette(
  json: unknown,
  options: { id: string; name: string; isLanguage: (id: string) => boolean },
): ImportResult | null {
  if (!isObject(json)) return null;
  if (json.version === PALETTE_VERSION) {
    const { palette, issues } = parsePalette({
      ...json,
      id: options.id,
      name: json.name ?? options.name,
    });
    if (!palette) return null;
    delete palette.theme;
    const count = (c: CategoryColors) => Object.keys(c).length;
    const colors =
      count(palette.light) +
      count(palette.dark) +
      Object.values(palette.languages).reduce((n, l) => n + count(l.light) + count(l.dark), 0);
    return { palette, source: "palette-file", colors, ignored: issues.length };
  }
  if (!Array.isArray(json.tokenColors) && !isObject(json.semanticTokenColors)) return null;
  const variant: Variant = json.type === "light" || json.type === "hc-light" ? "light" : "dark";
  const colors = isObject(json.colors) ? json.colors : {};
  const bg =
    parseColor(colors["editor.background"]) ??
    (variant === "light" ? { r: 255, g: 255, b: 255, a: 1 } : { r: 0, g: 0, b: 0, a: 1 });
  const general: CategoryColors = {};
  const languages: Record<string, CategoryColors> = {};
  let ignored = 0;
  const target = (language: string | null) => (language ? (languages[language] ??= {}) : general);

  // tokenColors: for each category and language, the most specific rule (later rules win ties).
  const best = new Map<string, number>();
  const rules = Array.isArray(json.tokenColors) ? json.tokenColors : [];
  for (const rule of rules) {
    const settings = isObject(rule) && isObject(rule.settings) ? rule.settings : {};
    const color = parseColor(settings.foreground);
    const scopes = isObject(rule) ? scopesOf(rule) : [];
    if (!color || scopes.length === 0) {
      ignored++;
      continue;
    }
    let used = false;
    for (const scope of scopes) {
      const last = scope.split(/\s+/).at(-1)!;
      const suffix = last.split(".").at(-1)!;
      const language = last.includes(".") && options.isLanguage(suffix) ? suffix : null;
      const plain = language ? last.slice(0, -(suffix.length + 1)) : last;
      for (const [category, targets] of Object.entries(CATEGORY_SCOPES) as [
        CategoryId,
        string[],
      ][]) {
        for (const t of targets) {
          const length = matchLength(plain, t);
          const key = `${language ?? ""} ${category}`;
          if (length >= 0 && length >= (best.get(key) ?? -1)) {
            best.set(key, length);
            target(language)[category] = opaque(color, bg);
            used = true;
          }
        }
      }
    }
    if (!used) ignored++;
  }
  // semanticTokenColors: "type.modifier:language" → a category (a definition or a readonly
  // variable gets its own).
  for (const [selector, value] of Object.entries(
    isObject(json.semanticTokenColors) ? json.semanticTokenColors : {},
  )) {
    const color = parseColor(
      typeof value === "string" ? value : isObject(value) ? value.foreground : null,
    );
    const [head, language] = selector.split(":") as [string, string | undefined];
    const [type, ...modifiers] = head.split(".");
    let category = type ? SEMANTIC[type] : undefined;
    if (
      category === "functionCall" &&
      modifiers.some((m) => m === "declaration" || m === "definition")
    )
      category = "functionDefinition";
    if (category === "variable" && modifiers.includes("readonly")) category = "constant";
    else if (
      category === "variable" &&
      modifiers.some((m) => m === "declaration" || m === "definition")
    )
      category = "variableDefinition";
    if (!color || !category || (language && !options.isLanguage(language))) {
      ignored++;
      continue;
    }
    target(language ?? null)[category] = opaque(color, bg);
  }

  const count =
    Object.keys(general).length +
    Object.values(languages).reduce((n, c) => n + Object.keys(c).length, 0);
  const palette: SyntaxPalette = {
    version: PALETTE_VERSION,
    id: options.id,
    name:
      typeof json.name === "string" && json.name.trim()
        ? json.name.trim().slice(0, 80)
        : options.name,
    light: variant === "light" ? general : {},
    dark: variant === "dark" ? general : {},
    languages: Object.fromEntries(
      Object.entries(languages).map(([id, c]) => [
        id,
        variant === "light" ? { light: c, dark: {} } : { light: {}, dark: c },
      ]),
    ),
  };
  // Through the parser, so the result obeys the same rules as a palette file.
  const checked = parsePalette(serializePalette(palette)).palette!;
  return { palette: checked, source: "vscode", colors: count, ignored };
}
