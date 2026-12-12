# REQUEST: m1-syntax-highlighting

## Owner (2026-12-12)

> avvia T24 se hai terminato

Next roadmap task (docs/ROADMAP.md, T24):

```text
Slug: m1-syntax-highlighting
Intent: Lazy-load CodeMirror language support per registry entry (first-party lang-* packages + legacy-modes long tail); coverage report.
Task class: substantial
Context: KB §d decision 1; SX-01. Target list: top ~50 languages plus config/data formats (list fixed in the plan).
Constraints: Each language loads on first use (dynamic import). Bundle-size delta recorded. Coverage test asserts every registry entry resolves to a highlighter or is explicitly plain-text.
Expected evidence: Coverage report (n languages highlighted); bundle-size before/after; perf gate still green.
Out of scope: Themes, outline. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-registry
HIGH-risk triggers: new dependencies (@codemirror/lang-*, legacy-modes)
```

## Owner's decisions (2026-12-12)

- How many languages: "Tutti i 310" — every registry language Linguist links to a CodeMirror mode (310 of 869), not only the ~50 of the roadmap; the rest stay plain text.
- Syntax colors: "1, basati su questi temi d'esempio (oltre a quelli di default di xcode)" with four pictures: GitHub Light/Dark Default, Solarized Light/Dark, Light/Dark Modern, Gruvbox Light/Dark (a Java sample in each).
- Then, asked which style is T24's default while the full themes come with m1-themes: "Stile Modern" — keywords blue, comments green, strings orange-brown, types teal, in a light and a dark palette of our own. The examples (GitHub, Solarized, Modern, Gruvbox) and Xcode's defaults are added to m1-themes' list.
