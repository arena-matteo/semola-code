// The terminal's colors (m1-terminal-panel, THINK decision 2): background, text, cursor and
// selection from the theme's tokens; the 16 ANSI colors are fixed sets for light and dark
// (VS Code's defaults), since the themes have no ANSI tokens yet.

export interface TerminalColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

type Ansi = Omit<
  TerminalColors,
  "background" | "foreground" | "cursor" | "cursorAccent" | "selectionBackground"
>;

export const ANSI: Readonly<Record<"light" | "dark", Readonly<Ansi>>> = {
  light: {
    black: "#000000",
    red: "#cd3131",
    green: "#107c10",
    yellow: "#949800",
    blue: "#0451a5",
    magenta: "#bc05bc",
    cyan: "#0598bc",
    white: "#555555",
    brightBlack: "#666666",
    brightRed: "#cd3131",
    brightGreen: "#14ce14",
    brightYellow: "#b5ba00",
    brightBlue: "#0451a5",
    brightMagenta: "#bc05bc",
    brightCyan: "#0598bc",
    brightWhite: "#a5a5a5",
  },
  dark: {
    black: "#000000",
    red: "#cd3131",
    green: "#0dbc79",
    yellow: "#e5e510",
    blue: "#2472c8",
    magenta: "#bc3fbc",
    cyan: "#11a8cd",
    white: "#e5e5e5",
    brightBlack: "#666666",
    brightRed: "#f14c4c",
    brightGreen: "#23d18b",
    brightYellow: "#f5f543",
    brightBlue: "#3b8eea",
    brightMagenta: "#d670d6",
    brightCyan: "#29b8db",
    brightWhite: "#e5e5e5",
  },
};

const FALLBACK = {
  light: { bg: "#ffffff", fg: "#1f1f1f", accent: "#0a64d8", selection: "#b3d4fc" },
  dark: { bg: "#1e1e1e", fg: "#d4d4d4", accent: "#3b8eea", selection: "#264f78" },
};

/** The colors for `scheme`, reading the theme's CSS variables through `read`. */
export function terminalColors(
  scheme: "light" | "dark",
  read: (variable: string) => string,
): TerminalColors {
  const f = FALLBACK[scheme];
  const v = (name: string, fallback: string) => read(name).trim() || fallback;
  const background = v("--wb-panel-bg", f.bg);
  return {
    background,
    foreground: v("--wb-panel-text", f.fg),
    cursor: v("--wb-accent", f.accent),
    cursorAccent: background,
    selectionBackground: v("--wb-selection-bg", f.selection),
    ...ANSI[scheme],
  };
}

/** The colors of the page's current theme. */
export function currentColors(root: HTMLElement = document.documentElement): TerminalColors {
  const scheme = root.dataset.scheme === "dark" ? "dark" : "light";
  const style = getComputedStyle(root);
  return terminalColors(scheme, (name) => style.getPropertyValue(name));
}
