// The app's settings store (m1-settings-layering, THINK decisions 5-6): the user layer is
// settings.json in the data dir; the color scheme and the UI language follow the store's change
// events; issues become Svelte state for the status bar and are logged once each as
// `settings.invalid {layer, setting, value, reason, used}` (not `key`: the Rust redactor hides fields
// named like secrets, and `key` is one of them).
import { readSettings, writeSettings } from "../ipc/app";
import { logEvent, type EventFields } from "../log";
import { setCurrentIssues } from "./issues.svelte";
import type { SettingsIssue } from "./resolve";
import type { SettingsIo, SettingsStore } from "./store";

export const realSettingsIo: SettingsIo = {
  read: () => readSettings(),
  write: (json) => writeSettings(json),
};

let active: SettingsStore | null = null;

/** The store the app is using, for code outside the component tree (the language switch). */
export function activeSettingsStore(): SettingsStore | null {
  return active;
}

export function setActiveSettingsStore(store: SettingsStore | null): void {
  active = store;
}

interface Follower {
  setSetting(value: unknown): void;
}

/**
 * Applies `key` of `store` to each follower now and on every change, publishes the issues and logs
 * each new one once. Returns the function that stops all of it.
 */
export function connectSettings(
  store: SettingsStore,
  followers: Record<string, Follower>,
  log: (
    name: string,
    fields?: EventFields,
    level?: "info" | "warn" | "error",
  ) => unknown = logEvent,
): () => void {
  const stops: (() => void)[] = [];
  for (const [key, follower] of Object.entries(followers)) {
    follower.setSetting(store.get(key));
    stops.push(store.onChange(key, (value) => follower.setSetting(value)));
  }
  const logged = new Set<string>();
  const publish = (issues: readonly SettingsIssue[]) => {
    setCurrentIssues(issues);
    for (const issue of issues) {
      const id = JSON.stringify([issue.layer, issue.key, issue.value, issue.reason]);
      if (logged.has(id)) continue;
      logged.add(id);
      const { layer, key, value, reason, used } = issue;
      log("settings.invalid", { layer, setting: key, value, reason, used }, "warn");
    }
  };
  publish(store.issues());
  stops.push(store.onIssues(publish));
  return () => {
    for (const stop of stops) stop();
    setCurrentIssues([]);
  };
}
