// Settings store (m1-settings-layering, THINK decision 4): holds the layers, the resolved values
// and the issues, and tells listeners when a resolved value really changes. The user layer is
// settings.json in the data dir; the workspace layer is set by callers (owner decision: no
// storage yet). `update` writes one key of settings.json: the file is read first and written only
// when it holds a JSON object, keeping every other key, so a broken file is never overwritten.
import { resolveSettings, type LayerName, type Layers, type SettingsIssue } from "./resolve";
import { SCHEMA, type SettingsSchema } from "./schema";
import { isPlainObject, validate } from "./validate";

export interface SettingsIo {
  read: () => Promise<unknown>;
  write: (json: Record<string, unknown>) => Promise<void>;
}

/** Why `update` did not save: the file is not a JSON object, the value is invalid, or I/O failed. */
export class SettingsWriteError extends Error {
  constructor(
    readonly reason: "notObject" | "invalid" | "io",
    readonly cause?: unknown,
  ) {
    super(`settings not saved: ${reason}`);
  }
}

export type ChangeListener = (value: unknown, key: string) => void;
export type IssuesListener = (issues: readonly SettingsIssue[]) => void;

export interface SettingsStore {
  get(key: string): unknown;
  /** The value for a language, its "[lang]" blocks applied, whatever `setLanguage` says. */
  getFor(key: string, language: string): unknown;
  values(): Readonly<Record<string, unknown>>;
  issues(): readonly SettingsIssue[];
  /** Calls `listener` whenever the resolved value of `key` (or of any key, for "*") changes. */
  onChange(key: string, listener: ChangeListener): () => void;
  onIssues(listener: IssuesListener): () => void;
  /** Calls `listener` after every change of a layer or of the language, even when no value changes. */
  onLayers(listener: () => void): () => void;
  setLayer(name: LayerName, json: unknown): void;
  setLanguage(language: string | null): void;
  /** Reads the user layer; on failure the layer stays as it was and the error is rethrown. */
  load(): Promise<void>;
  /** A copy of a layer as last set or loaded (undefined when it was never set). */
  layer(name: LayerName): unknown;
  /** Sets `key` in the user layer at once and saves it; rejects with a SettingsWriteError. */
  update(key: string, value: unknown): Promise<void>;
  /** Removes `key` from the user layer at once and saves it; rejects with a SettingsWriteError. */
  reset(key: string): Promise<void>;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
    );
  }
  return false;
}

export function createSettingsStore(
  io: SettingsIo,
  schema: SettingsSchema = SCHEMA,
): SettingsStore {
  const layers: Layers = {};
  let language: string | null = null;
  let state = resolveSettings(layers, language, schema);
  const listeners = new Map<string, Set<ChangeListener>>();
  const issueListeners = new Set<IssuesListener>();
  const layerListeners = new Set<() => void>();

  // Values per language, until a layer changes.
  const byLanguage = new Map<string, Record<string, unknown>>();

  const recompute = () => {
    const before = state;
    byLanguage.clear();
    state = resolveSettings(layers, language, schema);
    for (const key of Object.keys(state.values)) {
      if (deepEqual(before.values[key], state.values[key])) continue;
      for (const name of [key, "*"]) {
        for (const listener of [...(listeners.get(name) ?? [])]) listener(state.values[key], key);
      }
    }
    if (!deepEqual(before.issues, state.issues)) {
      for (const listener of [...issueListeners]) listener(state.issues);
    }
    for (const listener of [...layerListeners]) listener();
  };

  /**
   * Applies `change` to the user layer at once, then re-reads settings.json and writes it back with
   * the same change, only when the file holds a JSON object (other keys kept).
   */
  const writeUser = async (change: (object: Record<string, unknown>) => void) => {
    const current: Record<string, unknown> = isPlainObject(layers.user)
      ? structuredClone(layers.user)
      : {};
    change(current);
    store.setLayer("user", current);
    let file: unknown;
    try {
      file = await io.read();
    } catch (error) {
      throw new SettingsWriteError("io", error);
    }
    if (!isPlainObject(file)) throw new SettingsWriteError("notObject");
    const next = structuredClone(file);
    change(next);
    try {
      await io.write(next);
    } catch (error) {
      throw new SettingsWriteError("io", error);
    }
    store.setLayer("user", next);
  };

  const store: SettingsStore = {
    get: (key) => state.values[key],
    getFor(key, id) {
      let values = byLanguage.get(id);
      if (!values) {
        values = resolveSettings(layers, id, schema).values;
        byLanguage.set(id, values);
      }
      return values[key];
    },
    values: () => state.values,
    issues: () => state.issues,
    onChange(key, listener) {
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    onIssues(listener) {
      issueListeners.add(listener);
      return () => issueListeners.delete(listener);
    },
    onLayers(listener) {
      layerListeners.add(listener);
      return () => layerListeners.delete(listener);
    },
    setLayer(name, json) {
      layers[name] = structuredClone(json);
      recompute();
    },
    setLanguage(next) {
      if (next === language) return;
      language = next;
      recompute();
    },
    async load() {
      store.setLayer("user", await io.read());
    },
    layer: (name) => structuredClone(layers[name]),
    async update(key, value) {
      const spec = schema.settings[key];
      if (spec && validate(value, spec)) throw new SettingsWriteError("invalid");
      await writeUser((object) => {
        object[key] = structuredClone(value);
      });
    },
    async reset(key) {
      await writeUser((object) => {
        delete object[key];
      });
    },
  };
  return store;
}
