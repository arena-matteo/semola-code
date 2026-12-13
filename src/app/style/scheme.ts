// Color theme (m1-themes, THINK decision 4; before it m1-workbench-layout's color scheme): the
// family comes from `ui.theme` (default Semola Classic), the light or dark variant from
// `ui.colorScheme` ("system" | "light" | "dark", default "system"), else the OS preference through
// prefers-color-scheme, followed live. A family that is unknown or lacks the variant falls back
// to Semola Classic's. The palette is applied as CSS custom properties on the document root.
import { logEvent, type EventFields } from "../../lib/log";
import { BUNDLED_FAMILIES, DEFAULT_FAMILY, type ThemeFamily } from "./bundled-themes";
import { cssVariable, type Palette, type Scheme } from "./tokens";
import { PALETTE_KEYS, type Theme } from "./themes";

export type SchemeSetting = "system" | "light" | "dark";
export type SchemeSource = "system" | "setting";

/** Keys in settings.json. */
export const SCHEME_SETTING = "ui.colorScheme";
export const THEME_SETTING = "ui.theme";

/** A valid setting value, or "system" for anything else (absent, wrong type, unknown word). */
export function parseSchemeSetting(value: unknown): SchemeSetting {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveScheme(setting: SchemeSetting, prefersDark: boolean): Scheme {
  if (setting === "system") return prefersDark ? "dark" : "light";
  return setting;
}

/** The theme of `familyId` for `scheme`, else Semola Classic's (`fallback` true). */
export function resolveTheme(
  families: readonly ThemeFamily[],
  familyId: string,
  scheme: Scheme,
): { theme: Theme; fallback: boolean } {
  const own = families.find((f) => f.id === familyId)?.variants[scheme];
  if (own) return { theme: own, fallback: false };
  const base = families.find((f) => f.id === DEFAULT_FAMILY) ?? BUNDLED_FAMILIES[0]!;
  return { theme: base.variants[scheme]!, fallback: true };
}

/** Sets every token as a CSS variable, plus `color-scheme` and `data-scheme`, on `root`. */
export function applyPalette(root: HTMLElement, scheme: Scheme, palette?: Palette): void {
  const colors = palette ?? resolveTheme(BUNDLED_FAMILIES, DEFAULT_FAMILY, scheme).theme.palette;
  for (const token of PALETTE_KEYS) root.style.setProperty(cssVariable(token), colors[token]);
  root.style.colorScheme = scheme;
  root.dataset.scheme = scheme;
}

type Media = Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;

function systemMedia(): Media | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
}

export interface ThemeState {
  scheme: Scheme;
  source: SchemeSource;
  /** The family asked for (setting or preview). */
  family: string;
  /** The theme applied. */
  theme: string;
  fallback: boolean;
}

export interface SchemeController {
  /** Applies a new value of the `ui.colorScheme` setting. */
  setSetting(value: unknown): void;
  /** Applies a new value of the `ui.theme` setting. */
  setFamily(value: unknown): void;
  /** Shows a family without saving it; null ends the preview. */
  preview(family: string | null): void;
  /** Replaces the user families (bundled ones are always there and come first). */
  setUserFamilies(families: readonly ThemeFamily[]): void;
  /** Bundled families, then the user's whose id no bundled family has. */
  families(): readonly ThemeFamily[];
  /** The family of the `ui.theme` setting. */
  family(): string;
  current(): ThemeState;
  /** Calls `listener` after every update, previews included (the syntax palettes follow). */
  onChange(listener: (state: ThemeState) => void): () => void;
  dispose(): void;
}

/**
 * Applies the theme now (system scheme and Semola Classic until the settings arrive) and again
 * whenever a setting, the preview or, under "system", the OS preference changes. Each change is
 * logged once as `ui.theme {family, theme, scheme, source, fallback}`.
 */
export function createSchemeController(
  options: {
    root?: HTMLElement;
    media?: Media | null;
    log?: (name: string, fields?: EventFields) => unknown;
  } = {},
): SchemeController {
  const root = options.root ?? document.documentElement;
  const media = options.media === undefined ? systemMedia() : options.media;
  const log = options.log ?? logEvent;
  let setting: SchemeSetting = "system";
  let family = DEFAULT_FAMILY;
  let previewing: string | null = null;
  let all: readonly ThemeFamily[] = BUNDLED_FAMILIES;
  let state: ThemeState | null = null;
  let logged: ThemeState | null = null;
  const listeners = new Set<(state: ThemeState) => void>();

  const update = () => {
    const source: SchemeSource = setting === "system" ? "system" : "setting";
    const scheme = resolveScheme(setting, media?.matches ?? false);
    const asked = previewing ?? family;
    const { theme, fallback } = resolveTheme(all, asked, scheme);
    const next: ThemeState = { scheme, source, family: asked, theme: theme.name, fallback };
    applyPalette(root, scheme, theme.palette);
    state = next;
    for (const listener of listeners) listener({ ...next });
    // A preview is not logged at every row (the pick's outcome is, as theme.pick); a change is
    // logged once, also when a preview ends on another theme than the last one logged.
    if (previewing !== null) return;
    const same =
      logged !== null &&
      logged.scheme === next.scheme &&
      logged.source === next.source &&
      logged.family === next.family &&
      logged.theme === next.theme;
    if (!same) {
      logged = next;
      log("ui.theme", { ...next });
    }
  };
  const onSystemChange = () => {
    if (setting === "system") update();
  };

  media?.addEventListener("change", onSystemChange);
  update();

  return {
    setSetting(value) {
      setting = parseSchemeSetting(value);
      update();
    },
    setFamily(value) {
      family = typeof value === "string" && value !== "" ? value : DEFAULT_FAMILY;
      update();
    },
    preview(id) {
      previewing = id;
      update();
    },
    setUserFamilies(user) {
      const bundled = new Set(BUNDLED_FAMILIES.map((f) => f.id));
      all = [...BUNDLED_FAMILIES, ...user.filter((f) => !bundled.has(f.id))];
      update();
    },
    families: () => all,
    family: () => family,
    current: () => ({ ...state! }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => media?.removeEventListener("change", onSystemChange),
  };
}

let active: SchemeController | null = null;

/** The app's theme controller (set by App.svelte), for the Color Theme… command. */
export function activeThemeController(): SchemeController | null {
  return active;
}

export function setActiveThemeController(controller: SchemeController | null): void {
  active = controller;
}
