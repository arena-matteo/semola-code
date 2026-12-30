import {
  acceptCompletion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  startCompletion,
} from "@codemirror/autocomplete";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLearning, languageById, type LanguageLearning } from "../languages";
import { applyCompletion, completedAs } from "./completion";
import { loadSetup, MIN_TYPED, suggest, wordsAround, type Suggestion } from "./completion-sources";
import { createEditorState } from "./editor";
import { applyHighlight, highlightKey, loadHighlight } from "./highlight";

const logEvent = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../log", () => ({ logEvent }));
// jsdom has no layout: the list asks where the cursor is.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

/** The suggestions at `|` in a document of the language; null when the list stays closed. */
async function at(
  id: string,
  text: string,
  { explicit = false, learned = null as LanguageLearning | null, readOnly = false } = {},
) {
  const info = languageById(id)!;
  const pos = text.indexOf("|");
  const language = await loadHighlight(info);
  const state = EditorState.create({
    doc: text.replace("|", ""),
    extensions: [language ?? [], EditorState.readOnly.of(readOnly)],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const setup = await loadSetup(info, highlightKey(info), learned);
  const result = suggest(setup, new CompletionContext(state, pos, explicit));
  if (!result) return null;
  const options = [...result.options].sort(
    (a, b) => (b.boost ?? 0) - (a.boost ?? 0),
  ) as Suggestion[];
  return {
    result,
    state,
    from: result.from,
    options,
    labels: options.map((o) => o.label),
    of: (label: string) => options.find((o) => o.label === label),
  };
}

/** A memory with the words of one corrected file. */
async function taught(language: string, text: string): Promise<LanguageLearning> {
  const learning = createLearning(
    { read: async () => ({}), write: async () => undefined },
    () => undefined,
    languageById,
  );
  await learning.load();
  await learning.recordCorrection("ext:.x", "text", language, text);
  return learning;
}

describe("keywords and words of the file", () => {
  it("offers both, once each, the words of the file first", async () => {
    const r = (await at("python", "delta = 1\ndef one(): pass\nde|"))!;
    expect(r.of("delta")!.source).toBe("word");
    expect(r.of("def")!.source).toBe("keyword");
    expect(r.labels.filter((l) => l === "def")).toHaveLength(1);
    expect(r.of("delta")!.boost).toBeGreaterThan(r.of("lambda")!.boost!);
  });

  it("waits for two characters, or to be asked", async () => {
    expect(MIN_TYPED).toBe(2);
    expect(await at("python", "d|")).toBeNull();
    expect((await at("python", "d|", { explicit: true }))!.labels).toContain("def");
    expect((await at("python", "|", { explicit: true }))!.labels).toContain("def");
  });

  it("does not offer the word being typed, nor a word already complete", async () => {
    expect((await at("python", "foobar\nfo|"))!.labels).not.toContain("fo");
    const r = await at("python", "pass|");
    expect(r?.labels ?? []).not.toContain("pass");
  });

  it("closes once the word typed is the only one left", async () => {
    const r = (await at("text", "foobar\nfo|", { explicit: true }))!;
    const next = (text: string) => {
      const state = EditorState.create({ doc: `foobar\n${text}` });
      const end = state.doc.length;
      return r.result.update!(r.result, r.from, end, new CompletionContext(state, end, false));
    };
    expect(next("foo")!.options.map((o) => o.label)).toEqual(["foobar"]);
    expect(next("foobar")).toBeNull();
    expect(next("foo ")).toBeNull();
  });

  it("stays out of comments, strings and numbers unless asked, and gives no keyword there", async () => {
    expect(await at("python", "delta = 1\n# de|")).toBeNull();
    expect(await at("python", 'delta = 1\nx = "de|"')).toBeNull();
    expect(await at("ruby", "delta = 1\n# de|")).toBeNull();
    expect(await at("python", "x = 0xde|")).toBeNull();
    const asked = (await at("python", "delta = 1\n# de|", { explicit: true }))!;
    expect(asked.labels).toContain("delta");
    expect(asked.labels).not.toContain("def");
  });

  it("answers in prose and plain text only when asked", async () => {
    for (const id of ["text", "markdown"]) {
      expect(await at(id, "wonderful\nwo|")).toBeNull();
      expect((await at(id, "wonderful\nwo|", { explicit: true }))!.labels).toContain("wonderful");
    }
  });

  it("offers nothing in a read-only document", async () => {
    expect(await at("python", "de|", { explicit: true, readOnly: true })).toBeNull();
  });

  it("offers no keyword after a dot, nor in the HTML around PHP code", async () => {
    const member = (await at("javascript", "deliver = 1; it.de|"))!;
    expect(member.labels).toContain("deliver");
    expect(member.labels).not.toContain("default");
    expect(await at("php", "<b><ec| <?php echo 1;")).toBeNull();
    expect((await at("php", "<?php ec|"))!.labels).toContain("echo");
  });

  it("follows the capitals typed in a language that ignores case", async () => {
    expect((await at("sql", "se|"))!.labels).toContain("select");
    const capitals = (await at("sql", "SE|"))!;
    expect(capitals.labels).toContain("SELECT");
    expect(capitals.labels).not.toContain("select");
    // No second entry for a keyword that the file already has in the other form.
    const both = (await at("sql", "SELECT a FROM b;\nse|"))!;
    expect(both.labels.filter((l) => l.toLowerCase() === "select")).toEqual(["select"]);
    const state = EditorState.create({ doc: "SEL" });
    const context = new CompletionContext(state, 3, false);
    const lower = (await at("sql", "se|"))!;
    expect(lower.result.update!(lower.result, 0, 3, context)).toBeNull();
  });

  it("reads names with dashes where the language has them", async () => {
    const r = (await at("cobol", "           MOVE WS-TOTAL TO X.\n           MOVE WS-|"))!;
    expect(r.labels).toContain("WS-TOTAL");
    expect(r.state.sliceDoc(r.from)).toBe("WS-");
  });

  it("reads the words within reach of the cursor only", () => {
    const far = `faraway ${"x\n".repeat(120_000)}`;
    const state = EditorState.create({ doc: `${far}nearby ne` });
    const end = state.doc.length;
    expect(wordsAround(state, end - 2, end, false)).toEqual(["nearby"]);
  });
});

describe("symbols", () => {
  it("offers the keys of a JSON document where a key is written", async () => {
    const quoted = (await at("json", '{"name": 1, "address": 2, "na|"}'))!;
    expect(quoted.labels).toEqual(expect.arrayContaining(["name", "address"]));
    expect(quoted.of("name")!.apply).toBe("name");
    expect(quoted.of("name")!.source).toBe("symbol");
    const open = (await at("json", '{"name": 1, "na|'))!;
    expect(open.of("name")!.apply).toBe('name"');
    const bare = (await at("json", '{"name": 1, na|}'))!;
    expect(bare.of("name")!.apply).toBe('"name"');
  });

  it("offers no key in a JSON value, and its constants outside strings", async () => {
    const value = (await at("json", '{"trust": 1, "a": tr|}'))!;
    expect(value.labels).toContain("true");
    expect(value.of("trust")?.source).not.toBe("symbol");
    expect(await at("json", '{"trust": 1, "a": "tr|"}')).toBeNull();
    expect(await at("json", '["tr|"]')).toBeNull();
  });

  it("offers the tags and attributes an XML document uses", async () => {
    const tag = (await at("xml", '<root><item id="1"/><it|</root>'))!;
    expect(tag.labels).toEqual(expect.arrayContaining(["root", "item"]));
    const attribute = (await at("xml", '<root><item ident="1"/><item id|/></root>'))!;
    expect(attribute.labels).toEqual(["ident"]);
    expect(await at("xml", '<root ident="1"><item ident="id|"/></root>')).toBeNull();
  });

  it("closes the open XML tag as soon as </ is typed", async () => {
    const r = (await at("xml", "<root><done></done><item></|"))!;
    expect(r.labels).toEqual(["item"]);
    expect(r.options[0]!.apply).toBe("item>");
    const typed = (await at("xml", "<root><item></it|>"))!;
    expect(typed.options[0]!.apply).toBe("item");
  });

  it("offers HTML tags and attributes, and nothing by itself in the text", async () => {
    expect((await at("html", "<body><di|</body>"))!.labels).toContain("div");
    expect((await at("html", "<div cl|></div>"))!.labels).toContain("class");
    expect(await at("html", "<p>he|</p>")).toBeNull();
  });

  it("offers the keywords of the script and of the style inside HTML and Vue", async () => {
    expect((await at("html", "<script>fu|</script>"))!.labels).toContain("function");
    expect((await at("html", "<script>inter|</script>"))?.labels ?? []).not.toContain("interface");
    const typescript = (await at("vue", '<script lang="ts">inter|</script>'))!;
    expect(typescript.labels).toContain("interface");
  });

  it("offers the properties of CSS, Less and Sass", async () => {
    for (const id of ["css", "less", "scss"]) {
      const r = await at(id, "a { colo| }");
      expect(r?.labels ?? [], id).toContain("color");
      expect(r!.of("color")!.source).toBe("symbol");
    }
  });

  it("offers the values of CSS and the variables of the file", async () => {
    expect((await at("css", "a { color: re| }"))!.labels).toContain("red");
    const variable = (await at("css", ":root { --main-color: red } a { color: var(--ma|) }"))!;
    expect(variable.labels).toContain("--main-color");
  });
});

describe("learned words", () => {
  it("puts first those that follow the previous word", async () => {
    const learned = await taught("python", "self.connect\nconfigure all");
    const r = (await at("python", "self.con|", { learned }))!;
    expect(r.labels[0]).toBe("connect");
    expect(r.of("connect")!.source).toBe("learned");
    expect(r.of("configure")!.boost).toBeLessThan(r.of("connect")!.boost!);
  });

  it("keeps a word of the file a word of the file, in the higher place", async () => {
    const learned = await taught("python", "self.connect");
    const r = (await at("python", "connect = 1\nself.con|", { learned }))!;
    expect(r.of("connect")!.source).toBe("word");
    expect(r.labels[0]).toBe("connect");
  });

  it("are none when learning is off", async () => {
    const learned = await taught("python", "self.connect");
    learned.setEnabled(false);
    expect((await at("python", "self.con|", { learned }))?.labels ?? []).not.toContain("connect");
    expect(learned.following("python", "self")).toEqual([]);
  });

  it("does not take a built-in name of objects for a previous word", async () => {
    const learned = await taught("python", "self.connect");
    expect(learned.following("python", "constructor")).toEqual([]);
  });
});

describe("in the editor", () => {
  let view: EditorView;
  beforeEach(() => logEvent.mockClear());
  afterEach(() => view.destroy());

  async function open(id: string, doc: string, { large = false } = {}) {
    view = new EditorView({
      parent: document.body,
      state: createEditorState(doc, {}, "", false, undefined, large),
    });
    await applyHighlight(view, { language: id, large });
    await applyCompletion(view, { language: id, large });
    view.focus();
  }
  function type(text: string) {
    for (const char of text) {
      view.dispatch({ ...view.state.replaceSelection(char), userEvent: "input.type" });
    }
  }
  const shown = () => currentCompletions(view.state).map((c) => c.label);
  const press = (key: string) =>
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  /** The package ignores a key within 75 ms of the list's opening. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

  it("opens while typing, narrows, and Enter goes to a new line once the word is complete", async () => {
    await open("python", "");
    type("de");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    expect(shown()).toEqual(expect.arrayContaining(["def", "del"]));
    await settled();
    type("f");
    await vi.waitFor(() => expect(shown()).not.toContain("del"));
    expect(shown()).not.toContain("def");
    await settled();
    press("Escape");
    press("Enter");
    expect(view.state.doc.toString()).toBe("def\n");
  });

  it("accepts with Enter and with Tab, which else do what they did", async () => {
    for (const key of ["Enter", "Tab"]) {
      await open("python", "continuation = 1\n");
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
      type("continua");
      await vi.waitFor(() => expect(shown()[0]).toBe("continuation"));
      await settled();
      press(key);
      expect(view.state.doc.toString()).toBe("continuation = 1\ncontinuation");
      expect(logEvent).toHaveBeenCalledWith("completion.accept", {
        language: "python",
        source: "word",
      });
      press(key);
      expect(view.state.doc.toString()).not.toBe("continuation = 1\ncontinuation");
      if (key === "Enter") view.destroy();
    }
  });

  it("closes with Escape", async () => {
    await open("python", "");
    type("de");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    press("Escape");
    expect(completionStatus(view.state)).toBeNull();
    expect(view.state.doc.toString()).toBe("de");
  });

  it("writes the choice at every cursor", async () => {
    await open("python", "continuation\n\n");
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(13), EditorSelection.cursor(14)]),
    });
    type("continua");
    await vi.waitFor(() => expect(shown()[0]).toBe("continuation"));
    await settled();
    expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("continuation\ncontinuation\ncontinuation");
  });

  it("is off in large files, and goes when the language changes to none", async () => {
    await open("python", "delta\n", { large: true });
    expect(completedAs(view.state)).toBeNull();
    expect(startCompletion(view)).toBe(false);
    view.destroy();
    await open("python", "");
    expect(completedAs(view.state)).toBe("python");
    await applyCompletion(view, { language: "sql", large: false });
    expect(completedAs(view.state)).toBe("sql");
    await applyCompletion(view, { language: "sql", large: true });
    expect(completedAs(view.state)).toBeNull();
  });

  it("is not given to a document no longer shown, and logs no word", async () => {
    await open("lua", "");
    await applyCompletion(view, { language: "perl", large: false }, () => false);
    expect(completedAs(view.state)).toBe("lua");
    const loads = logEvent.mock.calls as unknown as [string, Record<string, unknown>][];
    const [, fields] = loads.find(([name]) => name === "completion.load")!;
    expect(Object.keys(fields)).toEqual(["language", "ms", "outcome"]);
  });
});
