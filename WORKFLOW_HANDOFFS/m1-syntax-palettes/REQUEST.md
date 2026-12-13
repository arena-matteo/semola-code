# REQUEST: m1-syntax-palettes

## Owner (2026-12-13)

> avvia T71

Next roadmap task (docs/ROADMAP.md, T71, added by EV-004):

```text
Slug: m1-syntax-palettes
Intent: An editor in the app for named syntax color palettes: about 30 categories that the parsers tell apart (member-access operator, variable, class, function defined and called, operator, primitive type…), a color for light and for dark, general colors plus exceptions for one language, a live preview with a contrast warning; a palette is used over any color theme ("Theme colors" stays the default) or saved as the adjustments of one theme family; export a palette to a JSON file and import one, also the syntax colors of a VS Code color theme file.
Task class: substantial
Context: KB §q; TH-04; D18; m1-themes, m1-syntax-highlighting, m1-title-bar.
Constraints: Categories only where a Lezer tag or modifier tells them apart, each falling back to a broader one and finally to the theme's color. A language exception never changes another language. Palettes and their choice live in the data directory and the settings; writes are atomic and inside the data directory, except the export, which goes to a file the user picks. Imported files are validated (size cap, JSON, colors), never executed. Contrast below 4.5:1 is warned about, not blocked. IT and EN strings. No palette content in the logs beyond names and counts.
Expected evidence: Vitest: category fallback, per-language exception, palette over a theme and as a theme's adjustments, export and import round trip, VS Code tokenColors import; Rust tests for the palette files; the owner's check in the app.
Out of scope: Font styles (bold, italic); whole-theme import (m2-theme-import); semantic highlighting from language servers.
Depends on: m1-themes, m1-title-bar, m1-settings-ui
HIGH-risk triggers: file-system writes
```

The owner's original request (2026-12-12, at the check of m1-themes) and the EV-004 decisions ("Generale + per linguaggio", "Entrambe", "Medie, ~30") are in `WORKFLOW_HANDOFFS/roadmap/change/THINK.r5.md`.

## Owner's decisions (2026-12-13, AskUserQuestion)

- Where the editor opens: "Scheda come Impostazioni (Recommended)": a "Syntax Colors" tab in the editor area, opened by the command "Syntax Color Palettes…" and from a link in Settings; palettes at the left, categories and preview at the right; open files take the colors at once while editing.
- How a color is chosen: "Selettore disegnato dall'app (Recommended)": a hue/saturation square with a slider, a hex field (#RRGGBB) and the theme's colors as shortcuts, all in the theme's colors (the native picker would show the desktop's colors on KDE).
