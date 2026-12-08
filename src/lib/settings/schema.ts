// Types and access for src/lib/settings/schema.json, the single source of the settings'
// defaults, allowed values and scopes (m1-settings-layering, THINK decision 1).
import schemaJson from "./schema.json";

export type SettingType = "string" | "boolean" | "integer" | "number" | "array" | "object";
/** application: user layer only; window: user and workspace; language: also in "[lang]" blocks. */
export type SettingScope = "application" | "window" | "language";

export interface SettingSpec {
  type: SettingType;
  default: unknown;
  enum?: readonly unknown[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  scope: SettingScope;
  /** i18n key of the title shown in the settings editor. */
  title: string;
  /** i18n key of the description. */
  description: string;
  /** i18n key of the label of each enum value (keyed by the value as a string). */
  enumLabels?: Readonly<Record<string, string>>;
}

export interface SettingsSchema {
  settings: Readonly<Record<string, SettingSpec>>;
}

export const SCHEMA = schemaJson as unknown as SettingsSchema;

/** The default value of every setting in `schema`. */
export function defaults(schema: SettingsSchema = SCHEMA): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(schema.settings).map(([key, spec]) => [key, structuredClone(spec.default)]),
  );
}
