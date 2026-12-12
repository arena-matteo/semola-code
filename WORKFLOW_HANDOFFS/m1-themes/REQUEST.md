# REQUEST: m1-themes

## Owner (2026-12-12)

> avvia T26

Next roadmap task (docs/ROADMAP.md, T26):

```text
Slug: m1-themes
Intent: Theme file format (VS Code theme JSON subset) → shell CSS variables + CodeMirror theme/HighlightStyle; bundle Semola Light/Dark (Google-like) and Semola Classic Light/Dark (Xcode-like), plus original palettes in the styles of the owner's examples (2026-12-12): GitHub Light/Dark Default, Solarized Light/Dark, Light/Dark Modern (the style of m1-syntax-highlighting's default colors, which become a theme) and Gruvbox Light/Dark; follow OS appearance.
Task class: substantial
Context: KB §k; TH-01, TH-02.
Constraints: Original palettes only. Contrast test: text/background ≥ 4.5:1 for editor foreground and comments (threshold UNVERIFIED, see KB). Themes are JSON under src/themes and in data/themes for user themes.
Expected evidence: Vitest: theme parser + contrast test; screenshots of four themes.
Out of scope: VS Code theme import UI (m2-theme-import). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m1-settings-layering
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-12)

- How a theme is chosen: "Famiglia + chiaro/scuro" — the user picks a family (e.g. Gruvbox); its light or dark variant follows the existing `ui.colorScheme` (system, light, dark); a "Color Theme…" command previews while moving through the list.
- Default family: "Semola Classic" — today's look (Xcode-like chrome, the current syntax colors), so nothing visibly changes for existing users.
