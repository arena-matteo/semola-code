// Color scheme: the optional `ui.colorScheme` setting ("system" | "light" | "dark", default
// "system"), else the OS preference through prefers-color-scheme, followed live. The palette is
// applied as CSS custom properties on the document root.
import { logEvent, type EventFields } from "../../lib/log";
import { PALETTES, cssVariable, type Palette, type Scheme } from "./tokens";

export type SchemeSetting = "system" | "light" | "dark";
export type SchemeSource = "system" | "setting";

/** Key in settings.json. */
export const SCHEME_SETTING = "ui.colorScheme";

/** A valid setting value, or "system" for anything else (absent, wrong type, unknown word). */
export function parseSchemeSetting(value: unknown): SchemeSetting {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveScheme(setting: SchemeSetting, prefersDark: boolean): Scheme {
  if (setting === "system") return prefersDark ? "dark" : "light";
  return setting;
}

/** Sets every token as a CSS variable, plus `color-scheme` and `data-scheme`, on `root`. */
export function applyPalette(root: HTMLElement, scheme: Scheme): void {
  const palette = PALETTES[scheme];
  for (const token of Object.keys(palette) as (keyof Palette)[]) {
    root.style.setProperty(cssVariable(token), palette[token]);
  }
  root.style.colorScheme = scheme;
  root.dataset.scheme = scheme;
}

type Media = Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;

function systemMedia(): Media | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
}

export interface SchemeController {
  /** Applies a new value of the `ui.colorScheme` setting. */
  setSetting(value: unknown): void;
  current(): { scheme: Scheme; source: SchemeSource };
  dispose(): void;
}

/**
 * Applies the scheme now (setting "system" until `setSetting` is called) and again whenever the
 * setting or, under "system", the OS preference changes. Each change is logged once as
 * `ui.colorScheme {scheme, source}`.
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
  let state: { scheme: Scheme; source: SchemeSource } | null = null;

  const update = () => {
    const source: SchemeSource = setting === "system" ? "system" : "setting";
    const scheme = resolveScheme(setting, media?.matches ?? false);
    if (state && state.scheme === scheme && state.source === source) return;
    state = { scheme, source };
    applyPalette(root, scheme);
    log("ui.colorScheme", { scheme, source });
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
    current: () => ({ ...state! }),
    dispose: () => media?.removeEventListener("change", onSystemChange),
  };
}
