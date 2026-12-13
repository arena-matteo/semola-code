# m1-syntax-palettes — change CR-001 (revision 2): a simpler Syntax Colors tab

Kind: change_request. Baseline: `plan.r1.approved.json` (revision 1) and its PASS reports S1–S6.

## Trigger

Owner, 2026-12-13, after the check of S6 ("tutto ok"): "risuciamo a rendere un po` piu semplice/naturale la UX per questa cosa?". Answers (AskUserQuestion, all four chosen): click a token in the preview to edit its category ("Clic sul codice"); one variant at a time with a Light/Dark switch and one larger preview ("Una variante alla volta"); ~10 essential categories first, the others under "Advanced" ("Essenziali + avanzate"); one "Apply to: all themes / only <theme> / none" instead of Use and Adjustments ("Un solo \"Applica a\""). Order: "Chiudo T71, poi un task": T71 merged first (PR #63), now this change. The Settings part of the same request is a separate change of `m1-settings-ui`.

Also, from the S6 log: the import of our own format logs `source: "semola"`, which the log's username redaction shows as `<user>` on the owner's machine.

**Observed vs expected.**
- Observed: the tab lists 32 categories in 9 groups with a light and a dark swatch each and two small previews; to change a color the user must know the category's name; "Use" and "Adjustments of <theme>" are two separate controls with overlapping effects.
- Expected: the owner's four simplifications; the behavior of palettes (storage, order, export and import) unchanged.

## Evidence (`env/dev` 35babcf)

- `src/app/SyntaxColorsView.svelte`: `GROUPS` (9), `VARIANTS` shown side by side, two `EditorView` previews painted with every category's resolved color, buttons Use and Adjustments.
- `syntaxStyle.style([tag])` (`lib/editor/syntax.ts`) returns the class CodeMirror puts on a token's span; each category's tags map to one rule, so a span's class tells its category.
- Tests pinning the current tab: `src/app/syntax-colors.test.ts` (tab, picker, export/import in the tab).

## Decisions

12. **One variant at a time.** A Light/Dark switch (segmented, `aria-pressed`) at the top, starting on the variant in use; the category list shows one swatch per category for that variant; one preview, as wide as the editor, for that variant.
13. **Essential and advanced categories.** Ten essential categories always shown: comment, keyword, string, number, type, class, function called, function defined, variable, operator. The other 22 under "More categories" (collapsed, in the same groups as before), which opens by itself when one of them is chosen from the preview.
14. **Click in the preview.** Hovering a token shows its category's name (title and a line under the preview); a click selects that category (the row is highlighted and scrolled into view) and opens the color picker for it. The category comes from the token's highlight class (a map from each category's class, built from `syntaxStyle`); a token without a category (plain text) does nothing.
15. **Apply to.** One themed drop-down per palette: "Not applied", "All themes" (the active palette, `editor.syntaxPalette`), "Only <active family>" (the family's adjustments). Choosing one replaces the other: All themes removes the palette's family; Only <family> sets it and, if this palette was the active one, sets the setting back to the theme's colors. The list shows each palette's state.
16. **Log value.** `palette.import {source}` uses `palette-file` instead of `semola` for our format.
17. **Docs.** README's Syntax colors section and the CHANGELOG entry follow.
18. **Unchanged:** the palette model and stylesheet, the controller and its order, storage in Rust, the color picker, export and import formats.

## Impact (C2)

- **affected_paths:** `src/app/SyntaxColorsView.svelte`, `src/app/style/palette-import.ts`, `src/app/contributions/workbench/locales`, `src/app/contributions/reference`, `src/app/syntax-colors.test.ts`, `src/app/style/palette-import.test.ts`, `README.md`, `CHANGELOG.md`.
- **Reopened:** S3, S4 (their paths include `src`) and S5 (README, CHANGELOG); re-verified by F5-VERIFY. S1 and S2 also list `src`; they are re-verified too.
- **Invariants:** palette files, ids and format; the setting `editor.syntaxPalette` and the order theme < adjustments < active palette; the 32 categories and their fallbacks; export and import formats; the color picker's keyboard and ARIA; IT and EN parity; no colors in logs.

## Safety net (C4)

Suite `palettes-ux`: every test of the palette test files by name (`syntax-colors.test.ts`, `palette-import.test.ts`, `syntax-palette-controller.test.ts`, `palettes.test.ts`, `dropdown.test.ts`, Vitest JUnit) and `verify` (`npm run verify`). Tests of the tab whose subject changes (the two-column layout, Use and Adjustments buttons) are replaced; their ids are declared in `allowed_removals` with the reason, and each has a successor test.

## Insertion (C3)

`new_milestone`: every revision 1 step (S1–S6) is complete; F-steps follow S6.

## Risk

Revision 1's level stays **HIGH** (file-system writes) for the task; this change writes no new files and adds no command or dependency: the UI and one log value change. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
