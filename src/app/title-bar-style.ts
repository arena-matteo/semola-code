// Which title bar the window has (m1-title-bar, THINK decisions 6, 7 and 13): the setting
// window.titleBarStyle, `custom` (the bar drawn by the app, default) or `native` (the system's
// decorations). Rust reads it when it creates the window (src-tauri/src/lib.rs), because under
// KWin Wayland decorations added to a window already shown never appear: a change therefore takes
// effect at the next start, and until then the bar in use stays, so the window never loses both.
// macOS always keeps its native buttons over our bar: the setting has no effect there.
import { writable, type Readable } from "svelte/store";

export const TITLE_BAR_SETTING = "window.titleBarStyle";
export type TitleBarStyle = "custom" | "native";

const style = writable<TitleBarStyle>("custom");
const next = writable<TitleBarStyle | null>(null);
/** The title bar in use, for the workbench: it hides its own bar when `native`. */
export const titleBarStyle: Readable<TitleBarStyle> = style;
/** The title bar of the next start when it differs from the one in use, else null. */
export const titleBarNext: Readable<TitleBarStyle | null> = next;

export interface TitleBarController {
  /** The bar the window was created with (Rust read the setting): from the window itself. */
  setStart(style: TitleBarStyle): void;
  /** Follows the setting; a value other than the bar in use waits for the next start. */
  setSetting(value: unknown): void;
  /** The OS, once the app knows it. */
  setPlatform(os: string): void;
  current(): TitleBarStyle;
}

/** The style a setting value stands for: an invalid value counts as `custom`, as in Rust. */
export function parseTitleBarStyle(value: unknown, mac: boolean): TitleBarStyle {
  return !mac && value === "native" ? "native" : "custom";
}

export function createTitleBarController(options: {
  log: (
    name: string,
    fields: { style: TitleBarStyle; next?: TitleBarStyle; platform: string },
  ) => unknown;
  mac: boolean;
}): TitleBarController {
  let current: TitleBarStyle | null = null;
  let wanted: TitleBarStyle | null = null;
  let platform: string | null = null;
  const logStart = () => {
    if (current !== null && platform !== null)
      options.log("window.titleBar", { style: current, platform });
  };
  return {
    setStart(started) {
      if (current !== null) return;
      current = options.mac ? "custom" : started;
      // Rust read the same setting: until it changes, the bar in use is the one wanted.
      wanted = current;
      style.set(current);
      next.set(null);
      logStart();
    },
    setSetting(value) {
      const chosen = parseTitleBarStyle(value, options.mac);
      const before = wanted;
      wanted = chosen;
      // Before the window's bar is known there is nothing to compare with.
      if (current === null || chosen === before) return;
      next.set(chosen === current ? null : chosen);
      if (platform !== null)
        options.log("window.titleBar", { style: current, next: chosen, platform });
    },
    setPlatform(os) {
      if (platform !== null) return;
      platform = os;
      logStart();
    },
    current: () => current ?? "custom",
  };
}
