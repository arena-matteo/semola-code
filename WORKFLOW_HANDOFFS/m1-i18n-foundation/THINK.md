# m1-i18n-foundation: THINK (decision record)

## Evidence (collected 2026-12-07)

| Item | Value | Source |
| --- | --- | --- |
| Current i18n | `src/lib/i18n/index.ts`: an English catalog of 64 keys in TypeScript, `t(key, params)` with `{name}` placeholders and key fallback; 3 tests in `i18n.test.ts` | file |
| Call sites | `t()` is used by `ActivityBar`, `Sidebar`, `EditorArea`, `Panel`, `StatusBar`, `Workbench` (36 calls) and by `src/lib/editor/editor.ts` for CodeMirror phrases (`cm.<phrase>` keys, `EditorState.phrases.of(phrases())` built once per editor) | grep |
| Settings pattern | `ui.colorScheme` is read in `App.svelte` with `readSettings()` and applied by `createSchemeController` (parse, resolve against the OS, live, logged once per change); `writeSettings(json)` writes `settings.json` atomically (T03) | `src/App.svelte`, `src/app/style/scheme.ts`, `src/lib/ipc/app.ts` |
| Rust strings | Native dialog titles and buttons are passed from the front end (`dialog.rs` takes them as arguments); Rust has no user-facing text of its own | `src-tauri/src/dialog.rs` |
| Document language | `index.html` has `<html lang="en">` | file |
| CodeMirror i18n | Phrases are translated through the `EditorState.phrases` facet; a different language needs a reconfigured facet | KB §a, S17 |
| Approval gate | HIGH triggers include "more than 10 files"; ROADMAP D6 makes any task that writes user files, data dir included, a HIGH-risk candidate | `skills/approval-gate/SKILL.md`, `docs/ROADMAP.md` D6 |

## Decisions

1. **Catalogs.** `src/lib/i18n/locales/en.json` (default and fallback) and `it.json`, flat objects of key → message, the current 64 keys moved as they are. `MessageKey` stays a typed union, derived from `en.json`.
2. **Live locale.** The current locale is Svelte 5 reactive state (`$state` in a `.svelte.ts` module re-exported by `src/lib/i18n/index.ts`). `t()` reads it, so every template that calls `t()` updates when it changes; call sites keep `t(key, params)`. A missing key in the current locale falls back to English, then to the key (the parity test prevents the first case).
3. **Setting `ui.locale`.** Values `"system"` (default), `"en"`, `"it"`; anything else means `"system"`. `"system"` takes the first of `navigator.languages` whose primary subtag is `it` or `en`, else English, and follows the `languagechange` event. A locale controller mirrors `createSchemeController`: `setSetting(value)`, current `{locale, source}`, logs `ui.locale {locale, source}` once per change, and sets `document.documentElement.lang`.
4. **CodeMirror phrases.** The phrases extension sits in a `Compartment`; on a locale change every open editor is reconfigured with the new `phrases()`, without losing its state.
5. **Status-bar switch** (owner decision). A status-bar item shows the current UI language (`EN` / `IT`) with an accessible label; activating it switches to the other language and writes `ui.locale` to `settings.json` with a read-modify-write that keeps every other key (existing `readSettings` / `writeSettings`, atomic). If the write fails, the language still changes for the session and the status bar shows the error text through `t()`. The write is logged by the existing settings logging.
6. **Hard-coded string guard.** A Vitest test parses every `src/**/*.svelte` file with the Svelte compiler and fails on a markup text node or an `aria-label`, `title`, `placeholder` or `alt` attribute that contains a letter outside a `{...}` expression. Text without letters (for example the `●` dirty marker) passes. TypeScript modules have no user-facing literals today (checked: `documents.ts` returns internal status codes; `describeIpcError` shows the technical code and message from Rust); new user-facing text in TypeScript must also go through `t()`, a rule written in the i18n module header.
7. **Parity and interpolation tests.** Same key set in both catalogs; same placeholders per key in both languages; no empty message; interpolation (filled, missing, special characters), fallback, locale resolution from `navigator.languages`, the controller (setting, system change, logging, `lang`), the CodeMirror reconfiguration and the status-bar switch (write keeps other keys, failure path).
8. **Italian wording** is written by the Executor in a neutral, standard style, using the terms of the Italian VS Code and macOS interfaces where they exist. The owner reviews a screenshot of the app in Italian and the full EN/IT string list (`evidence/strings-it.txt`) before the merge; requested changes are applied in the same step.

## Deviations

- The ROADMAP line says "EN (default)". With the owner's decision English is the default and fallback, but `"system"` follows the OS first, so an Italian OS starts in Italian.
- A status-bar language switch is added before the Settings UI (owner decision); T12 may move or replace it.

## Risk

Approval-gate level **HIGH**, triggers:
- **more than 10 files** (catalogs, i18n module and tests, six components, the editor module, `App.svelte`, README, CHANGELOG, FEATURES);
- **writes to the data dir** (ROADMAP D6): the status-bar switch writes `settings.json`, through the existing atomic `write_settings` command, keeping every other key.

Mitigations: no new dependency; the write path is the existing, tested command; a test proves other keys survive the switch; the change is visible only as text, with English unchanged.

**Rollback:** `git revert` of the squash commit. A `settings.json` that contains `ui.locale` stays valid after a revert (unknown keys are kept and ignored).

Contingencies: K1..K12 apply as written in change-assurance
