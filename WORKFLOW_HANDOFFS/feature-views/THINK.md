# THINK: feature-views

## Evidence (2026-12-11, `env/dev` e164afd)

- Front-end layers (`docs/architecture/layers.json`): shell `src/app` may import feature and platform; a feature (`lib/editor`, `lib/explorer`, `lib/workspace`, `lib/statusbar`) only platform; platform only platform. Type-only imports count (`scripts/arch/check-layers.mjs` reads every `import ... from`). Baseline empty.
- The views in `src/app` and what blocks a move:
  - `StatusBar.svelte`: imports only platform and `lib/statusbar`: movable as is.
  - `FindWidget.svelte`: imports only platform and `lib/editor/find`: movable as is.
  - `Explorer.svelte`: imports `lib/workspace` (the `WorkspaceStore` type, `lastSegment`): feature → feature, not allowed; and the shell's `TabMenu.svelte`.
  - `CodeEditor.svelte`: imports the shell's `ready-events.ts`; `EditorArea.svelte` imports `CodeEditor` and `TabStrip`; `TabStrip.svelte` imports the shell's `TabMenu.svelte`.
  - `SettingsView`, `CommandPalette`, `QuickPick`, `InputBox`, `QuestionDialog`, `ZenityPrompt`, `ActivityBar`, `Sidebar`, `Panel`, `Splitter` are the shell's own (layout and app-wide pickers).
- Command handlers live in `src/app/commands/<area>.ts` and take the shell's `WorkbenchContext`. Areas: layout, files, preferences, logs, tabs, encoding, indentation, find, selection, explorer (which also holds the five workspace commands).
- The command palette sorts by match score, recent use, then label: the catalog's order is not visible. The Settings tab lists the settings in schema (merge) order.
- `src/app/contributions.test.ts` compares the merged commands, keys and settings with `contributions/reference/` **in order**.

## Decisions

1. **Shared pieces to the platform.** The context menu used by the explorer and the tab strip moves from `src/app/TabMenu.svelte` to a new platform module `src/lib/ui` (`ContextMenu.svelte`, same props and behaviour; `layers.json`: `"lib/ui": "platform"`). The performance signals move from `src/app/ready-events.ts` to `src/lib/ready-events.ts` (platform, like `lib/log.ts`). The shell imports them from there.
2. **A feature's commands without the shell.** A feature declares the handlers of its own commands in its folder, taking a small context interface declared in the same folder (only what they need, for example `{ find: FindBox | null; ... }`); the shell's `registerHandlers` passes its `WorkbenchContext`, which satisfies those interfaces structurally. The feature never imports the shell.
3. **Moves** (view, then its commands, keys, settings and texts into the feature's `contributions/`):
   - **Status bar** → `src/lib/statusbar/StatusBar.svelte`; the `status.*` texts into `src/lib/statusbar/contributions` (a new contribution `statusbar`). Its click targets run existing commands by id, which stay where they are.
   - **Find** → `src/lib/editor/FindWidget.svelte`; the six find commands (`actions.find`, `editor.action.startFindReplaceAction`, `nextMatchFindAction`, `previousMatchFindAction`, `replaceOne`, `replaceAll`), their keys, the `find.*` texts and their handlers (`src/lib/editor/find-commands.ts`) into the editor feature.
   - **Explorer** → `src/lib/explorer/Explorer.svelte`, which takes the workspace through an interface declared in `lib/explorer` (the folders, the workspace name, the error and its dismiss), so it no longer imports `lib/workspace`; the shell passes the store. Refresh and Collapse All, the setting `explorer.showHiddenFiles` and the `explorer.*` texts go to `src/lib/explorer/contributions` (a new contribution `explorer`). The five workspace commands (add and remove folder, open, save as, close workspace) and their handlers go to `src/lib/workspace` (its contribution already holds their texts).
   - **Editor area** → `src/lib/editor/` `CodeEditor.svelte`, `EditorArea.svelte`, `TabStrip.svelte`; the eight tab commands (close active, close others, close all, next, previous, move left, move right, keep editor), their keys and handlers, and the texts only these views use (`tabMenu.*`, `editor.*`, `large.*`) into the editor feature.
   - **Stay in the shell:** files (Open, Save, Save As also open settings.json and workspace files), preferences, logs, layout, and the encoding, indentation and selection/go-to commands, which use the shell's pickers and input box (`QuickPick`, `InputBox`) or several areas at once.
4. **Merge order.** Contributions merge as `workbench, editor, workspace, explorer, statusbar`. The palette's order does not depend on it; the Settings tab does: `explorer.showHiddenFiles` moves after `zenity.prompt`, the only visible change. `contributions.test.ts` keeps comparing the merged settings in order (the reference updated with this one move), and compares commands and keys as the same entries (each id with the same spec, each key binding once), because their order is not visible; texts are compared by key, as now.
5. **No behaviour change.** Every step keeps `npm run verify` green with the existing tests moved, not rewritten (only import paths change), plus the reference update of decision 4. The explorer end-to-end check runs on the debug build before the PR. Docs: ARCHITECTURE (which views live where, the feature-commands pattern, the note "left to the first feature that needs it" replaced), README (the contributions paragraph), CHANGELOG.

## Risk

MEDIUM: many files move and the shell's wiring changes, but nothing user-visible except the order of one setting; the layer check, the reference test and the existing workbench tests guard it. Rollback: revert the squash commit.
