// Model of the settings editor (m1-settings-ui, THINK decisions 1-4): one row per schema setting,
// in schema order, with the control derived from its schema entry, its labels through i18n keys,
// the value in effect, the user value, whether it is modified, and its issue. Search matches every
// word against the key, the title, the description and the enum labels, in the current language
// and in English.
import { t } from "../i18n";
import { CATALOGS } from "../i18n/locales";
import type { SettingsIssue } from "./resolve";
import {
  SCHEMA,
  SECTIONS,
  type SettingSection,
  type SettingSpec,
  type SettingsSchema,
} from "./schema";
import { isPlainObject, validate, type InvalidReason } from "./validate";

/** select: enum, or choices given by the app; checkbox: boolean; number: integer or number; text: string; json: edit in settings.json. */
export type Control = "select" | "checkbox" | "number" | "text" | "json";

export interface SettingOption {
  value: unknown;
  label: string;
}

/**
 * The values to choose from, per key, for text settings whose values are known only while the app
 * runs (the color themes). A key without any keeps its text field.
 */
export type Choices = Readonly<Record<string, readonly SettingOption[]>>;

export interface SettingRow {
  key: string;
  spec: SettingSpec;
  control: Control;
  title: string;
  description: string;
  options: SettingOption[];
  /** The value in effect. */
  value: unknown;
  /** True when the user layer sets the key (valid or not). */
  modified: boolean;
  userValue: unknown;
  /** The first issue about this key in the user layer, if any. */
  issue: SettingsIssue | null;
}

export interface FormSource {
  values(): Readonly<Record<string, unknown>>;
  issues(): readonly SettingsIssue[];
  layer(name: "user"): unknown;
}

export function controlFor(spec: SettingSpec): Control {
  if (spec.enum) return "select";
  switch (spec.type) {
    case "boolean":
      return "checkbox";
    case "integer":
    case "number":
      return "number";
    case "string":
      return "text";
    default:
      return "json";
  }
}

const english = (key: string): string => (CATALOGS.en as Record<string, string>)[key] ?? key;

function enumLabelKey(spec: SettingSpec, value: unknown): string | undefined {
  return spec.enumLabels?.[String(value)];
}

/** The choices, and the value in effect when it is not one of them (a theme no longer there). */
function withValue(choices: readonly SettingOption[], value: unknown): SettingOption[] {
  const known = choices.some((choice) => choice.value === value);
  return known ? [...choices] : [...choices, { value, label: String(value) }];
}

export function buildRows(
  source: FormSource,
  schema: SettingsSchema = SCHEMA,
  choices: Choices = {},
): SettingRow[] {
  const values = source.values();
  const issues = source.issues();
  const user = source.layer("user");
  const userObject = isPlainObject(user) ? user : {};
  return Object.entries(schema.settings).map(([key, spec]) => {
    const modified = Object.prototype.hasOwnProperty.call(userObject, key);
    const own = choices[key] ?? [];
    return {
      key,
      spec,
      control: own.length > 0 ? "select" : controlFor(spec),
      title: t(spec.title),
      description: t(spec.description),
      options:
        own.length > 0
          ? withValue(own, values[key])
          : (spec.enum ?? []).map((value) => {
              const labelKey = enumLabelKey(spec, value);
              return { value, label: labelKey ? t(labelKey) : String(value) };
            }),
      value: values[key],
      modified,
      userValue: modified ? userObject[key] : undefined,
      issue: issues.find((issue) => issue.layer === "user" && issue.key === key) ?? null,
    };
  });
}

/** Everything a search can match for `row`: key, title, description, enum labels and values, in the current language and English. */
export function searchText(row: SettingRow): string {
  const { spec } = row;
  const parts = [
    row.key,
    row.title,
    row.description,
    english(spec.title),
    english(spec.description),
  ];
  for (const option of row.options) {
    parts.push(option.label, String(option.value));
    const labelKey = enumLabelKey(spec, option.value);
    if (labelKey) parts.push(english(labelKey));
  }
  return parts.join("\n").toLowerCase();
}

/** The rows matching every word of `query` (all rows for an empty query). */
export function filterRows(rows: readonly SettingRow[], query: string): SettingRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const text = searchText(row);
    return words.every((word) => text.includes(word));
  });
}

export type Parsed = { ok: true; value: unknown } | { ok: false; reason: InvalidReason };

/** Turns what a text or number field holds into a value, checked against `spec`. */
export function parseInput(spec: SettingSpec, raw: string): Parsed {
  let value: unknown = raw;
  if (spec.type === "integer" || spec.type === "number") {
    const text = raw.trim();
    value = text === "" ? Number.NaN : Number(text);
  }
  const reason = validate(value, spec);
  return reason ? { ok: false, reason } : { ok: true, value };
}

export interface SettingGroup {
  section: SettingSection;
  rows: SettingRow[];
}

/**
 * The rows by section, in the sections' order (rows keep their order inside); sections without
 * rows are left out. A row without a section goes to "advanced".
 */
export function groupRows(rows: readonly SettingRow[]): SettingGroup[] {
  return SECTIONS.map((section) => ({
    section,
    rows: rows.filter((row) => (row.spec.section ?? "advanced") === section),
  })).filter((group) => group.rows.length > 0);
}
