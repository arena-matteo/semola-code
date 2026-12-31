# THINK: m1-autocomplete-basic, revision 1

## Evidence (2026-12-30)

- KB §h, phase 1: completions follow the active language: keywords, words of the file, symbols of the syntax tree. AC-01 is a Must of the MVP.
- `@codemirror/autocomplete` 6.20.4 (MIT) is already installed, brought by the language packages (`docs/DEPENDENCIES.md`), and not used by the editor. Using it makes it a direct dependency: a HIGH trigger of this project, although nothing new is downloaded. Its code is about 90 kB before minification.
- The editor takes only the `Language` of each package, never its completions (`src/lib/editor/highlight.ts`). `lang-css`, `lang-less`, `lang-sass` and `lang-html` have completion sources of their own.
- `learning.suggest(language, prefix, previous)` exists and waits for this task. `largeFile` is the facet that keeps features off in large files.
- **Keyword lists can be derived from what is installed.** The registry has 869 languages, 310 with a highlighter, through 122 loaders. A throwaway script gave words for 9 Lezer grammars (the names of their keyword nodes) and 69 of 102 stream modes (the words written in the mode's file that the mode itself colors as keyword, builtin or atom, alone on a line). That covers about 199 registry languages.
- The 33 modes that give few or no words are mostly formats without keywords (diff, YAML, TOML, properties, Markdown, XML); a few are languages: CMake, COBOL, Common Lisp, Forth, Gherkin, Z80.
- The other 559 languages of the registry have no highlighter: nothing to derive a list from.

## Decisions of the owner (2026-12-30)

1. Suggestions appear by themselves while typing, and with Ctrl+Space.
2. Enter and Tab accept.
3. Keywords for as many languages as possible, not only the most used.

## Decisions

1. **Keyword lists, generated.** `scripts/languages/keywords.mjs` writes one JSON list per loader key into `src/lib/editor/keywords/` and is run by hand when the packages change; `--check` compares the committed lists with what the installed packages give, and is part of `npm run verify`.
   - One list per loader key and not per language id, as the roadmap said: 310 ids share 122 loaders, and copies would drift.
   - The words are cleaned: two characters or more, no duplicates, sorted by code unit; words that the mode takes from other uses of its file are kept out by an exclusion list with a reason each.
   - For the six languages above, short lists written by hand from the public reference of each language, in a file of their own that the generator merges.
   - Every other language still gets the words of the file and the learned ones. The number of languages covered is counted by a test and written in the README.
2. **Sources**, one module `src/lib/editor/completion.ts` that merges them and removes duplicates, because each package source alone would repeat words:
   - keywords of the language; in HTML, Vue and PHP those of the language at the cursor (the script, the style);
   - words of the file around the cursor (CodeMirror's `completeAnyWord`, which reads the text in cached pieces and stops at a limit);
   - symbols: JSON keys of the file, in a key's place; XML tags and attributes already used, and the tag to close; CSS, Less and Sass from their packages; HTML tags and attributes from its package;
   - learned words, those usually following the previous word first.
   - Order: learned after the previous word, symbols, words of the file, keywords, other learned words; then the closer match.
   - Languages that ignore case (SQL, Pascal, Visual Basic and others marked in the lists): a word typed in capitals is completed in capitals.
3. **When it shows.** While typing, from two characters on; from one with Ctrl+Space, or none. Never by itself in comments and in plain strings, except JSON keys and attribute values with known names. Not in large files nor read-only ones. A word already complete with nothing longer to offer shows nothing, so that Enter goes to a new line.
4. **Keys.** Enter and Tab accept while the list is open, else they do what they do today. Esc closes the list first. A command **Trigger Suggest** (`editor.action.triggerSuggest`) in the palette with Ctrl+Space; on macOS also Option+Esc, as in VS Code, because the system may use Ctrl+Space to change the keyboard's language. The keymap test covers clashes.
5. **Settings**, both `language` scoped and applied at once: `editor.autocomplete` (default true) for everything, Trigger Suggest included; `editor.learnedSuggestions` (default true) for the learned words, which are also off when `languages.learning` is off.
6. **Loaded on first use.** The package, the module and the list come with dynamic `import()` when a document is first shown, so that the start does not get slower; the size of the first script before and after goes in the evidence.
7. **Look and access.** The list uses the theme's colors through the `--wb-*` variables, in the twelve themes; an icon per kind with its name for screen readers; the package's texts in EN and IT through `CM_PHRASES`.
8. **Log.** `completion.accept {language, source}` and `completion.load {language, ms, outcome}`. Never a word.
9. **Tests.** Per source; order and duplicates; keys (Enter, Tab, Esc, with the list closed too); several cursors; settings on and off live; large and read-only files; comments and strings; an end-to-end test in the mounted workbench: typing `de` in a Python file offers `def` and Enter writes it. A file of 1 MB: the time of a request measured and recorded.
10. **SonarQube is looked at early.** The pull request is opened as a draft before the review, so that what SonarQube finds is corrected inside the review step. T31 needed a further revision because it was looked at in the last step.

## Owner's check (S5)

In the debug build: `def` in Python and `SELECT` in SQL; a word of the file; a JSON key; an XML tag; a CSS property; Enter, Tab and Esc; a new line after a complete word; Ctrl+Space and, on the Mac, Option+Esc; nothing in a comment; the two settings; light and dark theme; Italian.

## Out of scope

Snippets (T51), language servers (T62), auto-correction (T63), completions from other files, documentation next to a suggestion. The regular expressions and the other findings of SonarQube in delivered code.

## Limits that stay

- The lists are as good as the modes: some words are functions or builtins more than keywords, and new words of a language arrive with an update of the packages.
- 559 languages without a highlighter have no keywords.

## Order

After PR #92 (T31) is merged: both change `CHANGELOG.md`, `README.md` and `docs/ROADMAP.md`. `env/dev` is merged into the branch before S1.

## Alternatives not chosen

- The packages' own completions as they are: only for ten languages, and with repeated words.
- Lists by hand for all: long, and each word would need a check.
- Lists from another project (highlight.js, Prism): a new dependency to follow, for words that the installed modes already have.
- A completion of our own: the package has the accessibility, the keys and the several cursors that we would have to write.

## Risk

HIGH by two triggers: a new direct runtime dependency (`@codemirror/autocomplete`, already installed) and more than 10 files. No file is written, no IPC, Rust or network change. For a user, `editor.autocomplete` off gives today's editor back. Rollback: revert of the squash commit; the two settings, if written in a settings file, are then ignored as unknown keys.
