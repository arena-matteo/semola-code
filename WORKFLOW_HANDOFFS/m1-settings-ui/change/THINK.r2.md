# m1-settings-ui — change CR-001 (revision 2): sections, a side index, collapsible sections

Kind: change_request. Baseline: `plan.r1.approved.json` (revision 1) and its PASS reports S1–S3.

## Trigger

Owner, 2026-12-13, after the check of m1-syntax-palettes: "riusciamo a strutturare in modo piu facilmente leggibile e navigabile anche le impostazioni dell'applicazione?". Answer to the proposal (AskUserQuestion: a side index of sections like VS Code, or collapsible sections, or tabs at the top): "1 e 2" (both the side index and collapsible sections). The sections proposed: Appearance, Editor, Files and explorer, Language, Activity log, Advanced.

**Observed vs expected.**
- Observed: the Settings tab is one list of 17 settings in contribution order, with a search field; nothing groups them.
- Expected: the same settings grouped in named sections, a side index to reach a section, sections that open and close; search still across everything.

## Evidence (`env/dev` 3ee2af7)

- `src/lib/settings/schema.ts`: `SettingSpec` has type, default, enum, scope, title, description, enumLabels; no grouping. Settings come from three contributions: `src/app/contributions/workbench/settings.json` (15), `src/lib/explorer/contributions/settings.json` (`explorer.showHiddenFiles`), `src/lib/workspace/contributions/settings.json` (`files.watcherExclude`); `src/app/contributions/reference/settings.json` mirrors the workbench's.
- `src/lib/settings/form.ts`: `buildRows` (schema order) and `filterRows` (search on key, title, description, value labels).
- `src/app/SettingsView.svelte`: search, a count, one `<ul>` of rows. Since CR-002 of m1-syntax-palettes the explorer closes while Settings is shown, so there is room for an index.

## Decisions

1. **A section per setting.** `SettingSpec.section` (required): `appearance`, `editor`, `files`, `language`, `log`, `advanced`. Appearance: `ui.colorScheme`, `ui.theme`, `editor.syntaxPalette`, `window.titleBarStyle`. Editor: `files.associations`, `languages.learning`. Files and explorer: `files.largeFileThresholdMB`, `files.maxFileSizeMB`, `files.watcherExclude`, `explorer.showHiddenFiles`. Language: `ui.locale`. Activity log: `log.captureContent`, `log.level`. Advanced: `zenity.prompt`. Declared in each contribution's `settings.json`; a test refuses a setting without a known section. `SECTIONS` (order and title keys) in `schema.ts`; `groupRows(rows)` in `form.ts` returns the sections in that order with their rows (contribution order inside), empty sections left out; `buildRows` and `filterRows` unchanged.
2. **Side index** (owner: 1). At the left of the tab a navigation list of the sections with their count (and, while searching, the count of matches); a click opens that section and scrolls it into view; the section in view is marked while scrolling (where the browser supports it).
3. **Collapsible sections** (owner: 2). Each section has a heading button (`aria-expanded`, `aria-controls`) that opens and closes it; all open at first; the state lasts while the app runs. While searching, sections with matches are shown open and sections without are hidden, without changing the state kept for when the search is cleared.
4. **i18n** IT/EN for the six section titles and the index's label.
5. **Unchanged:** every setting's control, validation, saving, Reset, the invalid-settings warning, Open settings.json, the link to Syntax Colors, the search's matching.
6. **Docs:** README Settings, CHANGELOG.

## Impact (C2)

- **affected_paths:** `src/lib/settings/schema.ts`, `src/lib/settings/form.ts`, `src/app/contributions/workbench/settings.json`, `src/app/contributions/reference/settings.json`, `src/lib/explorer/contributions/settings.json`, `src/lib/workspace/contributions/settings.json`, `src/app/SettingsView.svelte`, `src/app/contributions/workbench/locales`, `src/app/contributions/reference`, `src/lib/settings/form.test.ts`, `src/lib/settings/settings.test.ts`, `src/app/settings-view.test.ts`, `src/app/settings-workbench.test.ts`, `README.md`, `CHANGELOG.md`.
- **Reopened:** S1 (`src/lib/settings`, `src/lib/i18n`), S2 (`src/app`, …), S3 (README, CHANGELOG); re-verified by C6-VERIFY after the owner's check (C5).
- **Invariants:** the settings' keys, defaults, scopes, validation and the files written; the search's matching rules; IT and EN parity.

## Safety net (C4)

Suite `settings-sections`: every test of `src/lib/settings/*.test.ts`, `src/app/settings-view.test.ts`, `src/app/settings-workbench.test.ts` and `src/app/settings-warning.test.ts` by name (Vitest JUnit), and `verify` (`npm run verify`). No test is removed; tests whose expected order or layout changes keep their names.

## Insertion (C3)

`new_milestone`: every revision 1 step (S1–S3) is complete; C1–C8 follow S3.

## Risk

LOW to MEDIUM: one view and one schema field; no file format, IPC or dependency change. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
