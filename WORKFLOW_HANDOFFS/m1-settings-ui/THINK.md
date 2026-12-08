# m1-settings-ui: THINK (decision record)

## Evidence (collected 2026-12-08)

| Item | Value | Source |
| --- | --- | --- |
| Settings | four, in `src/lib/settings/schema.json`: type, enum, default, scope, `description` (i18n key `settings.<key>`) | T11 |
| Store | `createSettingsStore`: `get`, `values`, `issues`, `onChange`, `onIssues`, `update(key, value)` (validates, applies at once, re-reads and writes `settings.json` keeping other keys, never over an unreadable or non-object file); no way to remove a key | `src/lib/settings/store.ts` |
| Active store | `activeSettingsStore()` set by `App.svelte`; issues as Svelte state | `src/lib/settings/app.ts`, `issues.svelte.ts` |
| Editor | one document at a time; `documents.open()` always shows the Open dialog; the file scope already allows any path inside the data dir, so `settings.json` can be read and written without a new Rust command | `src/lib/editor/documents.ts`, `src-tauri/src/files.rs` (`Scope`) |
| Data dir path | `getAppInfo().dataDir` | `src/lib/ipc/app.ts` |
| Workbench | activity bar (Explorer, Search), editor area with one tab (Welcome or the file), panel, status bar | `src/app/` |
| E2E | no suite yet (`project-context.md`) | — |

## Decisions

1. **Form model** `src/lib/settings/form.ts`: one row per schema setting (in schema order), with its control derived from the schema: `enum` → select, `boolean` → checkbox, `integer`/`number` → number input with min/max, `string` → text input, `array`/`object` → no inline control, only "Edit in settings.json". Each row has the current value, the user value (if set), whether it differs from the default ("modified"), and its issue (if any).
2. **Labels via i18n keys** (constraint): the schema gains `title` (`settings.<key>.title`) for every setting and `enumLabels` (`settings.<key>.<value>`) for enum values; `description` stays. EN and IT texts; the catalog parity test and a schema test cover them.
3. **Search**: case-insensitive, every word must match the key, the title, the description or an enum label, in the current language and in English (so English keys and words work in an Italian UI). Empty result → a "no settings match" line.
4. **Saving at once** (owner decision): a change calls `store.update(key, value)`; an invalid entry (e.g. a number out of range typed in a field) is not written, and the row shows the reason. **Reset to default** removes the key from `settings.json` through a new `store.reset(key)` (same safe read-modify-write as `update`). Write errors are shown on the row.
5. **Settings view** `src/app/SettingsView.svelte`: search box, rows (title, key, description, control, modified marker, issue, reset), and an **Open settings.json** button. Opened by a gear button at the bottom of the activity bar and by Ctrl/Cmd+, ; shown in the editor area as a "Settings" tab next to the document tab, with a close button (owner decision: editor-area view).
6. **Open settings.json**: if the file does not exist, it is created as `{}` through `write_settings`; then the editor opens `<data dir>/settings.json` through a new `documents.openPath(path)` (the Open flow without the dialog, with the same unsaved-changes question). After the editor saves a file whose path is `settings.json` in the data dir, the store reloads the user layer, so hand edits apply at once and the warning updates.
7. **Accessibility**: every control has a label (title) and a description (`aria-describedby`); the search box has a label; the view is keyboard-usable; texts through `t()`.
8. **Verification** (owner decision): component tests with a fake backend check what is written to `settings.json`; then one owner check in the real app. Verification commands are single exact commands (project rule since `agent-workflow-2-upgrade`).

## Deviations

- The roadmap's evidence "change tab size in UI" uses `ui.colorScheme` instead: there is no tab-size setting yet (owner decision to keep the four settings).
- No E2E suite (owner decision): component tests plus a real-app check.

## Risk

Approval-gate level **HIGH**, triggers:
- **writes to the data dir** (ROADMAP D6 and the roadmap's "file-system writes"): the UI writes `settings.json` at every change, creates it when missing, and removes keys on reset; all through the existing atomic `write_settings`, never over an unreadable or non-object file;
- **more than 10 files** (schema, form model, store, view, workbench, activity bar, editor area, documents, catalogs, tests, docs).

Mitigations: no new dependency and no Rust change; the file format is unchanged; the store's write path is the one tested in T11; component tests check every write.

**Rollback:** `git revert` of the squash commit; `settings.json` stays plain JSON readable by the previous version.

Contingencies: K1..K12 apply as written in change-assurance
