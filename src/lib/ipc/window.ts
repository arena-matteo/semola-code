// The app window's own controls (m1-title-bar, THINK decisions 2 and 5): the title bar drawn by
// the app minimizes, maximizes, restores and closes the window and follows its maximized and
// focused state. Each call is safe outside Tauri (tests, a plain browser): it does nothing.
import { getCurrentWindow } from "@tauri-apps/api/window";

export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  /** Asks to close: the unsaved-changes question comes first, as for the system's close. */
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  /** Whether the window has the system's title bar (window.titleBarStyle at start). */
  isDecorated(): Promise<boolean>;
  /** Calls `handler` after each resize (maximize and restore included); returns the unlisten. */
  onResized(handler: () => void): Promise<() => void>;
  onFocusChanged(handler: (focused: boolean) => void): Promise<() => void>;
}

const nothing = () => undefined;

async function safely<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

/** The controls of the current Tauri window. */
export const windowControls: WindowControls = {
  minimize: () => safely(() => getCurrentWindow().minimize(), undefined),
  toggleMaximize: () => safely(() => getCurrentWindow().toggleMaximize(), undefined),
  close: () => safely(() => getCurrentWindow().close(), undefined),
  isMaximized: () => safely(() => getCurrentWindow().isMaximized(), false),
  isDecorated: () => safely(() => getCurrentWindow().isDecorated(), false),
  onResized: (handler) => safely(() => getCurrentWindow().onResized(() => handler()), nothing),
  onFocusChanged: (handler) =>
    safely(() => getCurrentWindow().onFocusChanged((event) => handler(event.payload)), nothing),
};
