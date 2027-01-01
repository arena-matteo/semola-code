import { describe, expect, it } from "vitest";
import { jsonLanguage } from "@codemirror/lang-json";
import { xmlLanguage } from "@codemirror/lang-xml";
import { htmlLanguage } from "@codemirror/lang-html";
import { vueLanguage } from "@codemirror/lang-vue";
import { yamlLanguage } from "@codemirror/lang-yaml";
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { Language } from "@codemirror/language";
import {
  allIds,
  buildOutline,
  filterOutline,
  outlineFamily,
  pathAt,
  type OutlineFamily,
  type OutlineNode,
} from "./model";
import { tomlPath } from "./line-builders";
import type { SyntaxNodeLike } from "./tree-builders";
import { languageById } from "../languages";

const parsers: Partial<Record<OutlineFamily, Language>> = {
  json: jsonLanguage,
  xml: xmlLanguage,
  html: htmlLanguage,
  yaml: yamlLanguage,
  markdown: markdownLanguage,
};

function outline(family: OutlineFamily, text: string, limit?: number) {
  const lang = parsers[family];
  return buildOutline(family, text, lang ? lang.parser.parse(text) : null, limit);
}

/** label (detail) kind, indented, for readable expectations. */
function show(nodes: readonly OutlineNode[], depth = 0): string[] {
  return nodes.flatMap((n) => [
    `${"  ".repeat(depth)}${n.label}${n.detail !== undefined ? ` (${n.detail})` : ""} ${n.kind}`,
    ...show(n.children, depth + 1),
  ]);
}

const at = (text: string, part: string) => text.indexOf(part);

describe("outline family", () => {
  it("comes from the registry's mode, for every language of a family", () => {
    const fam = (id: string) => outlineFamily(languageById(id));
    expect(["json", "json5", "jsonld", "jupyter-notebook"].map(fam)).toEqual(Array(4).fill("json"));
    expect(["xml", "svg", "xml-property-list", "xslt", "maven-pom"].map(fam)).toEqual(
      Array(5).fill("xml"),
    );
    expect(["html", "vue", "java-server-pages", "svelte"].map(fam)).toEqual(Array(4).fill("html"));
    expect(["yaml", "raml"].map(fam)).toEqual(["yaml", "yaml"]);
    expect(["markdown", "mdx"].map(fam)).toEqual(["markdown", "markdown"]);
    expect(fam("toml")).toBe("toml");
    expect(["ini", "java-properties", "editorconfig", "git-config"].map(fam)).toEqual(
      Array(4).fill("ini"),
    );
    expect(["javascript", "python", "rust"].map(fam)).toEqual([null, null, null]);
    expect(outlineFamily(null)).toBeNull();
  });
});

describe("JSON outline", () => {
  const text = `{
  "name": "semola",
  "nested": { "list": [1, "two", { "deep": null }], "esc\\"aped": true },
  "empty": {},
  "items": []
}`;

  it("shows keys with counts for objects and arrays, values for scalars, items by index", () => {
    expect(show(outline("json", text).nodes)).toEqual([
      'name ("semola") key',
      "nested ({2}) object",
      "  list ([3]) array",
      "    0 (1) key",
      '    1 ("two") key',
      "    2 ({1}) object",
      "      deep (null) key",
      '  esc"aped (true) key',
      "empty ({0}) object",
      "items ([0]) array",
    ]);
  });

  it("gives each node the range of its property or item", () => {
    const nodes = outline("json", text).nodes;
    const nested = nodes[1]!;
    expect(text.slice(nested.from, nested.to)).toMatch(/^"nested": \{ "list".*true \}$/);
    const two = nested.children[0]!.children[1]!;
    expect(text.slice(two.from, two.to)).toBe('"two"');
  });

  it("lists a top-level array's items and keeps the parts of broken text", () => {
    expect(show(outline("json", '[{"a": 1}, 2]').nodes)).toEqual([
      "0 ({1}) object",
      "  a (1) key",
      "1 (2) key",
    ]);
    const broken = outline("json", '{"a": 1, "b": {"c": , "d": 2}, "e"').nodes;
    expect(broken.map((n) => n.label)).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("makes repeated labels unique and stable ids", () => {
    const nodes = outline("json", '{"a": {"x": 1}, "a": {"x": 2}}').nodes;
    expect(nodes.map((n) => n.id)).toEqual(["/a", "/a#2"]);
    expect(nodes[1]!.children[0]!.id).toBe("/a#2/x");
  });
});

describe("XML outline", () => {
  const text = `<?xml version="1.0"?>
<ns:root xmlns:ns="urn:x" id="r">
  <item name="first" a="1">text</item>
  <!-- comment -->
  <ns:empty/>
  <group><item id="i2"/></group>
</ns:root>`;

  it("shows elements with their id or name, namespaces as written, attributes first", () => {
    expect(show(outline("xml", text).nodes)).toEqual([
      "ns:root (r) element",
      "  @xmlns:ns (urn:x) attribute",
      "  @id (r) attribute",
      "  item (first) element",
      "    @name (first) attribute",
      "    @a (1) attribute",
      "  ns:empty element",
      "  group element",
      "    item (i2) element",
      "      @id (i2) attribute",
    ]);
  });

  it("gives elements their whole range", () => {
    const item = outline("xml", text).nodes[0]!.children[2]!;
    expect(text.slice(item.from, item.to)).toBe('<item name="first" a="1">text</item>');
  });
});

describe("HTML outline", () => {
  it("labels elements tag#id.class without attribute nodes; script and style are leaves", () => {
    const text =
      '<!doctype html><html><body id="b" class="x  y"><div><p>t</p><br></div><script>var a = 1</script></body></html>';
    expect(show(outline("html", text).nodes)).toEqual([
      "html element",
      "  body#b.x.y element",
      "    div element",
      "      p element",
      "      br element",
      "    script element",
    ]);
  });

  it("works for Vue's template", () => {
    const text =
      '<template><div id="app"><span/></div></template>\n<script>export default {}</script>';
    const tree = vueLanguage.parser.parse(text);
    expect(show(buildOutline("html", text, tree).nodes)).toEqual([
      "template element",
      "  div#app element",
      "    span element",
      "script element",
    ]);
  });
});

describe("YAML outline", () => {
  it("shows mappings and sequences like JSON", () => {
    const text = 'a:\n  b: 1\n  c:\n    - x\n    - k: v\nd: "s"\ne: [1, 2]\nf: {g: 1}\nh:\n';
    expect(show(outline("yaml", text).nodes)).toEqual([
      "a ({2}) object",
      "  b (1) key",
      "  c ([2]) array",
      "    0 (x) key",
      "    1 ({1}) object",
      "      k (v) key",
      'd ("s") key',
      "e ([2]) array",
      "  0 (1) key",
      "  1 (2) key",
      "f ({1}) object",
      "  g (1) key",
      "h () key",
    ]);
  });

  it("gives one node per document when there are several", () => {
    const text = "a: 1\n---\nb: 2\n";
    expect(show(outline("yaml", text).nodes)).toEqual([
      "1 document",
      "  a (1) key",
      "2 document",
      "  b (2) key",
    ]);
  });
});

describe("Markdown outline", () => {
  const text =
    "# Title\n\nintro\n\n## One\n\ntext\n\nSetext\n---\n\n### Deep ###\n\nmore\n\n# Next\n";

  it("nests headings by level, ATX and Setext", () => {
    expect(show(outline("markdown", text).nodes)).toEqual([
      "Title heading",
      "  One heading",
      "  Setext heading",
      "    Deep heading",
      "Next heading",
    ]);
  });

  it("covers each heading's section up to the next heading as high", () => {
    const one = outline("markdown", text).nodes[0]!.children[0]!;
    expect(text.slice(one.from, one.to)).toBe("## One\n\ntext");
    const title = outline("markdown", text).nodes[0]!;
    expect(text.slice(title.to)).toMatch(/^\n\n# Next/);
  });
});

describe("TOML outline", () => {
  const text = `title = "x" # comment
owner.name = "me"

[server]
host = "a"
ports = [
  8000,
  "8001=x",
]
text = """
key = not a key
"""

[server.tls]
on = true

[[products]]
name = "Hammer"

[[products]]
name = "Nail"
`;

  it("shows tables, arrays of tables, dotted keys and keys, skipping multi-line values", () => {
    expect(show(outline("toml", text).nodes)).toEqual([
      'title ("x") key',
      "owner object",
      '  name ("me") key',
      "server section",
      '  host ("a") key',
      "  ports ([…) key",
      '  text ("""…) key',
      "  tls section",
      "    on (true) key",
      "products ([2]) array",
      "  0 object",
      '    name ("Hammer") key',
      "  1 object",
      '    name ("Nail") key',
    ]);
  });

  it("widens a key over its multi-line value and a table over its keys", () => {
    const nodes = outline("toml", text).nodes;
    const ports = nodes[2]!.children[1]!;
    expect(text.slice(ports.from, ports.to)).toBe('ports = [\n  8000,\n  "8001=x",\n]');
    const server = nodes[2]!;
    expect(text.slice(server.from, server.to)).toMatch(/^\[server\][\s\S]*on = true$/);
  });

  it("splits dotted names with quotes", () => {
    expect(tomlPath('a."b.c". d')).toEqual(["a", "b.c", "d"]);
  });
});

describe("INI and properties outline", () => {
  it("shows sections with their keys and keys before any section", () => {
    const text = 'top=1\n; comment\n[core]\n\teditor = vim\nbare\n[remote "origin"]\nurl = x\n';
    expect(show(outline("ini", text).nodes)).toEqual([
      "top (1) key",
      "core section",
      "  editor (vim) key",
      "  bare () key",
      'remote "origin" section',
      "  url (x) key",
    ]);
  });

  it("reads properties: =, : and space, continued lines, escapes and ! comments", () => {
    const text = "! comment\na.b = 1\nc: 2\nd 3\nlong = one, \\\n  two\nkey\\ with\\ space = v\n";
    const nodes = outline("ini", text).nodes;
    expect(show(nodes)).toEqual([
      "a.b (1) key",
      "c (2) key",
      "d (3) key",
      "long (one,) key",
      "key with space (v) key",
    ]);
    expect(text.slice(nodes[3]!.from, nodes[3]!.to)).toBe("long = one, \\\n  two");
  });
});

describe("outline helpers", () => {
  const text = '{"server": {"host": "a", "port": 1}, "client": {"host": "b"}}';
  const nodes = outline("json", text).nodes;

  it("stops at the node cap and says so", () => {
    const big = `[${Array.from({ length: 50 }, (_, i) => i).join(",")}]`;
    const cut = outline("json", big, 10);
    expect(cut.count).toBe(10);
    expect(cut.truncated).toBe(true);
    expect(outline("json", big).truncated).toBe(false);
  });

  it("filters by label or detail, case ignored, keeping the parents", () => {
    expect(show(filterOutline(nodes, "HOST"))).toEqual([
      "server ({2}) object",
      '  host ("a") key',
      "client ({1}) object",
      '  host ("b") key',
    ]);
    expect(show(filterOutline(nodes, '"b"'))).toEqual(["client ({1}) object", '  host ("b") key']);
    expect(filterOutline(nodes, "  ")).toHaveLength(2);
  });

  it("finds the path of nodes holding an offset", () => {
    expect(pathAt(nodes, at(text, '"port"') + 2).map((n) => n.label)).toEqual(["server", "port"]);
    expect(pathAt(nodes, 0)).toEqual([]);
  });

  it("lists every id depth first", () => {
    expect(allIds(nodes)).toEqual([
      "/server",
      "/server/host",
      "/server/port",
      "/client",
      "/client/host",
    ]);
  });

  it("gives tree families nothing without a tree", () => {
    expect(buildOutline("json", "{}", null).nodes).toEqual([]);
  });
});

describe("very long lines (CR-001)", () => {
  const spaces = " ".repeat(100_000);
  const cases: [string, OutlineFamily, string, string[]][] = [
    ["a TOML table never closed", "toml", `[a${spaces}x`, []],
    ["a TOML array of tables never closed", "toml", `[[a${spaces}x`, []],
    ["spaces in a TOML value", "toml", `k = a${spaces}x`, ["k key"]],
    ["backslashes in an INI value", "ini", `k = ${"\\".repeat(100_000)}a`, ["k key"]],
  ];
  it.each(cases)("reads %s quickly", (_name, family, text, expected) => {
    const start = performance.now();
    const { nodes } = outline(family, text);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(nodes.map((n) => `${n.label} ${n.kind}`)).toEqual(expected);
  });

  // With a tree made by hand: the Markdown parser of the editor, a library, is slow on such a
  // line by itself (1.5 s for 20,000 spaces), which is not what these measure.
  it.each([
    ["spaces", `# a${spaces}x`],
    ["hashes", `# a ${"#".repeat(100_000)}x`],
  ])("reads %s in a Markdown heading quickly", (_name, text) => {
    const node = (name: string, firstChild: SyntaxNodeLike | null): SyntaxNodeLike => ({
      name,
      from: 0,
      to: text.length,
      type: { isError: false },
      firstChild,
      nextSibling: null,
    });
    const tree = { topNode: node("Document", node("ATXHeading1", null)) };
    const start = performance.now();
    const { nodes } = buildOutline("markdown", text, tree);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(nodes.map((n) => n.label)).toEqual([text.slice(2)]);
  });

  // The time grew with the cube of the length: 2,000 spaces took several seconds.
  it("reads a key before spaces and a line separator quickly", () => {
    const start = performance.now();
    const text = `k${" ".repeat(2000)}x\u2028y\nk2=${" ".repeat(2000)}x\u2028y`;
    const nodes = [...outline("ini", text).nodes, ...outline("toml", text.split("\n")[1]!).nodes];
    expect(performance.now() - start).toBeLessThan(1000);
    expect(nodes.map((n) => n.label)).toEqual(["k", "k2", "k2"]);
  });
});

describe("edges of a line", () => {
  it("TOML: spaces in a table name, comments after a table or a value", () => {
    const text = "[ a . b ] # note\nx = 1  # one\ny = a#b\n[[ c ]]\nz = #\n";
    expect(show(outline("toml", text).nodes)).toEqual([
      "a section",
      "  b section",
      "    x (1) key",
      "    y (a#b) key",
      "c ([1]) array",
      "  0 object",
      "    z (#) key",
    ]);
  });

  it("INI: where a key ends, and a backslash alone is no key", () => {
    const text = "a b = c\nd : e = f\ng\\=h = i\nj   \nk\\:l\n";
    expect(show(outline("ini", text).nodes)).toEqual([
      "a (b = c) key",
      "d (e = f) key",
      "g=h (i) key",
      "j () key",
      "k:l () key",
    ]);
    expect(outline("ini", "k\\").nodes).toEqual([]);
  });

  it("INI: only an odd number of backslashes goes on in the next line", () => {
    expect(outline("ini", "a = 1\\\\\nb = 2").nodes.map((n) => n.label)).toEqual(["a", "b"]);
    expect(outline("ini", "a = 1\\\\\\\nb = 2").nodes.map((n) => n.label)).toEqual(["a"]);
  });

  it("Markdown: closing hashes only after a space", () => {
    const labels = (text: string) => outline("markdown", text).nodes.map((n) => n.label);
    expect(labels("# a ##\n")).toEqual(["a"]);
    expect(labels("# a##\n")).toEqual(["a##"]);
    expect(labels("# a # ##\n")).toEqual(["a #"]);
  });
});
