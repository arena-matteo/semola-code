# m1-command-palette: THINK (decision record)

## Evidence (collected 2026-12-08, `main` 2880407)

| Item | Value | Source |
| --- | --- | --- |
| Shortcuts today | three hand-written matchers: `matchShortcut` (Ctrl/Cmd+B, +J), `matchFileShortcut` (Ctrl/Cmd+O, +S, +Shift+S), `matchSettingsShortcut` (Ctrl/Cmd+,), all checked in `Workbench.svelte`'s window `keydown` | `src/app/layout/shortcuts.ts`, `src/lib/editor/editor.ts`, `src/app/Workbench.svelte` |
| Labels | `shortcutLabel(key, mac)` gives `Ctrl+B` / `⌘B` | `src/app/platform.ts` |
| Editor keys | CodeMirror's `defaultKeymap`, `historyKeymap`, `foldKeymap`, `indentWithTab` | `src/lib/editor/editor.ts` |
| Actions without a shortcut | Explorer and Search views (activity bar), Open settings.json (Settings tab), EN / IT switch (status bar) | `src/app/` |
| Logging | `logEvent(name, fields)`; layout changes are logged | `src/lib/log` |
| Feature specs | ED-08 palette with keybinding hints; ED-09 VS Code-compatible default keymap per OS; ED-10 (user overrides, M2) needs the keymap as data | `docs/FEATURES.md` |

## Decisions

1. **Registry** `src/lib/commands/registry.ts`: a command has `id` (VS Code style, e.g. `workbench.action.togglePanel`), `title` and `category` (i18n keys), `run(source)` and an optional `when()` (enabled now). `register` refuses a duplicate id and returns the function that removes it; `run(id, source)` runs an enabled command and logs `command.run {id, source}` (source: keyboard, palette, …).
2. **Keymap as data** `src/lib/commands/keymap.json` (constraint, for ED-10): VS Code's format, `{"key": "ctrl+shift+p", "mac": "cmd+shift+p", "command": "<id>"}`; `key` serves Windows and Linux, `mac` macOS. `keymap.ts` parses it, matches a `KeyboardEvent` by `event.code` (so other keyboard layouts work, as today) and gives the label shown in the palette and tooltips (`Ctrl+Shift+P`, `⇧⌘P`). **Conflict detection**: a function that lists every chord bound twice for the same OS, and every chord that CodeMirror's keymaps already use; tests require both lists empty for the default keymap.
3. **Default keymap** (VS Code's defaults for these commands): Show All Commands Ctrl/Cmd+Shift+P and F1; Toggle Side Bar Ctrl/Cmd+B; Toggle Panel Ctrl/Cmd+J; Show Explorer Ctrl/Cmd+Shift+E; Show Search Ctrl/Cmd+Shift+F; Open File Ctrl/Cmd+O; Save Ctrl/Cmd+S; Save As Ctrl/Cmd+Shift+S; Open Settings Ctrl/Cmd+,. Without a key: Open Settings (JSON), Switch Interface Language. Explorer and Search gain a shortcut (new, VS Code's).
4. **Existing shortcuts move to the registry** without behavior changes: the three matchers are replaced by the keymap; the existing workbench, editor and layout tests stay green unchanged except for imports; repeat and already-handled events are ignored as today.
5. **Fuzzy matcher** `src/lib/commands/fuzzy.ts` (owner decision: own): the query's letters must appear in order (case-insensitive); score bonuses for the start of a word, consecutive letters and the start of the title; the matched positions are returned for highlighting. Each command is matched on its translated "Category: Title" and on the English one; the better score wins.
6. **Palette** `src/app/CommandPalette.svelte` (owner decision: VS Code style): overlay at the top center; a text box (combobox) and a list (listbox, `aria-activedescendant`); each row shows the category, the title with matched letters highlighted, and the shortcut. Empty query: recently run commands first (this session, in memory; owner decision), then the rest by title. Up/Down, PageUp/PageDown, Home/End move; Enter runs; Esc or a click outside closes and gives focus back to where it was. Disabled commands (`when` false) are not listed.
7. **Rule for later tasks** (constraint): `project-context.md` gains "every user action registers a command; its default key goes in `keymap.json`".
8. **Verification** (owner decision): Vitest for ranking, keymap per OS, labels, conflict detection, the registry, the palette component and a command run from the palette in the mounted workbench; one owner check in the real app. Verification commands are single exact commands.

## Deviations

- Roadmap evidence "e2e: run a command from the palette" is covered by a component test in the mounted workbench plus the owner's real-app check (owner decision; no E2E suite yet).
- CodeMirror's own editing keys (undo, folding, indentation) stay in CodeMirror's keymap and are not listed in the palette in this task; the conflict test keeps the workbench keymap clear of them.

## Risk

Approval-gate level **HIGH**, trigger: **more than 10 files** (registry, matcher, keymap data and code, palette, workbench, activity and status bar wiring, catalogs, tests, docs). No data-dir write, no new dependency, no Rust change.

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
