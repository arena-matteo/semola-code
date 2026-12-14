// Builds the outline of the shown document (m1-outline-json-xml, THINK decision 3). The shell
// tells it when the document, its language or the cursor change; it rebuilds 300 ms after the last
// change, with the syntax tree completed to the end of the text (200 ms at most a time, then again
// later), only while the outline is shown, never for large documents.
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { languageById } from "../languages";
import { logEvent } from "../log";
import { buildOutline, outlineFamily, pathAt, TREE_FAMILIES, type OutlineResult } from "./model";
import type { OutlineNode } from "./nodes";

export const REFRESH_MS = 300;
/** How long one attempt may parse before the outline is built from what is ready. */
export const PARSE_MS = 200;

export interface OutlineDocument {
  /** Changes when another document is shown: the expanded nodes start again. */
  key: string | number;
  state: EditorState;
  /** Registry id of the document's language. */
  language: string;
  large: boolean;
}

export type OutlineStatus = "none" | "large" | "unsupported" | "pending" | "ready";

export interface OutlineSnapshot {
  status: OutlineStatus;
  /** The document's key (empty without one). */
  key: string;
  /** The language's name, for "no outline for …". */
  languageName: string;
  result: OutlineResult | null;
  /** Ids of the nodes holding the cursor, outermost first. */
  active: string[];
}

export interface ControllerOptions {
  delay?: number;
  log?: typeof logEvent;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

const EMPTY: OutlineSnapshot = {
  status: "none",
  key: "",
  languageName: "",
  result: null,
  active: [],
};

export class OutlineController {
  private snapshot: OutlineSnapshot = EMPTY;
  private readonly listeners = new Set<(s: OutlineSnapshot) => void>();
  private timer: unknown = null;
  private enabled = false;
  /** Something changed while hidden: build when shown again. */
  private dirty = true;
  private builtTree: unknown = null;
  private builtDoc: unknown = null;
  private lastCount = -1;
  private readonly delay: number;
  private readonly log: typeof logEvent;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly now: () => number;

  constructor(
    private readonly current: () => OutlineDocument | null,
    options: ControllerOptions = {},
  ) {
    this.delay = options.delay ?? REFRESH_MS;
    this.log = options.log ?? logEvent;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer =
      options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.now = options.now ?? (() => performance.now());
  }

  /** Svelte store contract. */
  subscribe(fn: (s: OutlineSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot);
    return () => this.listeners.delete(fn);
  }

  get value(): OutlineSnapshot {
    return this.snapshot;
  }

  private emit(next: OutlineSnapshot): void {
    this.snapshot = next;
    for (const fn of this.listeners) fn(next);
  }

  /** The outline is shown (the section open in the Explorer view) or not. */
  setEnabled(on: boolean): void {
    if (this.enabled === on) return;
    this.enabled = on;
    if (on && this.dirty) this.schedule(0);
    if (!on) this.cancel();
  }

  /** The text, the language or the shown document changed. */
  changed(): void {
    this.dirty = true;
    if (this.enabled) this.schedule(this.delay);
  }

  /** The cursor moved (or the editor was reconfigured): the active nodes follow at once. */
  cursor(): void {
    const doc = this.current();
    if (!doc) return;
    // Another document is shown, a language loaded or the parser moved on (the tree changed
    // without the text): build again.
    const tree = syntaxTree(doc.state);
    if (
      String(doc.key) !== this.snapshot.key ||
      (tree !== this.builtTree && doc.state.doc === this.builtDoc)
    ) {
      this.changed();
    }
    if (this.snapshot.status !== "ready" || !this.snapshot.result) return;
    if (String(doc.key) !== this.snapshot.key) return;
    const active = activeIds(this.snapshot.result.nodes, doc.state.selection.main.head);
    if (active.join("\n") !== this.snapshot.active.join("\n"))
      this.emit({ ...this.snapshot, active });
  }

  /** Builds now (tests, and the first show). */
  flush(): void {
    this.cancel();
    this.build();
  }

  dispose(): void {
    this.cancel();
    this.listeners.clear();
  }

  private cancel(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.cancel();
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.build();
    }, ms);
  }

  private build(): void {
    if (!this.enabled) return;
    this.dirty = false;
    const doc = this.current();
    if (!doc) {
      this.builtTree = this.builtDoc = null;
      this.emit(EMPTY);
      return;
    }
    const key = String(doc.key);
    const info = languageById(doc.language);
    const languageName = info?.name ?? doc.language;
    const base = { key, languageName, result: null, active: [] };
    if (doc.large) {
      this.builtTree = this.builtDoc = null;
      this.emit({ ...base, status: "large" });
      return;
    }
    const family = outlineFamily(info);
    if (!family) {
      this.builtTree = this.builtDoc = null;
      this.emit({ ...base, status: "unsupported" });
      return;
    }
    const state = doc.state;
    const started = this.now();
    let tree = null;
    if (TREE_FAMILIES.has(family)) {
      const done = ensureSyntaxTree(state, state.doc.length, PARSE_MS);
      tree = done ?? syntaxTree(state);
      this.builtTree = tree;
      this.builtDoc = state.doc;
      // No tree yet (the language is still loading) or a partial one: try again later.
      if (!done) this.schedule(this.delay);
      if (tree.length === 0 && state.doc.length > 0) {
        this.emit({ ...base, status: "pending" });
        return;
      }
    } else {
      this.builtTree = syntaxTree(state);
      this.builtDoc = state.doc;
    }
    const result = buildOutline(family, state.doc.toString(), tree);
    const ms = Math.round(this.now() - started);
    if (result.count !== this.lastCount || this.snapshot.key !== key) {
      void this.log("outline.build", {
        language: doc.language,
        family,
        nodes: result.count,
        ms,
        truncated: result.truncated,
      });
    }
    this.lastCount = result.count;
    this.emit({
      ...base,
      status: "ready",
      result,
      active: activeIds(result.nodes, state.selection.main.head),
    });
  }
}

function activeIds(nodes: readonly OutlineNode[], offset: number): string[] {
  return pathAt(nodes, offset).map((n) => n.id);
}

/** Selects a node in the editor (the cursor at its start) and scrolls there; `focus` moves the keyboard there. */
export function jumpTo(
  view: EditorView,
  node: Pick<OutlineNode, "from" | "to" | "kind">,
  focus: boolean,
  log: typeof logEvent = logEvent,
): void {
  const length = view.state.doc.length;
  const from = Math.min(node.from, length);
  const to = Math.min(node.to, length);
  view.dispatch({
    // The head at the start: the cursor, and so the highlighted node, is the one chosen.
    selection: EditorSelection.single(to, from),
    effects: EditorView.scrollIntoView(from, { y: "center" }),
    userEvent: "select",
  });
  if (focus) view.focus();
  void log("outline.jump", { kind: node.kind });
}
