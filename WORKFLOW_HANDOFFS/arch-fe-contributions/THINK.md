# THINK: arch-fe-contributions (A4)

## Evidence (2026-12-11, `env/dev` 202c0c5)

- Shared files every feature edits today:
  - `src/lib/commands/catalog.ts`: 53 command ids with title and category (i18n keys);
  - `src/lib/commands/keymap.json`: the default keys (VS Code format);
  - `src/lib/settings/schema.json`: every setting's default, allowed values, scope and texts;
  - `src/lib/i18n/locales/{en,it}.json`: 324 keys each;
  - `src/app/Workbench.svelte` (1378 lines): state, views, and `registerCommands()` with one handler per command plus the functions behind them (open, save, encoding, indentation, find, logs, explorer…).
- They are platform files (`lib/commands`, `lib/settings`, `lib/i18n`), read by platform code: `t()` reads the catalogs, the settings store and form read the schema, the keymap module reads keymap.json. So the platform cannot import a feature's part of them (platform → platform only).
- Readers by path: `src-tauri/crates/core/src/content.rs` test checks the `log.*` defaults against `schema.json` (`include_str!`); `i18n.test.ts` and `settings.test.ts` read the JSON files; README.md and project-context.md name the files.
- Baseline (3 entries, all FE): `lib/editor -> lib/workspace` (only `startup.ts`, a type import of `WorkspaceStore`; `startup.ts` composes editor and workspace at start); `lib/log.ts -> @tauri-apps/api/core` and `-> @tauri-apps/plugin-log`.
- The Svelte views (Explorer, EditorArea, FindWidget, StatusBar…) are in `src/app` (shell).

## Decisions

1. **Contribution type and merge in the platform:** a new platform module `src/lib/contributions/` defines `Contribution` (`id`; `commands`: id → title and category keys; `keys`: keymap entries; `settings`: key → spec; `messages`: locale → key → text) and `mergeContributions(list)`. The merge fails on a duplicate command id, setting key or message key, on a key bound to a command no contribution declares, and on locales with different key sets.
2. **Contribution points installed by the shell:** `lib/commands`, `lib/settings` and `lib/i18n` keep their types and functions and read the merged data from the installed contributions. `src/app/contributions.ts` (shell) imports every module's contribution, merges and installs them once; `main.ts` imports it before mounting, and a Vitest setup file (`vitest.config.ts` `setupFiles`) does the same, so existing tests see the same catalogs. `COMMANDS`, `KEYMAP`, `SCHEMA`, `CATALOGS` keep their names and shapes.
3. **Where each part goes:** a command, key, setting or text goes to the feature whose files use it (`src/lib/{editor,explorer,workspace,statusbar}/contributions/`: `contribution.ts` plus `keymap.json`, `settings.json`, `locales/{en,it}.json` as needed); what the shell, the platform or several modules use goes to the shell (`src/app/contributions/`). The `log.*` settings stay in the shell's `settings.json`, and the core's test reads that file.
4. **Today's catalogs as the reference:** before any split, the four catalogs are copied as test fixtures (`src/app/contributions/reference/`), and a test checks that the merged result equals them: same ids, titles, categories, keys and their order, settings, and texts in both locales. The fixtures do not change in this task. Order: commands, keys and settings keep today's order (contributions are merged in a fixed order; the test proves it).
5. **Workbench.svelte reduced to the host:** the command handlers and the functions behind them move to shell modules, one per area (`src/app/commands/{layout,files,tabs,encoding,indentation,find,selection,logs,preferences,explorer}.ts`), each taking a context object (stores, editor access, pickers) and returning its handlers. Workbench.svelte keeps the state, the layout and the mounting of views, builds the context once and registers the handlers. The views stay in `src/app` (moving them into feature folders is not needed for the rules and is left out).
6. **Editor no longer imports workspace:** `src/lib/editor/startup.ts` moves to the shell (`src/app/startup.ts`), since it composes editor and workspace at start.
7. **Log client in `lib/ipc`:** `src/lib/ipc/log.ts` gets the calls to `log_content` and to `@tauri-apps/plugin-log`; `src/lib/log.ts` keeps its API (`logEvent`, `logContent`, `installErrorCapture`…) and calls `lib/ipc`. Only `lib/ipc` then imports Tauri packages.
8. **Layer check:** `layers.json` adds `lib/contributions` (platform); `baseline.json` becomes empty, and the check then fails on any FE or Rust violation.
9. **No behaviour change:** every existing test passes; tests that read a moved file by path or import a moved module follow the move, with their assertions unchanged. A real start logs the same events, the explorer end-to-end check passes.

## Deviations

- "views" contributions: the views stay mounted by the shell from `src/app` (decision 5). A feature contributing its own view is left to the first feature that needs it (terminal, search).
- Tests that import moved modules or read moved files change their import or path only (decision 9).
- project-context.md (project rules) names `catalog.ts` and `keymap.json` as where a command and its key go: it is updated to the contribution files.

## Risk

HIGH: more than 10 files; the workbench's command handlers move.

## Contingencies

- If the merged catalogs differ from the reference fixtures in any way, the step stops (BLOCKED).
- If a handler cannot move without changing behaviour, it stays in Workbench.svelte and the report names it.
