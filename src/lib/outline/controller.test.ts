import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { jsonLanguage } from "@codemirror/lang-json";
import {
  OutlineController,
  jumpTo,
  type OutlineDocument,
  type OutlineSnapshot,
} from "./controller";
import { outlineCommands } from "./commands";

function harness(doc: () => OutlineDocument | null) {
  const timers: { fn: () => void; ms: number }[] = [];
  const log = vi.fn(async () => undefined);
  const c = new OutlineController(doc, {
    log,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as (typeof timers)[number]);
      if (i !== -1) timers.splice(i, 1);
    },
    now: () => 0,
  });
  const seen: OutlineSnapshot[] = [];
  c.subscribe((s) => seen.push(s));
  const run = () => {
    while (timers.length) timers.shift()!.fn();
  };
  return { c, timers, log, seen, run };
}

const jsonState = (text: string, head = 0) =>
  EditorState.create({ doc: text, extensions: [jsonLanguage], selection: { anchor: head } });

describe("outline controller", () => {
  it("builds only while shown, 300 ms after the last change", () => {
    let state = jsonState('{"a": 1}');
    const h = harness(() => ({ key: 1, state, language: "json", large: false }));
    h.c.changed();
    expect(h.timers).toHaveLength(0);
    h.c.setEnabled(true);
    expect(h.timers.map((t) => t.ms)).toEqual([0]);
    h.run();
    expect(h.c.value.status).toBe("ready");
    expect(h.c.value.result!.nodes.map((n) => n.label)).toEqual(["a"]);
    state = jsonState('{"a": 1, "b": 2}');
    h.c.changed();
    h.c.changed();
    expect(h.timers.map((t) => t.ms)).toEqual([300]);
    h.run();
    expect(h.c.value.result!.nodes.map((n) => n.label)).toEqual(["a", "b"]);
    expect(h.log).toHaveBeenCalledWith("outline.build", {
      language: "json",
      family: "json",
      nodes: 2,
      ms: 0,
      truncated: false,
    });
    h.c.setEnabled(false);
    h.c.changed();
    expect(h.timers).toHaveLength(0);
  });

  it("says why there is no outline: no editor, a large file, another language", () => {
    let doc: OutlineDocument | null = null;
    const h = harness(() => doc);
    h.c.setEnabled(true);
    h.run();
    expect(h.c.value.status).toBe("none");
    doc = { key: 1, state: jsonState("{}"), language: "json", large: true };
    h.c.changed();
    h.run();
    expect(h.c.value.status).toBe("large");
    doc = { key: 2, state: EditorState.create({ doc: "x = 1" }), language: "python", large: false };
    h.c.changed();
    h.run();
    expect(h.c.value).toMatchObject({ status: "unsupported", languageName: "Python" });
  });

  it("waits for the language (no tree yet) and builds when the tree comes", () => {
    let state = EditorState.create({ doc: '{"a": 1}' });
    const h = harness(() => ({ key: 1, state, language: "json", large: false }));
    h.c.setEnabled(true);
    h.timers.shift()!.fn();
    expect(h.c.value.status).toBe("pending");
    state = jsonState('{"a": 1}');
    h.c.cursor();
    h.run();
    expect(h.c.value.status).toBe("ready");
  });

  it("follows the cursor at once and builds again for another document", () => {
    const text = '{"a": {"b": 1}, "c": 2}';
    let state = jsonState(text, text.indexOf('"b"') + 1);
    let key = 1;
    const h = harness(() => ({ key, state, language: "json", large: false }));
    h.c.setEnabled(true);
    h.run();
    expect(h.c.value.active).toEqual(["/a", "/a/b"]);
    state = state.update({ selection: { anchor: text.indexOf('"c"') } }).state;
    h.c.cursor();
    expect(h.c.value.active).toEqual(["/c"]);
    expect(h.timers).toHaveLength(0);
    key = 2;
    h.c.cursor();
    expect(h.timers).toHaveLength(1);
  });

  it("text lines families build without a tree (TOML)", () => {
    const h = harness(() => ({
      key: 1,
      state: EditorState.create({ doc: "[t]\nk = 1\n" }),
      language: "toml",
      large: false,
    }));
    h.c.setEnabled(true);
    h.run();
    expect(h.c.value.result!.nodes.map((n) => n.label)).toEqual(["t"]);
  });
});

describe("jumpTo", () => {
  it("selects the node with the cursor at its start and logs the kind", () => {
    const parent = document.createElement("div");
    document.body.append(parent);
    const view = new EditorView({ state: jsonState('{"a": 1, "b": [2]}'), parent });
    const focus = vi.spyOn(view, "focus");
    const log = vi.fn(async () => undefined);
    jumpTo(view, { from: 9, to: 17, kind: "array" }, false, log);
    expect(view.state.selection.main).toMatchObject({ from: 9, to: 17, head: 9 });
    expect(focus).not.toHaveBeenCalled();
    jumpTo(view, { from: 1, to: 500, kind: "key" }, true, log);
    expect(view.state.selection.main).toMatchObject({ from: 1, to: view.state.doc.length });
    expect(focus).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("outline.jump", { kind: "array" });
    view.destroy();
    parent.remove();
  });
});

describe("outline commands", () => {
  it("focus the outline, collapse it when shown, and toggle follow cursor", () => {
    const collapseAll = vi.fn();
    let shown = true;
    let follow = true;
    const ctx = {
      focusOutline: vi.fn(),
      view: () => (shown ? { collapseAll } : null),
      followCursor: () => follow,
      setFollowCursor: vi.fn((on: boolean) => (follow = on)),
    };
    const handlers = outlineCommands(ctx);
    handlers["outline.focus"]!.run("palette");
    expect(ctx.focusOutline).toHaveBeenCalled();
    handlers["outline.collapse"]!.run("palette");
    expect(collapseAll).toHaveBeenCalled();
    shown = false;
    expect(handlers["outline.collapse"]!.when?.()).toBe(false);
    handlers["outline.toggleFollowCursor"]!.run("palette");
    expect(ctx.setFollowCursor).toHaveBeenCalledWith(false);
  });
});
