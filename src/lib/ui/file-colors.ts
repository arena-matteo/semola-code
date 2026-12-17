// The colors of files and folders (m1-file-icons, THINK decisions 3 and 4): each category has the
// syntax palette's color, else the theme's, moved toward black or white until it can be read on
// every background it is drawn on.

/** The categories in use: the palette's category and the theme's token of each. */
export const FILE_CATEGORIES = {
  attribute: ["attribute", "attribute"],
  comment: ["comment", "comment"],
  control: ["control-keyword", "control"],
  function: ["function-call", "function"],
  heading: ["heading", "heading"],
  invalid: ["invalid", "invalid"],
  keyword: ["keyword", "keyword"],
  link: ["link", "link"],
  number: ["number", "number"],
  property: ["property", "property"],
  string: ["string", "string"],
  tag: ["tag", "tag"],
  type: ["type", "type"],
} as const;

/** `text` is the plain color of the surface. */
export type FileCategory = keyof typeof FILE_CATEGORIES | "text";

export interface Surface {
  /** The variables of its background and its text. */
  background: string;
  /** Another background it has, as the active tab. */
  active?: string;
  text: string;
  /** Translucent colors laid over the background: hover, selection. */
  overlays: readonly Overlay[];
}

export interface Overlay {
  color: string;
  alpha: number;
}

/** The explorer's rows; the overlays are those of Explorer.svelte. */
export const SIDEBAR: Surface = {
  background: "--wb-sidebar-bg",
  text: "--wb-sidebar-text",
  overlays: [
    { color: "#7f7f7f", alpha: 0.12 },
    { color: "#0a84ff", alpha: 0.2 },
  ],
};

/** The editor's tabs (TabStrip.svelte). */
export const TABS: Surface = {
  background: "--wb-tabs-bg",
  active: "--wb-tab-active-bg",
  text: "--wb-tab-text",
  overlays: [],
};

/** The smallest contrast of a name with its background (WCAG 2, AA). */
export const MIN_CONTRAST = 4.5;

type Rgb = readonly [number, number, number];

function parse(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  const at = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return [at(0), at(2), at(4)];
}

const toHex = (rgb: Rgb) => `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;

const mix = (a: Rgb, b: Rgb, part: number): Rgb => {
  const at = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * part);
  return [at(0), at(1), at(2)];
};

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The backgrounds of a surface: plain, then under each overlay. */
function backgroundsOf(base: Rgb, overlays: readonly Overlay[]): Rgb[] {
  return [base, ...overlays.map((o) => mix(base, parse(o.color) ?? base, o.alpha))];
}

/**
 * `color` as it is where it can be read, else the nearest step toward black (on a light
 * background) or white that can: the hue stays, also in themes whose own text is faint.
 */
function readable(color: Rgb, backgrounds: readonly Rgb[]): Rgb {
  const end: Rgb = luminance(backgrounds[0]!) > 0.18 ? [0, 0, 0] : [255, 255, 255];
  for (let step = 0; step < 20; step++) {
    const next = mix(color, end, step / 20);
    if (backgrounds.every((b) => contrast(next, b) >= MIN_CONTRAST)) return next;
  }
  return end;
}

interface Place {
  text: Rgb;
  backgrounds: Rgb[];
}

function placeOf(read: (variable: string) => string, surface: Surface): Place | null {
  const background = parse(read(surface.background));
  const text = parse(read(surface.text));
  if (!background || !text) return null;
  const active = surface.active ? parse(read(surface.active)) : null;
  const backgrounds = backgroundsOf(background, surface.overlays);
  if (active) backgrounds.push(active);
  return { text, backgrounds };
}

/**
 * The color of each category on `surface`, reading the theme's CSS variables through `read`;
 * null where the theme is not known (the text keeps its color).
 */
export function fileColors(
  read: (variable: string) => string,
  surface: Surface = SIDEBAR,
): Record<FileCategory, string> | null {
  const place = placeOf(read, surface);
  if (!place) return null;
  const { text, backgrounds } = place;
  const colors: Partial<Record<FileCategory, string>> = {
    text: toHex(readable(text, backgrounds)),
  };
  for (const [name, [category, token]] of Object.entries(FILE_CATEGORIES)) {
    const own = parse(read(`--wb-syntax-c-${category}`)) ?? parse(read(`--wb-syntax-${token}`));
    colors[name as FileCategory] = toHex(readable(own ?? text, backgrounds));
  }
  return colors as Record<FileCategory, string>;
}

/** How much of the background the name of a hidden entry takes, at most. */
const FADE = 0.4;

/** `fileColors` for hidden entries: faded toward the background as far as they can be read. */
export function faintColors(
  read: (variable: string) => string,
  surface: Surface = SIDEBAR,
): Record<FileCategory, string> | null {
  const colors = fileColors(read, surface);
  const place = placeOf(read, surface);
  if (!colors || !place) return null;
  const { backgrounds } = place;
  const faint = (value: string): string => {
    const color = parse(value)!;
    for (let step = 8; step > 0; step--) {
      const next = mix(color, backgrounds[0]!, (FADE * step) / 8);
      if (backgrounds.every((b) => contrast(next, b) >= MIN_CONTRAST)) return toHex(next);
    }
    return value;
  };
  return Object.fromEntries(
    Object.entries(colors).map(([name, value]) => [name, faint(value)]),
  ) as Record<FileCategory, string>;
}

/**
 * The colors of the page as an inline style: `--file-<category>: <color>`, and
 * `--file-<category>-faint` for hidden entries.
 */
export function fileColorStyle(
  surface: Surface = SIDEBAR,
  root: HTMLElement = document.documentElement,
): string {
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name);
  const list = (colors: Record<FileCategory, string> | null, suffix: string) =>
    Object.entries(colors ?? {}).map(([name, color]) => `--file-${name}${suffix}: ${color}`);
  return [
    ...list(fileColors(read, surface), ""),
    ...list(faintColors(read, surface), "-faint"),
  ].join("; ");
}

/** Calls `changed` at each change of theme or palette; returns how to stop. */
export function followTheme(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "data-scheme"],
  });
  // A syntax palette is a style sheet in the head (m1-syntax-palettes).
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
