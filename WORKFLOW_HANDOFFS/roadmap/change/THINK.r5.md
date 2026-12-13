# roadmap: THINK r5, evolution EV-004 (syntax color palettes)

**Kind:** `evolution`.

**Trigger:** owner messages of 2026-12-12 and 2026-12-13 (verbatim).

At the check of `m1-themes` (2026-12-12), point 2 of three requests:

"2 - vorrei introdurre la possibilita di inventare in app un tema palette di colori per le sintassi dei linguaggi. La possibilita di definire per operatori di accesso variabili, classi, nomi di funzioni da me create, operatori vari, variabili primitive etc etc questi sono solo degli esempi, un colore per tema chiaro scuro per il particolare linguaggio. Inoltre, la possibilita di esportare un file con le info del tema ed eventualmente importarne uno da me creato in app."

Answers to the questions (2026-12-12, AskUserQuestion): when, "M1, dopo la barra (Recommended)" (an M1 task right after `m1-title-bar`, folding in the file import part of TH-03); granularity, "Generale + per linguaggio (Recommended)" (colors per category for every language, plus exceptions for one language, light and dark separately).

Starting this evolution (2026-12-13): "avvia EV-004". Answers (AskUserQuestion): how a palette relates to the color themes, "Entrambe" (a named palette of its own, used over any color theme, and the option to save a palette as the adjustments of one color theme); how fine the categories, "Medie, ~30 (Recommended)".

**Observed vs expected.**
- Observed: syntax colors come only from the color theme (`m1-themes`): 17 `syntax*` tokens per theme, mapped from Lezer tags in `src/lib/editor/syntax.ts`; a user changes them only by writing a theme file by hand; TH-03 (M2) imports a whole VS Code color theme file. No feature or task gives an editor of syntax colors, per-language colors, or export and import of such colors.
- Expected: the owner's feature in FEATURES and in an M1 ROADMAP task after `m1-title-bar`.

## Evidence (`env/dev` a29de3c)

- `src/lib/editor/syntax.ts`: one `HighlightStyle` maps Lezer tags to the `--wb-syntax-*` variables (17: keyword, control, string, number, comment, type, function, variable, property, operator, punctuation, tag, attribute, meta, heading, link, invalid).
- `src/app/style/themes.ts`: `SYNTAX_SCOPES` maps TextMate scopes to those 17 tokens; theme files (`src/themes/*.json`, `<data>/themes/*.json`) are a VS Code color theme subset; `m1-themes` THINK decision 2 ignores `fontStyle`.
- FEATURES: 76 features (Must 41, Should 21, Could 14); TH-01 and TH-02 delivered (m1-themes), TH-03 (Should, M2) "VS Code theme JSON import", UI-03 (m1-title-bar).
- ROADMAP: 74 TASK REQUEST blocks; M1 has 28 tasks; T52 `m2-theme-import` (TH-03, M2); T35 `m1-mvp-release` lists the M1 tasks as dependencies.
- External facts for the new task (how VS Code lets users customize syntax colors and the format of those customizations, how TextMate scope names carry the language, which highlight tags the Lezer parsers emit, so which ~30 categories can be told apart) are **not yet retrieved**: F2-KB retrieves them into a new KB topic, with sources; the decisions below that depend on them become constraints of the task, not settled choices.

## Proposed decisions

1. **TH-04 Syntax color palettes** (owner request; Must, M1, size L). An editor in the app to make named syntax palettes:
   - about 30 color categories that the parsers tell apart (owner: "Medie, ~30"), including the owner's examples: member-access operators, variables, classes, functions defined in the code and functions called, other operators, primitive types; the exact list from F2's evidence (Lezer tags), each category falling back to a broader one (a defined function to function, function to the theme's color);
   - a color for the light and for the dark variant of each category;
   - general colors for every language plus exceptions for one language (owner: "Generale + per linguaggio");
   - a live preview on a sample of the chosen language in both variants, with a contrast warning (not a block) against the editor background;
   - a palette is used in one of two ways (owner: "Entrambe"): as the active syntax palette over any color theme ("Theme colors" stays the default), or saved as the adjustments of one color theme family, which then apply only with that family;
   - export a palette to a JSON file chosen by the user, and import one: our own format, and the syntax colors (`tokenColors`) of a VS Code color theme file, read as a palette (the file import part of TH-03, owner);
   - palettes stored in the data directory, the choice in the settings; how exactly is decided in the task (file-system writes: a HIGH-risk trigger of the task).
2. **TH-03 narrowed.** "VS Code theme JSON import" (M2) keeps the import of a whole color theme (workbench colors and syntax colors) into `<data>/themes`; importing only the syntax colors of such a file is part of TH-04.
3. **Task T71 `m1-syntax-palettes`** (M1, after `m1-title-bar`): depends on `m1-themes`, `m1-title-bar` and `m1-settings-ui`; a dependency of `m1-mvp-release`; HIGH-risk candidate: file-system writes (palette files, export); expected plan size 6 steps. The M1 demo script gains a step (make a palette with a Python exception, export it, import it).
4. **KB topic q. Syntax color customization** from retrieved sources: VS Code's user customization of token colors (`editor.tokenColorCustomizations`, `textMateRules`, per-theme blocks) and of semantic tokens; TextMate scope naming (the language suffix, e.g. `keyword.control.python`); the Lezer highlight tags (`@lezer/highlight` `tags` and their modifiers such as `definition`, `function`, `standard`); sources appended to the table.
5. **FEATURES:** TH-04 row (requested, Must, L, depends on TH-01 and ED-11, M1), the requested-feature row "Syntax color palettes", the M1 milestone list, TH-03's description narrowed, counts 77 (Must 42, Should 21, Could 14).
6. **ROADMAP:** T71 block with every field; D18; M1 count 29; T35 dependency; T52 intent narrowed; Must coverage row TH-04; HIGH-risk row; demo step.
7. **The KB check** (`check_docs.py`) requires topic q and the feature name "Syntax color palettes".

## Impact (C2)

- **affected_paths:** `docs/KNOWLEDGE_BASE.md`, `docs/FEATURES.md`, `docs/ROADMAP.md`, `WORKFLOW_HANDOFFS/kb-feature-spec/checks`.
- **Reopened:** the completed steps whose paths include affected paths (S1–S3, C3–C6, D2–D5, E3–E6), re-verified by F5-VERIFY.
- **Invariants:**
  - existing feature IDs and task slugs unchanged; every existing Must still covered;
  - no source code;
  - KB topics a–p unchanged except the Sources table;
  - existing task blocks unchanged except T35's dependencies and T52's intent;
  - the roadmap check unchanged (it still rejects an unknown dependency).

## Insertion (C3)

`new_milestone`: every r4 step is complete. The F-steps are appended after them.

## Risk

Approval-gate level **MEDIUM**: docs and one check script; no code, no dependency. The HIGH risk (file-system writes) belongs to the future task and is listed for it. Rollback: `git revert` of the EV-004 squash commit.

Contingencies: K1..K12 apply as written in change-assurance
