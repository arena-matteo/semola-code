# THINK: m1-syntax-highlighting

## Evidence (2026-12-12, `env/dev` 068bd29)

- The registry (`src/lib/languages/registry.json`, Linguist v9.8.2) has 869 languages; 310 have a `loader` (Linguist's `codemirror_mode`), 104 distinct keys. The registry does not carry Linguist's `codemirror_mime_type`, which tells the dialect of a shared mode: with it there are 129 (mode, MIME) pairs (`clike` alone serves C, C++, C#, Java, Kotlin, Scala, Objective-C, Squirrel; `javascript` serves JavaScript, TypeScript, JSON, JSON-LD).
- Packages (npm, all MIT, CodeMirror 6 family already in use at `@codemirror/language` 6.13.1):
  - first-party parsers: `@codemirror/lang-javascript` 6.2.5, `lang-python` 6.2.1, `lang-html` 6.4.12, `lang-css` 6.3.1, `lang-json` 6.0.2, `lang-xml` 6.1.0, `lang-markdown` 6.5.3, `lang-cpp` 6.0.3, `lang-java` 6.0.3, `lang-rust` 6.0.2, `lang-sql` 6.10.0, `lang-php` 6.0.2, `lang-yaml` 6.1.3, `lang-go` 6.0.1, `lang-sass` 6.0.2, `lang-less` 6.0.2, `lang-vue` 0.1.3, `lang-wast` 6.0.2;
  - `@codemirror/legacy-modes` 6.5.5: 99 stream modes (CodeMirror 5 ports) covering every other key except `haml`, `slim`, `smarty`, `soy`, `twig` and `rst` (6 modes, 8 languages), which have no CodeMirror 6 mode.
  - `@codemirror/language-data` 6.5.2 maps 143 languages by name and extension to the same packages; its names and extension guesses do not follow our registry (by extension it maps e.g. "B" to Brainfuck), so it is not used.
- The editor has no token colors: `tokenTheme` (`src/lib/editor/editor.ts`) colors the chrome from the style tokens (`src/app/style/tokens.ts`, light and dark palettes with a WCAG contrast test). Large documents (`largeFile` facet, ED-16) are plain by design.
- Documents carry `language` and `languageBy` since T23; the status bar shows the name.
- The perf job (cold start, RAM, artifact sizes, large file) runs on `main` only; artifact sizes are in `scripts/perf/budgets.json`.

## Decisions

1. **Which languages.** Every registry language with a loader (owner: all 310) gets a highlighter; the 8 languages whose mode has no CodeMirror 6 port (modes `haml`, `slim`, `smarty`, `soy`, `twig`, `rst`) and every language without a loader stay plain text, listed by the coverage test.
2. **The dialect.** The registry generator (`scripts/languages/generate.py`, a T23 deliverable extended here, not fixed) adds `mime` (Linguist's `codemirror_mime_type`) to each entry; registry regenerated from the same commit, generator tests extended.
3. **Packages.** The 18 first-party `@codemirror/lang-*` packages above and `@codemirror/legacy-modes`, pinned exactly in `package.json` (dependencies), licenses in `docs/DEPENDENCIES.md`. First-party parsers take precedence (better trees, folding, bracket matching for later tasks); legacy modes cover the rest through `StreamLanguage`. `htmlembedded` (ASP.NET, EJS, ERB, JSP) uses the HTML parser; `gfm` uses Markdown.
4. **Loading.** `src/lib/editor/highlight.ts`: a table from (loader, MIME) to an `import()` per package or legacy mode file, so Vite emits one chunk each and nothing loads until a document of that language opens. A per-editor `Compartment` holds the language; it is set when the editor shows a document and again when the document's language changes (Save As). Loads are cached; a failed load leaves the document plain and is logged. Large documents never load a language. Log `highlight.load {language, mode, ms, outcome}` (no path, no content).
5. **Colors.** The palettes in `tokens.ts` gain syntax keys (keyword, control, string, number, comment, type, function, variable, property, operator, punctuation, tag, attribute, meta/annotation, heading, link, invalid) in a Modern style chosen by the owner (keywords blue, comments green, strings orange-brown, types teal; values of our own, not copied); CSS variables `--wb-syntax-*`; a `HighlightStyle` maps Lezer tags to them. Each syntax color has contrast at least 4.5:1 on the editor and the active-line backgrounds, checked by the existing contrast test. m1-themes later replaces the values per theme.
6. **Bundle size.** `npm run build` before the dependencies and after the wiring: the entry chunk's size and the total of the emitted chunks, recorded in evidence; the entry chunk may grow only by the shared highlighter code (no language package in it).
7. **Checks.**
   - Coverage test (`src/lib/editor/highlight-coverage.test.ts`): every registry language resolves to a loader or is in the explicit plain list; the report counts highlighted languages; every loader's `import()` actually resolves under Vitest.
   - Unit tests: the compartment changes with the document's language, large documents stay plain, a failing loader leaves the text plain and logs.
   - Contrast test for the syntax colors; generator tests for `mime`.
8. **Roadmap.** m1-themes (TH-01) lists the owner's examples (GitHub, Solarized, Modern, Gruvbox) beside Xcode's defaults as original palettes in those styles.
9. **The owner's check:** files in several languages (a first-party one, a legacy one, an embedded HTML one, a plain one, a large one) in the debug build, in light and dark.

## Revision 2 (2026-12-12, the owner's choice after S3)

- S3 found that `src/lib/editor/syntax.ts` imports the highlight tags from `@lezer/highlight`, which `@codemirror/language` 6.13.1 installs (one copy, 1.2.5, range `^1.0.0`) but `package.json` does not declare. Asked whether to leave it undeclared or declare it, the owner chose: "b (con possibilita di avanzamento/upgrade della versione in futuro)".
10. **`@lezer/highlight` becomes a direct dependency**, pinned exactly at 1.2.5 like every front-end package (`package.json` and the lockfile, in S4), and listed in `docs/DEPENDENCIES.md` under the runtime packages instead of the transitive ones. Upgrading stays possible: it is a deliberate change of the pin, within the range `@codemirror/language` accepts (`^1.0.0` today), made together with the CodeMirror packages so that a single copy stays installed; `docs/DEPENDENCIES.md` says so.
