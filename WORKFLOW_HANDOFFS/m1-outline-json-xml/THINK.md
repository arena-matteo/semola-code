# THINK: m1-outline-json-xml

## Evidence (2026-12-14, `env/dev` ca9b3c5)

- Highlighting (m1-syntax-highlighting) loads a CodeMirror language per document from the registry's `loader` and `mime` (`src/lib/editor/highlight.ts`). The ones with a Lezer syntax tree in the editor are `@codemirror/lang-json` (JSON, JSON5, JSON-LD, Jupyter notebook, OpenAPI JSON…), `@codemirror/lang-xml` (XML, SVG, XSLT, plist, Maven POM, Ant…), `@codemirror/lang-html` (HTML, Svelte, Marko, ASP.NET, EJS, JSP, ERB…), `@codemirror/lang-vue` (Vue), `@codemirror/lang-yaml` (YAML, OpenAPI YAML, RAML, Salt…) and `@codemirror/lang-markdown` (Markdown, MDX, R Markdown…). All are already installed; their parsers (`@lezer/json` 1.0.3, `@lezer/xml` 1.0.7, `@lezer/common` 1.5.7, …) come with them.
- TOML (`toml`) and INI/properties (`properties`: INI, Java properties, EditorConfig, git config…) use legacy stream modes: no syntax tree.
- Large documents (m1-large-file-mode, ED-16) stay plain: no language, no tree.
- `src/lib/languages` (the registry) is a platform module; a feature may import it. A feature cannot import another feature: the shell (`src/app/Workbench.svelte`) owns the editor view and mounts the explorer (`src/lib/explorer/Explorer.svelte`) inside `Sidebar.svelte`.
- The explorer's tree (role `tree`) already has the keyboard of an accessible tree (Up/Down, Left/Right, Home/End, Enter, type-ahead).
- KB §g: tree model `{label, kind, from, to, children}`, debounce 300 ms (proposal), JSON nodes `key {n}` / `[n]`, XML `<tag id|name>`, click selects, cursor highlights, filter a Could.

## Decisions

1. **A feature module `src/lib/outline`** (ADR-0002): `docs/architecture/layers.json` gains `"lib/outline": "feature"`. It imports the platform (`lib/languages`, `lib/i18n`, `lib/log.ts`, `lib/contributions`, …) and CodeMirror's `@codemirror/language` and `@codemirror/state` (npm, already installed), never another feature; only the shell mounts it. **No new dependency.**
2. **Model** (`model.ts`): `OutlineNode {label, detail?, kind, from, to, children}` with `kind` one of `object | array | key | element | attribute | scalar | document | heading | section`. One **builder per family**, chosen from the language's registry `loader`/`mime` (so every language of a family gets it):
   - **JSON** (tree): objects and arrays; a property is its key with `{n}` / `[n]` for objects and arrays, or its value (shortened) for a scalar; array items are their index.
   - **XML** (tree): elements, labelled `<tag>` with the value of `id` or `name` when present, namespaces kept as written (`ns:tag`); attributes are child nodes (`@name = value`) before the child elements.
   - **HTML and Vue** (tree): elements labelled `tag#id.class.class`, without attribute nodes (as in VS Code); `<script>` and `<style>` are leaves.
   - **YAML** (tree): mappings and sequences like JSON (key, `{n}`, `[n]`, scalars shortened); several documents (`---`) give one `document` node each.
   - **Markdown** (tree): headings (ATX and Setext) nested by level.
   - **TOML** (line reader): `[table]` and `[[array of tables]]` with their keys; dotted names nest (`[a.b]` under `a`); multi-line strings are skipped.
   - **INI and properties** (line reader): `[section]` with its keys; keys outside a section at the top; `key=value`, `key: value`, continued lines (`\` at the end) and comments (`;`, `#`, `!`).

   A node's `from`/`to` are offsets in the document. Error nodes from incomplete text are skipped, so the outline keeps the parts that parse. At most **20000 nodes**; past that the outline is cut and says so.
3. **Building.** The shell builds the outline from the active editor's state, **300 ms after** the last change of the text or of the syntax tree (the parser works in the background), with the tree completed up to the end of the document (`ensureSyntaxTree`, at most 200 ms a time, then again later). Nothing is built while the section is collapsed or the side bar shows another view. Large documents, a tab without an editor (Welcome, Settings) and languages without a builder show a message instead ("not available for large files", "no outline for <language>"). Log event `outline.build {language, family, nodes, ms, truncated}`, at debug level when nothing changed in size; `outline.jump {kind}`.
4. **The view** (`OutlineView.svelte`), a collapsible **Outline** section at the bottom of the Explorer side bar (owner's decision), under the file tree; the explorer keeps the rest of the height; the section is about 40% of the side bar when open, at least 120 px; open by default; its open state lasts for the session (layout persistence is T33).
   - A tree with the explorer's keyboard (Up/Down, Left/Right, Home/End, type-ahead, Enter); a kind icon per node; top level expanded at first, the rest collapsed; children are drawn only when expanded (large documents stay light).
   - **Click** (or Enter): the editor selects the node's whole range and scrolls to it; Enter moves the focus to the editor, a click keeps it in the outline.
   - **Follow cursor** (owner's decision): the node holding the cursor (the innermost) is highlighted, its parents are expanded and it is scrolled into view; setting `outline.followCursor` (default true) turns it off; not while the filter has text.
   - **Filter** (owner's decision): a field at the top of the section; nodes whose label contains the text (case ignored) and their parents; matches highlighted; Escape clears it.
   - Header buttons **Collapse All** and the filter.
   - Commands (palette, EN/IT, `src/lib/outline/contributions`): `outline.focus` (Focus on Outline View), `outline.collapse` (Collapse All), `outline.toggleFollowCursor`. The reference catalogs are updated.
5. **Checks.** Vitest: each builder from fixtures (nested JSON with arrays and escapes, XML with attributes and namespaces, HTML with id and classes, YAML with nested mappings, sequences and two documents, Markdown ATX and Setext headings, TOML tables and arrays of tables, INI and properties with continued lines), incomplete text, the node cap, the filter, the node at an offset; the view (expand, keyboard, filter, highlight and reveal). **End-to-end in the workbench** (Vitest with the real editor and the real parsers, like the existing workbench tests): open a JSON and an XML document, click a node, the editor's selection is the node's expected range; move the cursor, the node is highlighted and revealed; a large file shows the message. The owner's check in the app (KDE).
6. **Docs:** README (Outline), docs/ARCHITECTURE.md (the outline feature), docs/FEATURES.md (OL-01, OL-02 and OL-03 delivered here), docs/ROADMAP.md (T53 `m2-outline-yaml-toml`: YAML and TOML delivered by T29, as the owner widened the scope), CHANGELOG.

## Risk

MEDIUM: a change to `docs/architecture/layers.json` (a new feature module), which needs the owner's approval in a plan. No new dependency, no Rust, no IPC change, no data format change.

- Guards: the outline reads the editor's state only, never writes the document except the selection; nothing is built for large files or while hidden; the node cap.
- Rollback: revert the squash commit.

## Revision 2 (2026-12-14, the owner's request at the start of the S5 check)

Evidence: the Activity Bar (`src/app/ActivityBar.svelte`) lists the views `explorer` and `search` of `ActivityView` (`src/app/layout/model.ts`); `Sidebar.svelte` draws the active view; each view's icon is tinted by a theme color (`--wb-icon-explorer`, `--wb-icon-search`, from the palette keys `iconExplorer`, `iconSearch` of the nine bundled themes; an imported theme without the key takes the base theme's value). The layout is not saved across launches (T33).

7. **The Outline is a view of its own (replaces the placement of decision 4).** `ActivityView` gains `"outline"`; the Activity Bar shows a third icon (a list with indented lines, drawn as the others) under Search, labelled "Outline"/"Struttura"; clicking it shows the Outline view in the side bar, clicking it again hides the side bar, as for the other views (`layout.view {view}` logged as now). The Explorer view goes back to the file tree alone.
   - `OutlineView.svelte` fills the side bar: a fixed title "OUTLINE"/"STRUTTURA" (no collapse twisty, no `open` state), Collapse All in the title row, then the filter, the messages and the tree as in decision 4.
   - The outline is built only while the Outline view is shown (side bar visible and `activeView` `outline`).
   - `outline.focus` (Focus on Outline View) shows the Outline view and focuses the tree; `outline.collapse` is available while the view is shown. No new keyboard shortcut.
   - The icon's color: a new palette key `iconOutline` (`--wb-icon-outline`), with a value in each of the nine bundled themes, a hue distinct from Explorer and Search; imported themes take the base theme's value as for the other icons.
   - Tests: the layout model and Activity Bar with three views, the workbench test of the view (in place of the section under the explorer), the end-to-end tests opening the Outline view; the theme tests for the new key.
   - Docs: README (Outline, the Activity Bar), CHANGELOG, docs/ARCHITECTURE.md (the view in the side bar), docs/FEATURES.md (OL-01 note).
   - Then the owner's check again, every point (decision 5).
