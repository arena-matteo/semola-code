// Settings resolution (m1-settings-layering, THINK decision 3). For each key the highest layer
// with a valid value wins, in the order
//   default < user < workspace < user "[lang]" < workspace "[lang]"
// (language-specific values override, as in VS Code). Object values merge key by key over the
// lower layers; primitives and arrays replace. An invalid value is skipped, so the key falls back
// to the layer below, and an issue is recorded. Keys the schema does not know are ignored.
import { SCHEMA, defaults, type SettingSpec, type SettingsSchema } from "./schema";
import { isPlainObject, validate, type InvalidReason } from "./validate";

export type LayerName = "user" | "workspace";
export type IssueReason = InvalidReason | "scope" | "notObject";

export interface SettingsIssue {
  /** "user", "workspace", "user[python]", … */
  layer: string;
  /** The setting, or "" when the whole layer (or "[lang]" block) is not an object. */
  key: string;
  value: unknown;
  reason: IssueReason;
  /** The value in effect for `key` after resolution (undefined for whole-layer issues). */
  used?: unknown;
}

export interface Layers {
  user?: unknown;
  workspace?: unknown;
}

export interface Resolved {
  values: Record<string, unknown>;
  issues: SettingsIssue[];
}

const LANGUAGE_BLOCK = /^\[([^\]]+)\]$/;

function allowedIn(spec: SettingSpec, layer: LayerName, inLanguageBlock: boolean): boolean {
  if (inLanguageBlock) return spec.scope === "language";
  return layer === "user" || spec.scope !== "application";
}

/** `over` merged into `base` key by key when both are objects; otherwise `over`. */
export function mergeValue(base: unknown, over: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(over)) return structuredClone(over);
  const out: Record<string, unknown> = structuredClone(base);
  for (const [key, value] of Object.entries(over)) out[key] = mergeValue(out[key], value);
  return out;
}

export function resolveSettings(
  layers: Layers,
  language: string | null = null,
  schema: SettingsSchema = SCHEMA,
): Resolved {
  const values = defaults(schema);
  const issues: SettingsIssue[] = [];
  const objects: Partial<Record<LayerName, Record<string, unknown>>> = {};

  for (const name of ["user", "workspace"] as const) {
    const layer = layers[name];
    if (layer === undefined) continue;
    if (!isPlainObject(layer))
      issues.push({ layer: name, key: "", value: layer, reason: "notObject" });
    else objects[name] = layer;
  }

  /** Applies (when `apply`) the valid entries of `source` and records issues for the others. */
  const pass = (
    source: Record<string, unknown>,
    layer: LayerName,
    label: string,
    inBlock: boolean,
    apply: boolean,
  ) => {
    for (const [key, spec] of Object.entries(schema.settings)) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
      const value = source[key];
      const reason: IssueReason | null = allowedIn(spec, layer, inBlock)
        ? validate(value, spec)
        : "scope";
      if (reason) issues.push({ layer: label, key, value, reason });
      else if (apply) values[key] = mergeValue(values[key], value);
    }
  };

  for (const name of ["user", "workspace"] as const) {
    const source = objects[name];
    if (source) pass(source, name, name, false, true);
  }
  for (const name of ["user", "workspace"] as const) {
    const source = objects[name];
    if (!source) continue;
    for (const [blockKey, block] of Object.entries(source)) {
      const match = LANGUAGE_BLOCK.exec(blockKey);
      if (!match) continue;
      const label = `${name}${blockKey}`;
      if (!isPlainObject(block)) {
        issues.push({ layer: label, key: "", value: block, reason: "notObject" });
        continue;
      }
      // Every block is checked, so a mistake shows up before that language is opened.
      pass(block, name, label, true, match[1] === language);
    }
  }

  for (const issue of issues) if (issue.key) issue.used = structuredClone(values[issue.key]);
  return { values, issues };
}
