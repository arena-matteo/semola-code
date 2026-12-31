import {
  acceptCompletion,
  closeCompletion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  selectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLearning, languageById, type LanguageLearning } from "../languages";
import { applyCompletion, closeSuggestions, completedAs, suggestCommands } from "./completion";
import { loadSetup, MIN_TYPED, suggest, wordsAround, type Suggestion } from "./completion-sources";
import { LEARNED_SETTING, setCompletionSettings } from "./completion-options";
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
    selection: { anchor: pos },
    extensions: [language ?? [], EditorState.readOnly.of(readOnly)],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const setup = await loadSetup(info, highlightKey(info), learned);
  const result = suggest(setup, new CompletionContext(state, pos, explicit));
  if (!result) return null;
  // The rule of every choice, checked in every test: it writes its own name in place of the text
  // before the cursor, and nothing more.
  expect(result.to).toBeUndefined();
  for (const option of result.options) expect(option.apply, option.label).toBeUndefined();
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
  it("offers both, once each, for the same length the words of the file first", async () => {
    const r = (await at("python", "delta = 1; dex = 1\ndef one(): pass\nde|"))!;
    expect(r.of("delta")!.source).toBe("word");
    expect(r.of("def")!.source).toBe("keyword");
    expect(r.labels.filter((l) => l === "def")).toHaveLength(1);
    expect(r.of("dex")!.boost).toBeGreaterThan(r.of("del")!.boost!);
    expect(r.of("del")!.boost).toBeGreaterThan(r.of("delta")!.boost!);
  });

  it("offers the shortest word first, and the longer ones after one more letter", async () => {
    const css = async (typed: string) => at("css", `a { color-scheme: ${typed}| }`);
    expect((await css("da"))!.labels[0]).toBe("dark");
    expect(await css("dark")).toBeNull();
    expect((await css("darkb"))!.labels).toEqual(["darkblue"]);
    const py = async (typed: string) => at("python", `config_file = conf = config = 1\n${typed}|`);
    expect((await py("con"))!.labels.slice(0, 2)).toEqual(["conf", "config"]);
    expect(await py("conf")).toBeNull();
    expect((await py("confi"))!.labels).toEqual(["config", "config_file"]);
    expect(await py("config")).toBeNull();
    expect((await py("config_"))!.labels).toEqual(["config_file"]);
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
    // The list goes from one form to the other without a new request.
    const state = EditorState.create({ doc: "SEL" });
    const lower = (await at("sql", "se|"))!;
    const turned = lower.result.update!(lower.result, 0, 3, new CompletionContext(state, 3, false));
    expect(turned!.options.map((o) => o.label)).toEqual(["SELECT"]);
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
  it("offers the keys of a JSON document in the string of a key", async () => {
    const closed = (await at("json", '{"name": 1, "nature": 2, "other": 3, "na|"}'))!;
    expect(closed.labels).toEqual(["name", "nature"]);
    expect(closed.of("name")!.source).toBe("symbol");
    expect((await at("json", '{"name": 1,\n  "na|'))!.labels).toEqual(["name"]);
    expect((await at("json", '{"na|, "b": 2,\n "name": 1}'))!.labels).toEqual(["name"]);
    expect((await at("json", '{"name": 1, "|"}', { explicit: true }))!.labels).toEqual(["name"]);
    // Without its quote a key is not offered: a choice would have to write it.
    expect(await at("json", '{"name": 1, na|}')).toBeNull();
    expect(await at("json", '{"name": 1, |}', { explicit: true })).toBeNull();
  });

  it("offers the JSON keys written after the cursor, and those with escapes", async () => {
    const text = String.raw`{"na|, "b": 2, "naïve\"key": 3,
  "nature" : 4, "text": "nap: \"nail\": 5"}`;
    const r = (await at("json", text))!;
    expect([...r.labels].sort()).toEqual([String.raw`nature`, String.raw`naïve\"key`]);
  });

  it("offers in a JSON value its constants, and nothing by itself in a string", async () => {
    expect((await at("json", '{"trust": 1, "a": tr|}'))!.labels).toEqual(["true"]);
    expect((await at("json", '{"trust": 1, "a": [1,\n tr|]}'))!.labels).toEqual(["true"]);
    expect((await at("json", '{"a": |}', { explicit: true }))!.labels.sort()).toEqual([
      "false",
      "null",
      "true",
    ]);
    expect(await at("json", '{"trust": 1, "a": "tr|"}')).toBeNull();
    expect(await at("json", '["tr|"]')).toBeNull();
    expect(await at("json", '{"250": 1, "a": 19.25|\n}')).toBeNull();
  });

  it("offers the tags and attributes an XML document uses", async () => {
    const tag = (await at("xml", '<root><items/><item id="1"/><it|</root>'))!;
    expect([...tag.labels].sort()).toEqual(["item", "items"]);
    const attribute = (await at("xml", '<root><item ident="1"/><item id|/></root>'))!;
    expect(attribute.labels).toEqual(["ident"]);
    expect(await at("xml", '<root ident="1"><item ident="id|"/></root>')).toBeNull();
  });

  it("offers the open XML tag as soon as </ is typed", async () => {
    expect((await at("xml", "<root><done></done><item></|"))!.labels).toEqual(["item"]);
    expect((await at("xml", "<root><item></it|>"))!.labels).toEqual(["item"]);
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
    const variable = (await at("css", ":root { --main-color: red } a { color: var(--ma|) }", {
      explicit: true,
    }))!;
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
  /** Trigger Suggest, as the user runs it. */
  const ask = () =>
    suggestCommands({
      editor: () => ({ view: () => view }),
      documents: { current: () => ({ language: "text", readOnly: false, large: null }) },
    })["editor.action.triggerSuggest"]!.run("palette");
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

  it("accepts with Tab, which else does what it did", async () => {
    await open("python", "continuation = 1\n");
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
    type("continua");
    await vi.waitFor(() => expect(shown()[0]).toBe("continuation"));
    await settled();
    press("Tab");
    expect(view.state.doc.toString()).toBe("continuation = 1\ncontinuation");
    expect(logEvent).toHaveBeenCalledWith("completion.accept", {
      language: "python",
      source: "word",
    });
    press("Tab");
    expect(view.state.doc.toString()).not.toBe("continuation = 1\ncontinuation");
  });

  it("Enter is always a new line, and closes the list, also with a choice made", async () => {
    for (const how of ["typed", "arrows", "asked"]) {
      await open("python", "config = configure = 1\n");
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
      type("conf");
      if (how === "asked") await ask();
      await vi.waitFor(() => expect(shown()).toContain("config"));
      await settled();
      if (how === "arrows") press("ArrowDown");
      expect(selectedCompletion(view.state), how).not.toBeNull();
      press("Enter");
      expect(view.state.doc.toString(), how).toBe("config = configure = 1\nconf\n");
      await settled();
      expect(completionStatus(view.state), how).toBeNull();
      if (how !== "asked") view.destroy();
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

  it("F2: Enter after a finished keyword goes to a new line", async () => {
    for (const [id, text, before] of [
      ["shell", "while true; do", ""],
      ["lua", "else", ""],
      ["python", "pass", "password = 1\n"],
    ] as const) {
      await open(id, before);
      view.dispatch({ selection: { anchor: before.length } });
      type(text);
      await settled();
      await settled();
      press("Enter");
      expect(view.state.doc.toString().trimEnd(), id).toBe(before + text);
      if (id !== "python") view.destroy();
    }
  });

  it("F2: the list comes back when the word goes on", async () => {
    await open("python", "password = 1\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    type("pass");
    await settled();
    await settled();
    expect(completionStatus(view.state)).toBeNull();
    type("w");
    await vi.waitFor(() => expect(shown()).toEqual(["password"]));
  });

  it(
    "F5, F6, F17, F20-F22, F26-F30: a choice completes the word and touches nothing else",
    { timeout: 60_000 },
    async () => {
      const cases: [string, string, string][] = [
        ["json", '{"name": 1, "na|xx": 2}', "name"],
        ["json", '{"name": 1, "na|, "b": 2}', "name"],
        ["json", '{"name": 1, "na|"b": 2}', "name"],
        ["json", '{"name": ", ", "na|: ", "}', "name"],
        ["json", '{"name": 1, "na|: "}"}', "name"],
        ["json", '{"name": 1,\n "na|"\n "b": 2}', "name"],
        ["json", '{"name": 1, "na|, "b": "x', "name"],
        ["json", '{"name": 1, "na|": 1, "b": "x', "name"],
        ["json", String.raw`{"name": 1, "na|\"me": 1}`, "name"],
        ["css", "a { colo|: red }", "color"],
        ["css", "a { colo| }", "color"],
        ["html", "<style>a { colo|: red }</style>", "color"],
        ["html", "<bo|", "body"],
        ["html", '<form metho|="x">', "method"],
        ["xml", "<root><item/><it|>x</root>", "item"],
        ["xml", '<root ident="1"><item id|/></root>', "ident"],
        ["xml", "<root><item></it|x></root>", "item"],
        ["python", "password = 1\npassw|ord", "password"],
        ["sql", "sele| * from a", "select"],
      ];
      for (const [id, text, label] of cases) {
        const pos = text.indexOf("|");
        await open(id, text.replace("|", ""));
        view.dispatch({ selection: { anchor: pos } });
        await ask();
        await vi.waitFor(() => expect(shown(), text).toContain(label));
        await settled();
        for (let i = 0; i < 200 && selectedCompletion(view.state)!.label !== label; i++) {
          press("ArrowDown");
        }
        const typed = /[\w]*$/.exec(text.slice(0, pos))![0];
        press("Tab");
        const expected = text.slice(0, pos - typed.length) + label + text.slice(pos + 1);
        expect(view.state.doc.toString(), text).toBe(expected);
        view.destroy();
      }
      await open("json", "");
    },
  );

  it("F26, F28: nor does it at the other cursors", async () => {
    await open("json", '[{"name": 0},\n {"n: 1},\n {"n": 2}]');
    const [first, second] = [18, 28];
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(first),
        EditorSelection.cursor(second),
      ]),
    });
    type("a");
    await vi.waitFor(() => expect(shown()).toEqual(["name"]));
    await settled();
    press("Tab");
    expect(view.state.doc.toString()).toBe('[{"name": 0},\n {"name: 1},\n {"name": 2}]');
  });

  it("F32, F34, F35: a list asked for by hand comes with a selection, capitals and quick typing", async () => {
    await open("python", "abc foods\nfoodstuff");
    view.dispatch({ selection: { anchor: 4, head: 9 } });
    await ask();
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    view.destroy();

    await open("sql", "");
    await ask();
    await vi.waitFor(() => expect(shown()).toContain("select"));
    type("S");
    await vi.waitFor(() => expect(shown()).toContain("SELECT"));
    expect(shown()).not.toContain("select");
    view.destroy();

    await open("markdown", "wonderful\n");
    view.dispatch({ selection: { anchor: 10 } });
    await ask();
    type("w");
    await vi.waitFor(() => expect(shown()).toEqual(["wonderful"]));
  });

  it("F24: a list asked for by hand closes too when the word is finished", async () => {
    await open("python", "password = 1\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    type("pa");
    await ask();
    await vi.waitFor(() => expect(shown()).toContain("password"));
    type("ss");
    await settled();
    await settled();
    press("Enter");
    expect(view.state.doc.toString()).toBe("password = 1\npass\n");
    view.destroy();

    await open("json", '{"name": 1, "other": 2, "}');
    view.dispatch({ selection: { anchor: 25 } });
    await ask();
    await vi.waitFor(() => expect(shown()).toContain("name"));
    type('name"');
    await settled();
    await settled();
    expect(completionStatus(view.state)).toBeNull();
  });

  it("F25: the half-typed names at the other cursors are not names of the file", async () => {
    await open("json", '[{"name": 1}, {"": 1}, {"": 2}]');
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(16), EditorSelection.cursor(25)]),
    });
    type("na");
    await vi.waitFor(() => expect(shown()).toEqual(["name"]));
    view.destroy();
    await open("xml", "<root><item/><></></root>");
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(14), EditorSelection.cursor(17)]),
    });
    type("it");
    await vi.waitFor(() => expect(shown()).toEqual(["item"]));
  });

  it("F36: a choice does not replace what is selected", async () => {
    await open("python", "deliver\nde important text\nde more\n");
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.range(11, 25),
        EditorSelection.range(29, 33),
      ]),
    });
    await ask();
    await vi.waitFor(() => expect(shown()).toContain("deliver"));
    await settled();
    press("Tab");
    const text = view.state.doc.toString();
    expect(text).toContain("important text");
    expect(text).toContain("more");
  });

  it("F40: Escape stops at a list on the screen also while a new one is asked for", async () => {
    await open("python", "password = 1\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    type("pas");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    await settled();
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("pending"));
    const visible = view.dom.querySelector(".cm-tooltip-autocomplete") !== null;
    press("Escape");
    expect(heard).toHaveBeenCalledTimes(visible ? 0 : 1);
    expect(visible).toBe(true);
    window.removeEventListener("keydown", heard);
  });

  it(
    "F71, F76-F80: a hex color typed letter by letter stays a color",
    { timeout: 60_000 },
    async () => {
      const page = '<i class="default facebook"></i>\n<p style="color: |"></p>';
      const cases: [string, string][] = [
        ["css", ".default { }\na { color: | }"],
        ["css", '.default { }\na { background: url("data:image/png;base64,x") | }'],
        ["css", ".default { }\n@supports (color: |) { }"],
        ["scss", ".default { }\na { border: #{$w} solid |; }"],
        ["scss", ".default { }\na { @include btn(|); }"],
        ["scss", ".default { }\n:export { header: |; }"],
        ["less", ".default { }\n@theme: { main: |; }"],
        ["less", ".default { }\na { .btn(|); }"],
        ["sass", ".default\n  margin: 0\na\n  color: |"],
        ["stylus", ".default\n  margin 0\na\n  color |"],
        ["stylus", ".default\n  margin 0\nmain = |"],
        ["html", page],
        ["vue", `<template>${page}</template>`],
      ];
      for (const [id, text] of cases) {
        const pos = text.indexOf("|");
        await open(id, text.replace("|", ""));
        view.dispatch({ selection: { anchor: pos } });
        for (const letter of "#def") {
          type(letter);
          await settled();
          await settled();
          expect(completionStatus(view.state), `${text} ${letter}`).toBeNull();
        }
        view.destroy();
      }
      await open("css", "");
    },
  );

  it("F75: the style attribute has its list before the closing quote too", async () => {
    for (const [id, text] of [
      ["html", '<p style="color: blue; |"></p>'],
      ["html", '<p style="|"></p>'],
      ["vue", '<template><p style="color: blue; |"></p></template>'],
    ] as const) {
      const pos = text.indexOf("|");
      await open(id, text.replace("|", ""));
      view.dispatch({ selection: { anchor: pos } });
      type("backg");
      await vi.waitFor(() => expect(shown(), text).toContain("background"));
      closeCompletion(view);
      await ask();
      await vi.waitFor(() => expect(shown(), text).toContain("background"));
      if (id !== "vue") view.destroy();
    }
  });

  it("F47: finds a variable declared far from the cursor", async () => {
    const rules = "a { color: red }\n".repeat(9_000);
    for (const [id, sign] of [
      ["scss", "$"],
      ["less", "@"],
    ] as const) {
      const head = `${sign}main: red;\n${sign}main-dark: blue;\n${rules}b { color: `;
      await open(id, `${head} }`);
      ensureSyntaxTree(view.state, view.state.doc.length, 5000);
      view.dispatch({ selection: { anchor: head.length } });
      type(`${sign}main`);
      await settled();
      await settled();
      press("Enter");
      const line = view.state.sliceDoc(head.length - 11);
      expect(line, id).not.toContain("main-dark");
      expect(line, id).toContain(`${sign}main\n`);
      if (id === "scss") view.destroy();
    }
  });

  it("F7: Escape that closes the list goes no further, the next one does", async () => {
    await open("python", "");
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    type("de");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    press("Escape");
    expect(heard).not.toHaveBeenCalled();
    press("Escape");
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", heard);
  });

  it("accepts the shortest, then goes on with one more letter, as Tab does in a shell", async () => {
    await open("python", "config_file = conf = 1\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    const line = () => view.state.doc.lineAt(view.state.doc.length).text;
    type("con");
    await vi.waitFor(() => expect(shown()).toContain("conf"));
    await settled();
    expect(selectedCompletion(view.state)?.label).toBe("conf");
    press("Tab");
    expect(line()).toBe("conf");
    expect(completionStatus(view.state)).toBeNull();
    type("i");
    await vi.waitFor(() => expect(shown()).toContain("config_file"));
    await settled();
    press("Tab");
    expect(line()).toBe("config_file");
  });

  it("F11: a choice made with the arrows stays while the word goes on", async () => {
    await open("python", "develop device devious devour\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    type("de");
    await vi.waitFor(() => expect(shown()).toContain("device"));
    await settled();
    const chosen = () => selectedCompletion(view.state)?.label;
    for (let i = 0; i < 9 && chosen() !== "device"; i++) press("ArrowDown");
    expect(chosen()).toBe("device");
    type("v");
    expect(chosen()).toBe("device");
  });

  it("F12: an open list can be closed before the document is put away", async () => {
    await open("python", "");
    type("de");
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    closeSuggestions(view);
    expect(completionStatus(view.state)).toBeNull();
  });
});

describe("findings of the first review", () => {
  it("F1: a long unbroken run on the line does not slow a request down", async () => {
    const run = "a1b2c3d4".repeat(5000);
    const learned = await taught("javascript", "foo delta");
    const started = performance.now();
    await at("javascript", `const x='${run}'+foo; de|`, { learned });
    const other = performance.now();
    await at("json", `{"${run}": 1, ${run}|`);
    // 40,000 characters took 2.3 s; the limit is wide for a slow computer.
    expect(other - started).toBeLessThan(700);
    expect(performance.now() - other).toBeLessThan(700);
  });

  it("F2: offers by itself only what begins with the letters typed", async () => {
    const r = (await at("ruby", "extend_all = 1\nen|"))!;
    expect(r.labels.every((l) => l.toLowerCase().startsWith("en"))).toBe(true);
    expect(await at("ruby", "extend_all = 1\nend|")).toBeNull();
  });

  it("F3: tells Player from player where the language does", async () => {
    for (const id of ["lua", "tcl", "protocol-buffer"]) {
      const r = await at(id, "Player = 1\nplayer = 2\npl|");
      expect(r?.labels ?? [], id).toEqual(expect.arrayContaining(["Player", "player"]));
    }
    expect((await at("lua", "EN|"))?.labels ?? []).not.toContain("END");
    // SQL ignores the case of its keywords; two names of a file stay two.
    const sql = (await at("sql", "Player player\npl|"))!;
    expect(sql.labels).toEqual(expect.arrayContaining(["Player", "player"]));
  });

  it("F19: reads a long string with many escaped quotes once", async () => {
    const info = languageById("json")!;
    const setup = await loadSetup(info, highlightKey(info), null);
    const code = String.raw`const s = \"x\";\n`.repeat(8_000);
    const closed = `{"name": "x", "source": "${code}",\n "na`;
    // As in the editor, the grammar is not waited for: only the time of the request counts.
    for (const doc of [closed, `{"name": "x",\n "source": "${code},\n "na`]) {
      const state = EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [(await loadHighlight(info))!],
      });
      const started = performance.now();
      suggest(setup, new CompletionContext(state, doc.length, false));
      // 144,000 characters took 7.3 s; the limit is wide for a slow computer.
      expect(performance.now() - started).toBeLessThan(700);
    }
    expect((await at("json", `${closed}|`))!.labels).toEqual(["name"]);
  });

  it("F23: offers a key after any value, and none in the string of a value", async () => {
    for (const value of ['","', '" "', '"{"', '"a, "', "1", '[1, "x"]', '{"z": ","}']) {
      const text = `{"name": 1, "b": ${value}, "na|"}`;
      expect((await at("json", text))?.labels ?? [], text).toContain("name");
    }
    expect(await at("json", '{"name": ["x", "na|"]}')).toBeNull();
    expect(await at("json", '{"name": 1, "b": "a, na|"}')).toBeNull();
    expect(await at("json", '{"name": 1, "b": "a, na|')).toBeNull();
  });

  it("knows a comment far into a document that is not read yet", async () => {
    const info = languageById("python")!;
    const doc = `${"delta = 1\n".repeat(20_000)}# de`;
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [(await loadHighlight(info))!],
    });
    const setup = await loadSetup(info, highlightKey(info), null);
    let result = suggest(setup, new CompletionContext(state, doc.length, false));
    // Each request reads on for a while; a slow computer may need more than one.
    for (let i = 0; i < 100 && result; i++) {
      result = suggest(setup, new CompletionContext(state, doc.length, false));
    }
    expect(result).toBeNull();
  });

  it("F37, F38: knows a finished word also when the list leaves it out", async () => {
    const learned = await taught("python", "connect connection");
    expect(await at("python", "connect|", { learned })).toBeNull();
    expect((await at("python", "connec|", { learned }))!.labels).toContain("connection");
    // After a dot no keyword is offered, but it is still a word.
    expect(await at("ruby", "class_name = 1\nself.class|")).toBeNull();
    expect(await at("ruby", "endpoint = 1\nrange.end|")).toBeNull();
    expect(await at("javascript", "catchAll = 1; p.catch|")).toBeNull();
    expect((await at("javascript", "catchAll = 1; p.catchA|"))!.labels).toEqual(["catchAll"]);
  });

  it("F39, F42: the relatives of JSON have the words of the file", async () => {
    const jq = "let $total := 1\nlet $b := 2 return $tot|";
    expect((await at("jsoniq", jq, { explicit: true }))!.labels).toContain("$total");
    const five = "{ width: 1, // the wid|\n}";
    expect((await at("json5", five, { explicit: true }))!.labels).toContain("width");
    const comments = '{"name": 1, // na|\n}';
    expect(await at("json-with-comments", comments)).toBeNull();
    expect((await at("json-with-comments", comments, { explicit: true }))!.labels).toContain(
      "name",
    );
    const url = '{"name": 1, "url": "http://a.b", "na|"}';
    expect((await at("json", url))!.labels).toEqual(["name"]);
  });

  it.each([
    ["css", ":root { --main-color: red; --ma|: blue }", ["--main-color"]],
    ["css", ":root { --main-dark: red } a { color: var(--main|) }", ["--main-dark"]],
    ["css", "<!-- --> :root { --main-dark: red } a { color: var(--|) }", ["--main-dark"]],
    ["css", ":root{--a-1: 1; --a-#{$n}: 1} a{width: var(--a-|)}", ["--a-1"]],
    [
      "css",
      ":root{--w-1\\/2: 1; --w-1\\/20: 1} a{width: var(--w-1|)}",
      ["--w-1\\/2", "--w-1\\/20"],
    ],
    ["css", ":root { --qualit|: 1; --qualità: 2 }", ["--qualità"]],
    ["css", ":root{--🎨main-dark:2} a{color:var(--🎨main|)}", ["--🎨main-dark"]],
    ["css", ":root{--€main-dark:2} a{color:var(--€main|)}", ["--€main-dark"]],
    ["scss", "$main-dark: blue; a { color: $main| }", ["$main-dark"]],
    ["scss", "$gap-large: 1; .a-#{$gap|} { }", ["$gap-large"]],
    ["sass", "$main-dark: blue\na\n  color: $main|", ["$main-dark"]],
    ["less", "@main-dark: blue;\n@main|: red;", ["@main-dark"]],
    ["less", "@rr-x: 1; .rr-y { } .y-@{rr|} { }", ["rr-x"]],
    ["less", "@🎨main-dark:2; a{color:@🎨main|}", ["@🎨main-dark"]],
    ["less", "@main: 1; @imp|", ["@import"]],
    ["less", "@importance: 1; a { width: @imp| }", ["@import", "@importance"]],
    [
      "html",
      "<style>:root { --main-dark: red } a { color: var(--main|) }</style>",
      ["--main-dark"],
    ],
  ])("F41, F51, F53-F60: offers the variables by itself (%s, %s)", async (id, text, all) => {
    expect((await at(id, text))!.labels).toEqual(all);
  });

  it.each([
    // The document has the name: it is finished, however declared or written.
    ["less", "@size-large: 1px;\n.m(@size) { width: @size| }"],
    ["less", "@detached: { a: b }; @detached-x: 1; a { @detached| }"],
    ["less", "@rr-x: 1; .x { width: @rr| } .y-@{rr} { }"],
    ["scss", "$gap-large: 1; a { margin: -$gap; padding: -$gap| }"],
    [
      "css",
      "@property --main { syntax: '*' } :root { --main-dark: red } a { color: var(--main|) }",
    ],
    // Its own name, read on both sides of the cursor.
    ["css", ":root { --main|bg: red }"],
    ["css", ":root{--width-1|\\/2: 1}"],
    ["scss", "$main-|bg: red;"],
    ["less", "@main-|bg: red;"],
    // Words that only look like it, and a style read as plain text.
    ["less", ".size-large { width: @size| }"],
    ["vue", '<style lang="scss">$main-dark: red; a { color: $main| }</style>'],
  ])("F43, F47-F50, F54-F57: closes on a finished variable (%s, %s)", async (id, text) => {
    expect(await at(id, text)).toBeNull();
  });

  it("F47, F49: also when it is far, before or after the cursor", { timeout: 60_000 }, async () => {
    const rules = "a { color: red }\n".repeat(7_000);
    for (const [id, one, more] of [
      ["less", "@main: 1;", "@main-dark: 1;\nb { color: @main| }\n"],
      ["scss", "$main: 1;", "$main-dark: 1;\nb { color: $main| }\n"],
    ] as const) {
      expect(await at(id, one + rules + more)).toBeNull();
      expect(await at(id, more + rules + one)).toBeNull();
      expect((await at(id, more + rules))!.labels).toHaveLength(1);
    }
  });

  it("finds the variables of a large style sheet in a moment", async () => {
    const rules = ".card--large { --gap-x: 1; color: var(--main-color); margin: -$gap }\n";
    const text = `:root { --main-dark: 1 }\n${rules.repeat(15_000)}a { color: var(--main|) }`;
    expect(text.length).toBeGreaterThan(1_000_000);
    const setup = await loadSetup(languageById("css")!, "css text/css", null);
    const pos = text.indexOf("|");
    const state = EditorState.create({ doc: text.replace("|", "") });
    const started = performance.now();
    for (let i = 0; i < 5; i++) suggest(setup, new CompletionContext(state, pos, false));
    const each = (performance.now() - started) / 5;
    expect(each).toBeLessThan(200);
  });

  it("still gives the variables when asked, never the one at the cursor to itself", async () => {
    const ask = async (id: string, text: string) =>
      (await at(id, text, { explicit: true }))?.labels ?? [];
    expect(await ask("css", ":root { --main-dark: red } a { color: var(--main|) }")).toContain(
      "--main-dark",
    );
    expect(await ask("scss", "$main-dark: blue; a { color: $main| }")).toContain("$main-dark");
    expect(await ask("less", "@main-dark: blue; a { color: @main| }")).toContain("@main-dark");
    expect(await ask("css", ":root { --main|bg: red }")).not.toContain("--mainbg");
    expect(await ask("css", ":root{--width-1|\\/2: 1}")).not.toContain("--width-1\\/2");
    expect(await ask("scss", "$main-|bg: red;")).not.toContain("$main-bg");
    expect(await ask("less", "@main-|bg: red;")).not.toContain("@main-bg");
  });

  it.each([
    ["scss", "$main-dark: 1; a { color: $|; }", ["$main-dark"]],
    ["scss", "$main-dark: 1; a{ @include x($|); }", ["$main-dark"]],
    ["scss", "$main-dark: 1; a{ @include x($m|); }", ["$main-dark"]],
    ["css", ":root { --main: 1; --🎨: 2; } .card--large { color: var(--|) }", ["--main", "--🎨"]],
    ["less", "@main-dark: 1; .y-@{other} { } a{color:@{|}}", ["main-dark", "other"]],
    ["vue", "<style>:root { --main: red } a { color: var(--|) }</style>", ["--main"]],
  ])(
    "F59: asked at a sign, gives the variables and nothing else (%s, %s)",
    async (id, text, all) => {
      const r = (await at(id, text, { explicit: true }))!;
      expect([...r.labels].sort()).toEqual(all);
      expect(r.labels.length).toBe(new Set(r.labels).size);
    },
  );

  it("F60: gives the at-rules, in Less with the variables when asked", async () => {
    const ask = async (id: string, text: string) =>
      (await at(id, text, { explicit: true }))!.labels;
    for (const text of ["@main:1; @med|", "@main:1;\n@|", "@main:1; a { @| }"]) {
      expect(await ask("less", text), text).toEqual(expect.arrayContaining(["@media", "@main"]));
    }
    expect(await ask("css", "a { @| }")).toContain("@media");
    expect(await ask("css", "a { @| }")).not.toContain("color");
    expect((await at("scss", "@inc|"))!.labels).toEqual(["@include"]);
    // CodeMirror reads such a style as plain text: words, when asked for.
    expect(await at("vue", '<style lang="scss">@inc|</style>')).toBeNull();
    expect(await at("css", "@inc|")).toBeNull();
    for (const rule of ["@media", "@for", "@font-face"])
      expect(await at("scss", `${rule}|`)).toBeNull();
  });

  it("F61: names full of escapes do not stop the editor", async () => {
    for (const escape of ["\\4f60", "\\01F600", "\\4f60 ", "\\a", "\\-", "\\a\u3000"]) {
      const name = "--" + escape.repeat(40);
      const started = performance.now();
      await at("css", `:root{${name}: re|}`);
      await at("css", `:root{${name}| : red}`, { explicit: true });
      await at("less", `@${name}: 1; a { color: re| }`);
      expect(performance.now() - started, escape).toBeLessThan(1000);
    }
  });

  it.each(["sass", "scss", "css", "less", "stylus"])(
    "F62, F64: tags and standard values are finished words of a style sheet (%s)",
    async (id) => {
      const indented = id === "sass" || id === "stylus";
      const rule = (text: string) => (indented ? `nav\n  ${text}` : `nav {\n  ${text}\n}`);
      for (const tag of ["li", "tr", "table", "em", "input", "col", "select", "time"]) {
        expect(await at(id, rule(`${tag}|`)), tag).toBeNull();
      }
      for (const value of ["dark", "light", "paint", "under", "flow", "text"]) {
        expect(await at(id, rule(`color: ${value}|`)), value).toBeNull();
      }
    },
  );

  it("F63: a name after a dot or a # is completed, never followed by a property", async () => {
    const mixin = ".btn-large(){}\n.b { color: red; .btn-la| }";
    expect((await at("less", mixin))!.labels).toEqual(["btn-large"]);
    for (const [id, text] of [
      ["less", mixin],
      ["less", ".btn-large(){}\n.b { &:extend(.bt|) }"],
      ["less", "#ns { .mixin() {} }\n.b { #ns.mi| }"],
      ["css", "a { color: #fa| }"],
    ] as const) {
      const r = await at(id, text, { explicit: true });
      expect(r?.labels ?? [], text).not.toContain("-webkit-align-content");
    }
  });

  it("F65, F67, F72: after a # the list comes when no color can be meant, or when asked", async () => {
    for (const id of ["css", "less", "scss"]) {
      const ids = "#feedback { }\n#side-menu { }\na:hover ";
      expect((await at(id, `${ids}#si| { }`))!.labels, id).toEqual(["side-menu"]);
      expect(await at(id, `${ids}#feed| { }`), id).toBeNull();
      expect((await at(id, `${ids}#feedback-|`))?.labels ?? [], id).toEqual([]);
      const asked = await at(id, `${ids}#feed| { }`, { explicit: true });
      expect(asked!.labels, id).toContain("feedback");
    }
    // Only in a style sheet.
    expect((await at("c", "#def|"))!.labels).toContain("define");
  });

  it("F88, F90: tells a comment or raw text still open from a sign that only looks like one", async () => {
    for (const [id, text, label] of [
      ["javascript", 'const delta = 1; const p = s.replace(/\\/*$/, "");\nde|', "delta"],
      ["php", '<input type="file" accept="image/*">\n<?php $a = 1; fun|', "function"],
      ["php", "<?php $a = <<<EOT\nx/* y\nEOT;\nfun|", "function"],
      ["php", "<?php $a = <<<'EOT'\n x\n  EOT;\nfun|", "function"],
      ["php", "<?php $a = 1 << 2; fun|", "function"],
      ["html", "<p>image/*</p><script>\nconst delta = 1; de|</script>", "delta"],
      ["html", "<p>image/*</p><style>\np { disp| }</style>", "display"],
    ] as const) {
      expect((await at(id, text))?.labels ?? [], text).toContain(label);
    }
    for (const text of [
      "<?php $delta = 1; $s = <<<EOT\nsome de|",
      '<?php $delta = 1; $s = <<<"EOT"\nsome de|',
      "<?php class A { function f() { $s = <<<SQL\nselect * de|\n } }",
      "<?php class A { function f() { $s = <<<'SQL'\nselect\n de|\n } }",
    ]) {
      expect(await at("php", text), text).toBeNull();
    }
  });

  it("F89, F94: tells strings and semicolons inside a style attribute", async () => {
    for (const text of [
      `<p style="font-family: 'In|'">`,
      `<p style="background: url('im|')">`,
      `<p style='font-family: "In|`,
      `<p style="background: url(im|)">`,
    ]) {
      expect(await at("html", text), text).toBeNull();
    }
    for (const [text, label] of [
      ['<p style="background: url(data:image/png;base64,AA==) no-re|">', "no-repeat"],
      ['<p style="background: url(data:image/png;base64,AA==) ce|">', "center"],
      ['<p style="color: /* a; b */ re|"', "red"],
      [`<p style="font-family: 'a;b', se|">`, "serif"],
      [`<p style="font-family: 'a;b'; colo|">`, "color"],
    ] as const) {
      expect((await at("html", text))?.labels ?? [], text).toContain(label);
    }
  });

  it("F91: offers the pseudo-classes after a tag of indented Sass", async () => {
    expect((await at("sass", "a:ho|\n  color: red"))!.labels).toContain("hover");
    expect((await at("sass", "a:ho|\n  color: red"))!.labels).not.toContain("hotpink");
    expect((await at("sass", "li:first-ch|\n  color: red"))!.labels).toContain("first-child");
    expect((await at("sass", "a\n  color:re|"))!.labels).toContain("red");
  });

  it("F92: in a string, a variable after its sign finds the name without it", async () => {
    for (const [id, text, label] of [
      ["fish", "set config_dir 1\necho $conf|", "config_dir"],
      ["kotlin", 'val name = 1\nval b = "$na|"', "name"],
      ["dart", "var name = 1;\nvar b = '$na|';", "name"],
      ["dart", "var name = 1;\nvar b = 'hi $na|';", "name"],
      ["dart", "var name = 1;\nvar b = 'hi$na|';", "name"],
      ["groovy", 'def name = 1\ndef b = "$na|"', "name"],
      ["scala", 'val name = 1\nval b = s"$na|"', "name"],
      ["julia", 'name = 1\nb = "$na|"', "name"],
    ] as const) {
      const r = await at(id, text, { explicit: true });
      expect(r?.labels ?? [], text).toContain(label);
      // The package keeps only what matches the text from there on: the sign must be out.
      expect(text.slice(r!.result.from, text.indexOf("|")), text).not.toContain("$");
    }
  });

  it("F93, F95: offers the values after a name the engine does not know, or an interpolation", async () => {
    for (const [id, line, value] of [
      ["css", "-ms-overflow-style: no|", "none"],
      ["css", "font-display: re|", "red"],
      ["css", "p: color: re|", "red"],
      ["css", "background: url(data:image/png;base64,AA==) no-re|", "no-repeat"],
      ["scss", "#{$prop}: re|", "red"],
      ["scss", "margin-#{$side}: au|", "auto"],
      ["scss", "transition: opacity #{$t} ea|", "ease"],
      ["less", "@{prop}: re|", "red"],
    ] as const) {
      const text = `.a {\n  ${line}\n  margin: 0;\n}`;
      expect((await at(id, text))?.labels ?? [], `${id} ${text}`).toContain(value);
    }
  });

  it("F96: a variable starts at its sign also right after a minus", async () => {
    for (const [id, text, label] of [
      ["powershell", "$delta = 1\n$x = $y - $del|", "$delta"],
      ["powershell", "$delta = 1\n$x = $y-$del|", "$delta"],
      ["powershell", "$delta = 1\n$x = 10-$del|", "$delta"],
      ["powershell", "$x = $total-$delta\n$del|", "$delta"],
      ["nginx", "set $delta 1;\nset $x $y-$del|", "$delta"],
    ] as const) {
      expect((await at(id, text))?.labels ?? [], text).toContain(label);
    }
  });

  it("F97: finds the name after its sign also past another variable or a blank", async () => {
    for (const [id, text] of [
      ["dart", "var name = 1; var b = '$first $na|';"],
      ["dart", "var name = 1; var b = '$a$na|';"],
      ["dart", "var name = 1; var b = '${first} $na|';"],
      ["dart", "var name = 1; var b = '''\n  $na|\n''';"],
      ["groovy", 'def name = 1\ndef b = "$first $na|"'],
      ["groovy", 'def name = 1\ndef b = "$a$na|"'],
      ["groovy", 'def name = 1\ndef b = """\n  $na|\n"""'],
    ] as const) {
      const r = await at(id, text, { explicit: true });
      expect(r?.labels ?? [], text).toContain("name");
      expect(text.slice(r!.result.from, text.indexOf("|")), text).toBe("na");
    }
  });

  it("F98: a conflict marker, or a heredoc named in a comment or a text, opens nothing", async () => {
    for (const text of [
      "<?php\n$delta = 1;\n<<<<<<< HEAD\n$a = 1;\n=======\n$a = 2;\n>>>>>>> b\nfun|",
      "<?php\n// see <<<EOT\n$a = 1;\nfun|",
      "<?php\n/* see <<<EOT\n*/\n$a = 1;\nfun|",
      "<?php\n$a = <<<ONE\nsee <<<TWO\nx\nONE;\nfun|",
    ]) {
      expect((await at("php", text))?.labels ?? [], text).toContain("function");
    }
    expect(await at("php", "<?php\n$delta = 1; // <<<A\n$s = <<<EOT\nsome de|")).toBeNull();
  });

  it("F99: a string with two slashes hides nothing of the style sheet", async () => {
    for (const id of ["css", "scss", "less"]) {
      const r = await at(id, "nav {\n  content: ' // ';\n  colo|\n}");
      expect(r?.labels ?? [], id).toContain("color-scheme");
      expect(r!.labels, id).not.toContain("color-burn");
      const pseudo = await at(id, 'nav { content: " // "; }\nli:ho| { }');
      expect(pseudo?.labels ?? [], id).toContain("hover");
      expect(pseudo!.labels, id).not.toContain("hotpink");
    }
    const scss = "p {\n  // don't; a: b\n  color: re|\n  margin: 0;\n}";
    expect((await at("scss", scss))!.labels).toContain("red");
  });

  it("F100: after @page and its colon come the pages, not values", async () => {
    for (const id of ["css", "scss", "less", "sass"]) {
      expect((await at(id, "@page :fi| { }"))?.labels, id).toEqual(["first"]);
      expect((await at(id, "@page toc:le| { }"))?.labels, id).toEqual(["left"]);
    }
    expect((await at("less", "@main: re|;"))!.labels).toContain("red");
    expect((await at("scss", "$main: re|;"))!.labels).toContain("red");
  });

  it("F101: finds a name in a Groovy string also after a property", async () => {
    for (const before of [
      "$user.firstName ",
      "$a.b.c ",
      "$a.",
      "${a.b} ",
      "Hi $app. See $ver... ",
    ]) {
      const text = `def lastName = 1\nprintln "${before}$las|"`;
      const r = await at("groovy", text, { explicit: true });
      expect(r?.labels ?? [], text).toContain("lastName");
      expect(text.slice(r!.result.from, text.indexOf("|")), text).toBe("las");
    }
  });

  it("F102: offers the variables inside a closed heredoc as in a string", async () => {
    for (const use of ["some {$de|}", "some $de|"]) {
      const text = `<?php $delta = 1; $x = <<<EOT\n${use}\nEOT;\n`;
      expect((await at("php", text))?.labels ?? [], text).toContain("$delta");
    }
    expect(await at("php", "<?php $delta = 1; $x = <<<EOT\nsome de|\nEOT;\n")).toBeNull();
  });

  it("F103: the markup before a style sheet is not part of its first rule", async () => {
    for (const id of ["html", "vue"]) {
      expect((await at(id, "<style>\n@page :fi| {}</style>"))?.labels, id).toEqual(["first"]);
      const page = "<p>&copy; Acme: x</p>\n<style>\n";
      expect((await at(id, `${page}li:ho| { }</style>`))?.labels ?? [], id).toContain("hover");
      expect((await at(id, `${page}bo| { }</style>`))?.labels ?? [], id).toContain("body");
      const rule = `${page}p {\n  color: re|\n  margin: 0;\n}</style>`;
      expect((await at(id, rule))?.labels ?? [], id).toContain("red");
    }
  });

  it("F104, F105: every colon of @page has the pages, a variable named like it does not", async () => {
    for (const id of ["css", "scss", "less"]) {
      expect((await at(id, "@page :first, :le| { }"))?.labels, id).toEqual(["left"]);
      expect((await at(id, "@page :left:bl| { }"))?.labels, id).toEqual(["blank"]);
      expect((await at(id, "@page { margin: au| }"))?.labels ?? [], id).toContain("auto");
    }
    expect((await at("less", "@page-bg:re|;"))?.labels ?? []).toContain("red");
    expect((await at("less", "p { @page-width:au|; }"))?.labels ?? []).toContain("auto");
  });

  it("F106: a comment may follow the code with no space", async () => {
    for (const id of ["scss", "less"]) {
      const inside = "p {\n  color: red;//top: 0; left: 0\n  disp|\n  margin: 0;\n}";
      expect((await at(id, inside))?.labels ?? [], id).toContain("display");
      const after = "p { color: red; }//top: 0; left: 0\nli:ho| { }";
      expect((await at(id, after))?.labels ?? [], id).toContain("hover");
      const address = "p {\n  background: url(http://a.b/c;d) no-re|\n  margin: 0;\n}";
      expect((await at(id, address))?.labels ?? [], id).toContain("no-repeat");
    }
  });

  it("F107, F108: a dollar that is only text in a heredoc opens nothing", async () => {
    for (const text of [
      "<?php $files = 1; $sh = <<<'SH'\nfor f in $files; do echo $fi|\nSH;\n",
      "<?php $delta = 1; $x = <<<EOT\nsome \\$de|\nEOT;\n",
      "<?php $x = <<<EOT\nCosts $50, now $5|\nEOT;\n",
      "<?php $x = <<<SQL\nselect $10, $1|\nSQL;\n",
    ]) {
      expect(await at("php", text), text).toBeNull();
    }
    const twice = "<?php $delta = 1; $x = <<<EOT\nsome \\\\$de|\nEOT;\n";
    expect((await at("php", twice))?.labels ?? []).toContain("$delta");
  });

  it("F109: two slashes inside a long inline image are not a comment", async () => {
    const image = `data:image/png;base64,${"iVBORw0K".repeat(400)}//8A${"AAAA".repeat(20)}`;
    for (const id of ["css", "scss", "less"]) {
      for (const url of [`url("${image}")`, `url(${image})`]) {
        const text = `.i {\n  background: ${url} no-repeat;\n  color: re|\n  margin: 0;\n}`;
        expect((await at(id, text))?.labels ?? [], id).toContain("red");
      }
    }
  });

  it("F110: a comment cut by the limit of what is read hides nothing", async () => {
    const line = "some words of prose: with a colon\n";
    for (const id of ["css", "scss", "less"]) {
      for (let size = 1_900; size < 2_100; size += 7) {
        const prose = line.repeat(80).slice(0, size);
        const text = `.a {\n  margin: 0; /* ${prose} */\n  color: re|\n  margin: 0;\n}`;
        expect((await at(id, text))?.labels ?? [], `${id} ${size}`).toContain("red");
      }
    }
  });

  it("F111: a sign that closes no comment hides nothing far down a style sheet", async () => {
    const rules = ".b { margin: 0; padding: 0 }\n".repeat(100);
    for (const id of ["css", "scss", "less"]) {
      for (const line of [
        ...(id === "css"
          ? []
          : ["// matches **/foo\n  color: re|", "margin: 0; // */* x\n  color: re|"]),
        'background: url("a*/b") re|',
        'content: "*/" re|',
      ]) {
        const text = `${rules}.a {\n  ${line}\n  margin: 0;\n}`;
        expect((await at(id, text))?.labels ?? [], `${id} ${line}`).toContain("red");
      }
    }
  });

  it("F81: offers the values of a declaration also before others", async () => {
    const cases: [string, string, string][] = [
      ["display", "fl", "flex"],
      ["color", "re", "red"],
      ["position", "ab", "absolute"],
      ["text-align", "ce", "center"],
      ["color", "whit", "white"],
    ];
    for (const id of ["css", "scss", "less"]) {
      for (const [name, typed, value] of cases) {
        for (const rule of [
          `p {\n  ${name}: ${typed}|\n  margin: 0;\n}`,
          `p {\n  margin: 0;\n  /* a; b */ ${name}: ${typed}|\n  padding: 0;\n}`,
          `p { ${name}:${typed}| }`,
        ]) {
          const r = await at(id, rule);
          expect(r?.labels ?? [], `${id} ${rule}`).toContain(value);
          expect(r!.labels, rule).not.toContain("required");
        }
      }
      expect((await at(id, "p { a:ho| { } }"))!.labels, id).toContain("hover");
      expect((await at(id, "input:re| { }"))!.labels, id).toContain("required");
      expect((await at(id, "p {\n  disp|\n  margin: 0;\n}"))!.labels, id).toContain("display");
    }
    const style = "<style>p {\n  color: re|\n  margin: 0;\n}</style>";
    for (const id of ["html", "vue"]) expect((await at(id, style))!.labels).toContain("red");
  });

  it("F84: the style attribute has its list also while its quote is open", async () => {
    for (const [text, label] of [
      ['<p style="backg|></p>', "background"],
      ['<p style="color: re|></p>', "red"],
      ['<p class="a" style="color: blue; backg|></p><p>text</p>', "background"],
      ['<p style="backg|', "background"],
      ["<p style='margin: 0; color: re|", "red"],
    ] as const) {
      const r = await at("html", text);
      expect(r?.labels ?? [], text).toContain(label);
      expect(r!.labels, text).not.toContain("required");
    }
    expect(await at("html", '<p title="backg|')).toBeNull();
    expect(await at("html", '<p>style="backg|')).toBeNull();
  });

  it("F82, F87: a language without a highlighter waits to be asked", async () => {
    for (const [id, text] of [
      ["postcss", ".default { }\na { color: #def| }"],
      ["elixir", "delta = 1\n# de|"],
      ["elixir", 'delta = 1\nx = "de|'],
      ["zig", "const delta = 1;\n// de|"],
    ] as const) {
      expect(languageById(id), id).toBeDefined();
      expect(await at(id, text), text).toBeNull();
      expect((await at(id, text, { explicit: true }))!.labels.length, text).toBeGreaterThan(0);
    }
  });

  it("F83, F85: stays quiet in the HTML of PHP, in open comments and open raw strings", async () => {
    for (const [id, text] of [
      ["php", "<p>Hello fun|"],
      ["php", '<p style="color: #def|'],
      ["php", "<?php\n$delta = 1;\n/** some de|"],
      ["php", "<?php\nclass A { public $delta;\n/**\n * some de|\n function f() {} }"],
      ["java", "class A { int delta;\n/**\n * some de|\n void f() {} }"],
      ["java", "class A { int delta;\n/* some de|"],
      ["go", "package a\nfunc delta() { q := `select de|"],
      ["go", "package a\nfunc delta() { q := `select\n de|"],
    ] as const) {
      expect(await at(id, text), text).toBeNull();
    }
    for (const [id, text] of [
      ["java", 'class A { int delta; String s = "/*"; int x = de| }'],
      ["java", "class A { int delta; /* a */ int x = de| }"],
      ["go", "package a\nfunc delta() { q := `a` + de| }"],
      ["php", "<p>Hello</p> <?php $a = 1; de|"],
      ["javascript", "const delta = '/*'; de|"],
    ] as const) {
      expect((await at(id, text))?.labels ?? [], text).toContain(
        id === "php" ? "default" : "delta",
      );
    }
  });

  it("F86: a variable used with a sign finds the name declared without it", async () => {
    for (const [id, text, label] of [
      ["shell", "config_dir=/etc\necho $conf|", "config_dir"],
      ["shell", "config_dir=/etc\necho ${conf|", "config_dir"],
      ["shell", "for filename in *; do rm $file|", "filename"],
      ["perl", "my @config = (1);\nprint $conf|", "config"],
      ["tcl", "set config 1\nputs $conf|", "config"],
      ["dockerfile", "ARG CONFIG_DIR=1\nRUN echo $CON|", "CONFIG_DIR"],
      ["php", "<?php $config = 1; $conf|", "$config"],
      ["powershell", "$config = 1\n$conf|", "$config"],
    ] as const) {
      expect((await at(id, text))?.labels ?? [], text).toContain(label);
    }
    expect((await at("shell", "echo $do|"))?.labels ?? []).not.toContain("done");
  });

  it("F70: the first variable of a large style sheet does not wait for its whole tree", async () => {
    const rules = ".card--large { --gap-x: 1; color: var(--main-color) }\n".repeat(11_000);
    for (const [id, before, end] of [
      ["css", "a { color: var(--ga", ") }"],
      ["css", "a { color: var(", ") }"],
      ["css", "a { color: var(-", ") }"],
      ["css", "a { color: var(--gap-x, ", ") }"],
      ["css", "a { color: var(--gap-x, -", ") }"],
      ["scss", "a { color: var(--gap-x, ", ") }"],
      ["scss", "$gap: 1;\na { color: $g", " }"],
    ] as const) {
      const info = languageById(id)!;
      const setup = await loadSetup(info, highlightKey(info), null);
      const doc = rules + before + end;
      const pos = doc.length - end.length;
      const state = EditorState.create({
        doc,
        selection: { anchor: pos },
        extensions: [(await loadHighlight(info))!],
      });
      ensureSyntaxTree(state, doc.length, 20_000);
      const started = performance.now();
      const r = suggest(setup, new CompletionContext(state, pos, true));
      expect(performance.now() - started, before).toBeLessThan(700);
      expect(
        r!.options.map((o) => o.label),
        before,
      ).toContain(before.includes("var") ? "--gap-x" : "$gap");
    }
  }, 60_000);

  it("F73: with too many names, keeps the nearest", async () => {
    const icons = Array.from({ length: 6_000 }, (_, i) => `$icon-${i}: 1;`).join("\n");
    const scss = `${icons}\n$main-dark: 1;\na { color: $mai| }\n$main-far: 1;\n${icons}`;
    expect((await at("scss", scss))!.labels.sort()).toEqual(["$main-dark", "$main-far"]);
    const keys = Array.from({ length: 6_000 }, (_, i) => `"icon${i}": 1,`).join("\n");
    const json = `{${keys}\n"name": 1,\n"na|": 2}`;
    expect((await at("json", json))!.labels).toEqual(["name"]);
  });

  it("F68: reads the variables of a huge style sheet within reach only", async () => {
    const rules = ".card--large { color: red; margin: 0 }\n".repeat(30_000);
    const setup = await loadSetup(languageById("css")!, "css text/css", null);
    const doc = `a { --main-far: 1 }\n${rules}a { --main-near: 1; color: var(--main`;
    const r = suggest(
      setup,
      new CompletionContext(
        EditorState.create({ doc, selection: { anchor: doc.length } }),
        doc.length,
        false,
      ),
    );
    expect(r!.options.map((o) => o.label)).toEqual(["--main-near"]);
  });

  it("goes on by itself with at-rules and with names that only look like variables", async () => {
    for (const id of ["css", "scss"])
      expect((await at(id, "@med|"))!.labels, id).toEqual(["@media"]);
    expect((await at("vue", "<style>@med|</style>"))!.labels).toEqual(["@media"]);
    const block = ".card--large { color: red }\n.card--la| { }";
    expect((await at("css", block))!.labels).toEqual(["card--large"]);
  });

  it("F44: JSON5 and JSONiq, whose comments the grammar does not know, wait to be asked", async () => {
    expect(await at("json5", "{ width: 1, // the wid|\n}")).toBeNull();
    expect(await at("json5", '{ timeout: 1,\n a: {\n b: "time|" } }')).toBeNull();
    expect(await at("jsoniq", "let $total := 1 (: the tot| :)")).toBeNull();
  });

  it("F45: a learned word does not close the list when the learned words are off", async () => {
    const learned = await taught("python", "conf");
    setCompletionSettings((key) => key !== LEARNED_SETTING);
    const r = await at("python", "config = 1\nconf|", { learned });
    setCompletionSettings(null);
    expect(r?.labels).toEqual(["config"]);
  });

  it("F46: a finished name of CSS or HTML closes the list", async () => {
    const cases: [string, string][] = [
      ["css", "a { color| }"],
      ["css", "a { display: inline| }"],
      ["css", "a:first| {}"],
      ["css", "th| {}"],
      ["scss", "a { display: flex| }"],
      ["html", "<th|"],
      ["html", "<col|"],
      ["html", "<button form|></button>"],
      ["vue", "<style>a { display: flex| }</style>"],
    ];
    for (const [id, text] of cases) {
      const r = await at(id, text);
      // `first` alone is no pseudo-class: there a longer one may go on.
      if (text.startsWith("a:first")) expect(r?.labels ?? []).not.toContain("first");
      else expect(r, text).toBeNull();
    }
  });

  it("F52: offers the keys of JSON also before the comma is there", async () => {
    for (const text of [
      '{"name": 1\n "na|"}',
      '{"name": "x"\n "na|"}',
      '{"name": true\n "na|',
      '{"name": 1, "b": {"c": 1}\n "na|"}',
      '{"name": 1, "b": [1]\n "na|"}',
      '{"name": 1, "b": {"c": [{}]\n "na|"}}',
    ]) {
      expect((await at("json", text))?.labels, text).toEqual(["name"]);
    }
    for (const text of [
      '{"name": 1, "b": [1 "na|"]}',
      '{"name": 1, "b": [{"c": 1} "na|"]}',
      '{"name": 1, "b" "na|"}',
    ]) {
      expect(await at("json", text), text).toBeNull();
    }
  });

  it("F18: does not offer a finished name in another case", async () => {
    expect(await at("sql", "Customer\nselect * from customer|")).toBeNull();
    expect(await at("sql", "CUSTOMER Customers\nselect * from customer|")).toBeNull();
    expect(await at("pascal", "Player := 1;\nplayer|")).toBeNull();
    expect(await at("python", "Player = 1\nplayer|")).toBeNull();
    // A longer one still comes, and the other case can be asked for.
    expect((await at("python", "Players = 1\nplayer|"))!.labels).toEqual(["Players"]);
    const asked = (await at("python", "Player = 1\nplayer|", { explicit: true }))!;
    expect(asked.labels).toContain("Player");
  });

  it("F4: stays out of a string that has no closing quote yet", async () => {
    expect(await at("json", '{"name": 1,\n "b": "na|')).toBeNull();
    expect(await at("java", 'class A { String x = "de|')).toBeNull();
    expect(await at("java", 'class A { String x = "a de|;\n}')).toBeNull();
    expect(await at("css", 'a { content: "de|')).toBeNull();
    expect(await at("php", "<?php $x = <<<EOT\nsome ec|\nEOT;\n")).toBeNull();
    // Code inside a string is code, and an apostrophe that is not a quote is none.
    expect((await at("javascript", "naval = 1; x = `a ${na|}`"))!.labels).toContain("naval");
    expect((await at("python", 'naval = 1\nx = f"{na|}"'))!.labels).toContain("naval");
    expect((await at("rust", "naval; fn a<'x>(b: &'x st|"))!.labels).toContain("str");
  });

  it("F33: thousands of cursors do not slow a request down", async () => {
    const info = languageById("python")!;
    const setup = await loadSetup(info, highlightKey(info), null);
    const doc = "name_one = name_two\n".repeat(10_000);
    const heads = Array.from({ length: 10_000 }, (_, i) => EditorSelection.cursor(i * 20 + 4));
    const state = EditorState.create({
      doc,
      selection: EditorSelection.create(heads),
      extensions: [EditorState.allowMultipleSelections.of(true), (await loadHighlight(info))!],
    });
    const started = performance.now();
    const result = suggest(setup, new CompletionContext(state, 4, false));
    // It took more than a second.
    expect(performance.now() - started).toBeLessThan(500);
    expect(result!.options.map((o) => o.label)).toEqual(["name_two"]);
  });

  it("F8: offers no tag in the comments and CDATA of XML", async () => {
    expect(await at("xml", "<root><item/><!-- <it| --></root>")).toBeNull();
    expect(await at("xml", "<root><item/><!-- <it|")).toBeNull();
    expect(await at("xml", "<root><item/><![CDATA[ <it| ]]></root>")).toBeNull();
  });

  it("F9: offers CSS, not tags, in the style attribute of HTML", async () => {
    const r = (await at("html", '<p style="colo|">'))!;
    expect(r.labels).toContain("color");
    expect(r.labels).not.toContain("colgroup");
  });

  it("F10: stays quiet in the text of JSX and XML", async () => {
    expect(await at("tsx", "const x = <p>some de|</p>;")).toBeNull();
    expect((await at("tsx", "const x = <p>{de|}</p>;"))!.labels).toContain("default");
    expect(await at("xml", "<root><item/>some it|</root>")).toBeNull();
  });

  it("F14: every learned word can be reached", async () => {
    const words = Array.from(
      { length: 80 },
      (_, i) => `co${String.fromCharCode(97 + (i % 26))}x${i}`,
    );
    const learned = await taught("python", [...words, "cozczz"].join(" "));
    const r = (await at("python", "co|", { learned }))!;
    expect(r.labels).toContain("cozczz");
  });

  it("F15: prefers the words near the cursor when there are too many", () => {
    const far = Array.from({ length: 12_000 }, (_, i) => `w${i.toString(36)}`).join(" ");
    const state = EditorState.create({ doc: `${far}\nnearmezz\nne\nafterwards ${far}` });
    const at = state.doc.toString().indexOf("\nne\n") + 1;
    const words = wordsAround(state, at, at + 2, false);
    expect(words).toContain("nearmezz");
    expect(words).toContain("afterwards");
    expect(words.length).toBeLessThanOrEqual(5_000);
  });

  it("F16: reads no more than its reach on a line without end", () => {
    const state = EditorState.create({ doc: `faraway ${"x ".repeat(150_000)}cutted nearby ne` });
    const end = state.doc.length;
    const read = vi.spyOn(state, "sliceDoc");
    expect(wordsAround(state, end - 2, end, false)).toEqual(["nearby", "cutted"]);
    const [from, to] = read.mock.calls[0]!;
    expect(to! - from!).toBeLessThanOrEqual(200_100);
  });
});
