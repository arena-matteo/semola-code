// Design tokens of the Xcode-like workbench style: one light and one dark palette with the
// same keys. Values are inspired by macOS/Xcode system colors; no Apple asset is used.
// m1-themes turns these into the default theme.

export type Scheme = "light" | "dark";

export interface Palette {
  activityBg: string;
  activityIcon: string;
  activityActiveBg: string;
  sidebarBg: string;
  sidebarText: string;
  sidebarMuted: string;
  editorBg: string;
  editorText: string;
  editorMuted: string;
  gutterBg: string;
  gutterText: string;
  activeLineBg: string;
  selectionBg: string;
  cursor: string;
  matchBracketBg: string;
  foldPlaceholderBg: string;
  tabsBg: string;
  tabActiveBg: string;
  tabText: string;
  panelBg: string;
  panelText: string;
  panelMuted: string;
  segmentBg: string;
  segmentActiveBg: string;
  segmentText: string;
  segmentMuted: string;
  statusBg: string;
  statusText: string;
  border: string;
  accent: string;
  iconExplorer: string;
  iconSearch: string;
  portableDot: string;
  notPortableDot: string;
  warningBg: string;
  warningText: string;
  warningBorder: string;
  // Syntax colors (m1-syntax-highlighting), drawn on the editor and active-line backgrounds; Modern
  // style chosen by the owner, our own values. m1-themes replaces them per theme.
  syntaxKeyword: string;
  syntaxControl: string;
  syntaxString: string;
  syntaxNumber: string;
  syntaxComment: string;
  syntaxType: string;
  syntaxFunction: string;
  syntaxVariable: string;
  syntaxProperty: string;
  syntaxOperator: string;
  syntaxPunctuation: string;
  syntaxTag: string;
  syntaxAttribute: string;
  syntaxMeta: string;
  syntaxHeading: string;
  syntaxLink: string;
  syntaxInvalid: string;
}

export const PALETTES: Readonly<Record<Scheme, Readonly<Palette>>> = {
  light: {
    activityBg: "#ebebed",
    activityIcon: "#6e6e73",
    activityActiveBg: "#d6e6ff",
    sidebarBg: "#f5f5f7",
    sidebarText: "#1d1d1f",
    sidebarMuted: "#636366",
    editorBg: "#ffffff",
    editorText: "#1d1d1f",
    editorMuted: "#636366",
    gutterBg: "#ffffff",
    gutterText: "#6e6e73",
    activeLineBg: "#f2f6fd",
    selectionBg: "#b3d7ff",
    cursor: "#007aff",
    matchBracketBg: "#d9ead3",
    foldPlaceholderBg: "#e5e5ea",
    tabsBg: "#ececef",
    tabActiveBg: "#ffffff",
    tabText: "#1d1d1f",
    panelBg: "#fafafa",
    panelText: "#1d1d1f",
    panelMuted: "#636366",
    segmentBg: "#e5e5ea",
    segmentActiveBg: "#ffffff",
    segmentText: "#1d1d1f",
    segmentMuted: "#48484a",
    statusBg: "#ececef",
    statusText: "#3a3a3c",
    border: "#d2d2d7",
    accent: "#007aff",
    iconExplorer: "#007aff",
    iconSearch: "#ff9500",
    portableDot: "#34c759",
    notPortableDot: "#ff9500",
    warningBg: "#fff4e0",
    warningText: "#5c3700",
    warningBorder: "#ff9500",
    syntaxKeyword: "#1a39c7",
    syntaxControl: "#a3159c",
    syntaxString: "#a3361a",
    syntaxNumber: "#0f7a55",
    syntaxComment: "#2e7d14",
    syntaxType: "#1d7a8c",
    syntaxFunction: "#74531f",
    syntaxVariable: "#0b3d75",
    syntaxProperty: "#0b3d75",
    syntaxOperator: "#3b3b3d",
    syntaxPunctuation: "#3b3b3d",
    syntaxTag: "#8a1a1a",
    syntaxAttribute: "#c4161c",
    syntaxMeta: "#7d5a1f",
    syntaxHeading: "#1a39c7",
    syntaxLink: "#1d5fbf",
    syntaxInvalid: "#c4161c",
  },
  dark: {
    activityBg: "#232327",
    activityIcon: "#98989d",
    activityActiveBg: "#1c3a5e",
    sidebarBg: "#2a2a2f",
    sidebarText: "#f2f2f7",
    sidebarMuted: "#a1a1a6",
    editorBg: "#1f1f24",
    editorText: "#f2f2f7",
    editorMuted: "#a1a1a6",
    gutterBg: "#1f1f24",
    gutterText: "#8e8e93",
    activeLineBg: "#26272e",
    selectionBg: "#3a4d6e",
    cursor: "#0a84ff",
    matchBracketBg: "#2f4a35",
    foldPlaceholderBg: "#3a3a40",
    tabsBg: "#26262b",
    tabActiveBg: "#1f1f24",
    tabText: "#f2f2f7",
    panelBg: "#232327",
    panelText: "#f2f2f7",
    panelMuted: "#a1a1a6",
    segmentBg: "#34343a",
    segmentActiveBg: "#4a4a52",
    segmentText: "#f2f2f7",
    segmentMuted: "#c7c7cc",
    statusBg: "#26262b",
    statusText: "#d1d1d6",
    border: "#3a3a40",
    accent: "#0a84ff",
    iconExplorer: "#0a84ff",
    iconSearch: "#ff9f0a",
    portableDot: "#30d158",
    notPortableDot: "#ff9f0a",
    warningBg: "#3a2a10",
    warningText: "#ffd9a0",
    warningBorder: "#ff9f0a",
    syntaxKeyword: "#5ea1dc",
    syntaxControl: "#c98ccf",
    syntaxString: "#d3906f",
    syntaxNumber: "#b6cfa4",
    syntaxComment: "#7aab62",
    syntaxType: "#4fc2b0",
    syntaxFunction: "#dedba8",
    syntaxVariable: "#a0d6f8",
    syntaxProperty: "#a0d6f8",
    syntaxOperator: "#d6d6d6",
    syntaxPunctuation: "#d6d6d6",
    syntaxTag: "#5ea1dc",
    syntaxAttribute: "#a0d6f8",
    syntaxMeta: "#dedba8",
    syntaxHeading: "#5ea1dc",
    syntaxLink: "#73b8ef",
    syntaxInvalid: "#f2777a",
  },
};

/** Text tokens and every background they are drawn on (checked for contrast). */
export const TEXT_ON: ReadonlyArray<readonly [keyof Palette, keyof Palette]> = [
  ["sidebarText", "sidebarBg"],
  ["sidebarMuted", "sidebarBg"],
  ["editorText", "editorBg"],
  ["editorMuted", "editorBg"],
  ["gutterText", "gutterBg"],
  ["gutterText", "activeLineBg"],
  ["editorText", "activeLineBg"],
  ["editorText", "selectionBg"],
  ["editorText", "matchBracketBg"],
  ["editorText", "foldPlaceholderBg"],
  ["tabText", "tabActiveBg"],
  ["tabText", "tabsBg"],
  ["panelText", "panelBg"],
  ["panelMuted", "panelBg"],
  ["segmentText", "segmentActiveBg"],
  ["segmentMuted", "segmentBg"],
  ["statusText", "statusBg"],
  ["warningText", "warningBg"],
  ["syntaxKeyword", "editorBg"],
  ["syntaxKeyword", "activeLineBg"],
  ["syntaxControl", "editorBg"],
  ["syntaxControl", "activeLineBg"],
  ["syntaxString", "editorBg"],
  ["syntaxString", "activeLineBg"],
  ["syntaxNumber", "editorBg"],
  ["syntaxNumber", "activeLineBg"],
  ["syntaxComment", "editorBg"],
  ["syntaxComment", "activeLineBg"],
  ["syntaxType", "editorBg"],
  ["syntaxType", "activeLineBg"],
  ["syntaxFunction", "editorBg"],
  ["syntaxFunction", "activeLineBg"],
  ["syntaxVariable", "editorBg"],
  ["syntaxVariable", "activeLineBg"],
  ["syntaxProperty", "editorBg"],
  ["syntaxProperty", "activeLineBg"],
  ["syntaxOperator", "editorBg"],
  ["syntaxOperator", "activeLineBg"],
  ["syntaxPunctuation", "editorBg"],
  ["syntaxPunctuation", "activeLineBg"],
  ["syntaxTag", "editorBg"],
  ["syntaxTag", "activeLineBg"],
  ["syntaxAttribute", "editorBg"],
  ["syntaxAttribute", "activeLineBg"],
  ["syntaxMeta", "editorBg"],
  ["syntaxMeta", "activeLineBg"],
  ["syntaxHeading", "editorBg"],
  ["syntaxHeading", "activeLineBg"],
  ["syntaxLink", "editorBg"],
  ["syntaxLink", "activeLineBg"],
  ["syntaxInvalid", "editorBg"],
  ["syntaxInvalid", "activeLineBg"],
];

/** CSS custom property of a token: `sidebarBg` -> `--wb-sidebar-bg`. */
export function cssVariable(token: keyof Palette): string {
  return `--wb-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`not a #rrggbb color: ${hex}`);
  const [r, g, b] = match.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two #rrggbb colors (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
