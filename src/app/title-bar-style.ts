// Which title bar the window has (m1-title-bar, THINK decisions 6 and 7): the setting
// window.titleBarStyle, `custom` (the bar drawn by the app, default) or `native` (the system's
// decorations), applied at once. A way back when a window manager handles a window without
// decorations badly. macOS always keeps its native buttons over our bar: the setting has no effect.
import { writable, type Readable } from "svelte/store";
import type { WindowControls } from "../lib/ipc/window";

export const TITLE_BAR_SETTING = "window.titleBarStyle";
export type TitleBarStyle = "custom" | "native";

const style = writable<TitleBarStyle>("custom");
/** The title bar in use, for the workbench: it hides its own bar when `native`. */
export const titleBarStyle: Readable<TitleBarStyle> = style;

export interface TitleBarController {
  /** Follows the setting; an invalid value counts as `custom` (the settings store reports it). */
  setSetting(value: unknown): void;
  /** The OS, once the app knows it: logs the style in use. */
  setPlatform(os: string): void;
  current(): TitleBarStyle;
}

export function createTitleBarController(options: {
  controls: WindowControls;
  log: (name: string, fields: { style: TitleBarStyle; platform: string }) => unknown;
  mac: boolean;
}): TitleBarController {
  let current: TitleBarStyle = "custom";
  let platform: string | null = null;
  // The window starts without decorations (tauri.conf.json), except on macOS.
  let decorated = options.mac;
  const log = () => {
    if (platform !== null) options.log("window.titleBar", { style: current, platform });
  };
  return {
    setSetting(value) {
      const next: TitleBarStyle = !options.mac && value === "native" ? "native" : "custom";
      if (!options.mac && decorated !== (next === "native")) {
        decorated = next === "native";
        void options.controls.setDecorations(decorated);
      }
      if (next === current) return;
      current = next;
      style.set(next);
      log();
    },
    setPlatform(os) {
      if (platform !== null) return;
      platform = os;
      log();
    },
    current: () => current,
  };
}
