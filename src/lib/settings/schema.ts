// The settings schema, the single source of the settings' defaults, allowed values and scopes
// (m1-settings-layering, THINK decision 1). Each module declares its settings in its own
// settings.json, as a contribution (A4, src/lib/contributions); the shell installs them at start.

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
  /** The section of the settings editor (m1-settings-ui CR-001); every real setting has one. */
  section?: SettingSection;
}

/** The settings editor's sections, in their order (m1-settings-ui CR-001, THINK r2 1). */
export const SECTIONS = ["appearance", "editor", "files", "language", "log", "advanced"] as const;
export type SettingSection = (typeof SECTIONS)[number];

/** The i18n key of a section's title. */
export const sectionTitle = (section: SettingSection) => `settingsView.section.${section}`;

export interface SettingsSchema {
  settings: Readonly<Record<string, SettingSpec>>;
}

const settings: Record<string, SettingSpec> = {};

/** Every setting, in contribution order; filled by setSettings. */
export const SCHEMA: SettingsSchema = { settings };

/** Contribution point: replaces the schema's settings in place. */
export function setSettings(specs: Readonly<Record<string, SettingSpec>>): void {
  for (const key of Object.keys(settings)) delete settings[key];
  for (const [key, spec] of Object.entries(specs)) settings[key] = structuredClone(spec);
}

/** The default value of every setting in `schema`. */
export function defaults(schema: SettingsSchema = SCHEMA): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(schema.settings).map(([key, spec]) => [key, structuredClone(spec.default)]),
  );
}
