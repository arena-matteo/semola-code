# REQUEST: m1-language-registry

## Owner (2026-12-12)

> avvia T23

Next roadmap task (docs/ROADMAP.md, T23):

```text
Slug: m1-language-registry
Intent: Generated language registry (id, name, extensions, filenames, interpreters, loader key, preferred save extension) from Linguist languages.yml (MIT) trimmed to supported languages; detection pipeline override → filename → extension → shebang → content sniff → plain text.
Task class: substantial
Context: KB §d decisions 2-3; SX-02.
Constraints: Registry generation script is dev-only and its output is committed with the Linguist commit hash. Attribution in docs/DEPENDENCIES.md.
Expected evidence: Vitest table test: ≥ 150 filename/extension/shebang cases → expected language id.
Out of scope: Highlighting packages.
Depends on: m1-tabs-documents
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-12)

- The status bar shows the detected language: "Sì, mostra il nome (Recommended)" (not clickable until T25).
- How many languages: "Tutti programmazione/markup/dati (~500)". (The real count in Linguist v9.8.2 is 851 of these types; THINK decision 1 adds the 18 prose languages, so Markdown and Text are known.)
- Ambiguous extensions (.h, .m, .pl, .ts…): "2 + scelta manuale", i.e. content heuristics as in Linguist, and the manual choice of T25.
