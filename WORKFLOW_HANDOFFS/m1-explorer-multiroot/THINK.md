# THINK: m1-explorer-multiroot

## Evidence (collected 2026-12-09, `main` bd42383)

- `src/app/Sidebar.svelte` (40 lines) shows only a title and an empty-state text for the Explorer and Search views; the `workbench.view.explorer` command (Ctrl/Cmd+Shift+E) and the activity bar already switch to it.
- `src-tauri/src/files.rs` `Scope`: the data dir plus a set of files picked in a dialog (or named on the command line, T19), compared in canonical form (`fs::canonicalize`, so symlinks and `..` are resolved before the check). There are no folder roots yet.
- `src-tauri/src/dialog.rs`: `pick_open_file` and `pick_save_file` through `tauri-plugin-dialog` (blocking pick from Rust; the web view has no dialog permission). The plugin also has `blocking_pick_folder`, no new dependency.
- `src/lib/editor/documents.ts`: `openPath(path, {preview})` and preview tabs (T16) are ready "for the explorer"; an edit or save keeps a preview.
- `src/lib/settings/`: the resolver and the store model a `workspace` layer (`setLayer("workspace", json)`), with per-setting scopes (`application` settings are invalid there); the README says the workspace file is decided "when folders and workspaces arrive".
- `src-tauri/src/large.rs` `file_args`: command-line arguments that are not options become files (T19); folders and workspace files are not handled.
- CI: the `verify` job builds a debug app on Ubuntu for every PR; no job starts the app on PRs (the `perf` job, with Xvfb, runs on pushes to `main`).
- Session restore (reopening the last folders at start) is T45 `m2-session-restore`; create/rename/delete is T21+; file watching is T22.

## Decisions

1. **Roots and scope** (Rust):
   - `Scope` gains a list of root folders, canonical. A path is in scope when it is the data dir or inside it, a picked file, or inside a root (`canonical.starts_with(root)`), after `fs::canonicalize`: `..` and symlinks are resolved first, so a symlink inside a root that points outside it is out of scope.
   - Commands: `add_root(path)` only for a folder the user picked (`pick_folder`) or one named in a workspace file the user opened or on the command line; `remove_root(path)`. Files opened from a root are also added to the picked set, so their tabs keep working after the root is removed.
2. **Listing** (Rust): `list_dir(path)` → entries `{name, path, kind: file|dir|symlink, target: file|dir|missing|outside|null, hidden}`, sorted folders first (symlinks to folders count as folders), then case-insensitive by name (ties by exact name). Hidden: name starts with `.` everywhere, plus the hidden attribute on Windows. One level per call (lazy). Unreadable entries are skipped and counted (`skipped`). Symlinks are listed; one that leaves the roots is marked `outside` and cannot be expanded or opened.
3. **Workspace file** (Rust reads and writes, front end interprets):
   - JSON object, comments and trailing commas allowed on read (JSONC, like `.code-workspace`): `{"folders": [{"path": "..", "name"?: "..."}], "settings": {...}}`; relative paths are resolved against the file's folder; other keys are kept on save.
   - `read_workspace(path)` (path picked or from the command line) → `{folders: [{path, name, exists}], settings, raw}`; missing folders are listed as missing, not added.
   - `write_workspace(path, json)` writes atomically; paths are written relative to the file when they share its drive, else absolute; the workspace file joins the scope.
   - Commands: **Open Workspace…** (open dialog filtered on `.semola-workspace`), **Save Workspace As…** (save dialog), **Add Folder to Workspace…** (folder dialog), **Remove Folder from Workspace** (root context menu), **Close Workspace**. Once a workspace file is open, adding or removing a folder saves it at once.
   - `settings` becomes the `workspace` layer of the settings store (invalid values warn as today); saving the workspace file in the editor reloads it, like `settings.json`. The Settings tab still writes the user level only.
4. **Explorer view** (front end):
   - A tree in the side bar: one section per root (name, or folder name), lazily listed on expand; folders first; icons by kind (folder, file, symlink, missing/outside dimmed).
   - Click: a single click opens a preview tab; a double click, an edit or Keep Open keeps it (owner); folders toggle on click.
   - Keyboard (ARIA `tree`): Up/Down, Left/Right (collapse/expand, parent), Home/End, Enter (open and keep), Space (preview), type-ahead by name.
   - Rows are a flat list of visible nodes, rendered in a window (fixed row height), so a folder with tens of thousands of entries stays smooth.
   - Header actions: Add Folder, Refresh, Collapse All. Empty state: "No folder open" with Add Folder… and Open Workspace….
   - Setting `explorer.showHiddenFiles` (boolean, default `true`, scope `window`, so a workspace can set it); no exclusion list (owner: show everything).
   - The active tab's file is revealed (selected, parents expanded if already listed) without listing new folders.
5. **Command line**: `semola-code [--data-dir <dir>] [<path>...]`: a `.semola-workspace` file opens that workspace, a folder becomes a root of an untitled workspace, files open as today (T19). `get_startup_files` returns `{workspace, folders, files}`.
6. **Log events**: `workspace.open {folders, missing, settings, source}`, `workspace.save {folders}`, `workspace.close`, `explorer.root {action: add|remove}`, `explorer.list {entries, skipped, ms}`, `explorer.open {preview}`; paths as in `file.open` (local log, owner rule).
7. **Automated script** (owner: also a script): `scripts/e2e/explorer.py`:
   - builds a fixture in a temporary folder: two roots with nested folders, a hidden file, files with mixed-case names, a symlink inside a root and one escaping it (skipped where symlinks cannot be made), and a `.semola-workspace` with both roots and `"explorer.showHiddenFiles": false`;
   - starts the app with `--data-dir <fresh> <workspace> <rootA/file> <rootB/file>`, waits for `workspace.open`, two `explorer.list` (the roots) and two `file.open` with `outcome: ok`, checks the counts (hidden file left out, the escaping symlink marked), and stops the app;
   - unit tests with a fake app; run in CI on Ubuntu after the debug build in the `verify` job, under Xvfb.
8. **Verification**:
   - Rust tests: scope with roots, `..` and symlink escapes, removal, `list_dir` order, hidden, symlink kinds, unreadable entries, workspace read (JSONC, relative, missing folders) and atomic write with relative paths, command-line kinds;
   - Vitest: tree model (expand, collapse, flatten, keyboard, type-ahead, reveal), workspace model (parse, serialize, keep unknown keys, settings layer), explorer view (click preview, double click, empty state, header actions, roots context menu, windowed rendering), commands, EN/IT;
   - the script on the fixture;
   - the owner's check in the real app: add two folders, open a file from each (preview, then keep), hidden files setting, Save Workspace As…, close, Open Workspace…, remove a folder; the agent compares the saved workspace file and reads the log.

## Deviations

- Roadmap "e2e" evidence is the automated script plus the owner's check; there is still no E2E suite (`npm run test:e2e` does not exist).
- Opening folders and workspace files from the command line is added because the script needs it (owner decision); single instance stays in T56.
- Hidden files are shown by default with a setting to hide them; no exclusion globs (owner decision); `files.exclude` can come with search or watching.

## Risk

Approval-gate level **HIGH**, triggers:
- path-scope security: roots widen what the commands may read and write (new IPC commands `add_root`, `remove_root`, `list_dir`, `pick_folder`, `read_workspace`, `write_workspace`, and a scope change);
- file-system writes: the workspace file (atomic);
- more than 10 files.

Rollback: `git revert` of the task's commits; no data migration (workspace files are new).

## Contingencies

- If the windowed list is not needed for the owner's folders, it stays (cheap, tested); if it causes focus or screen-reader problems, rows render in full up to 2000 per folder with a "show more" row, recorded as a deviation.
- If `blocking_pick_folder` is unavailable on a platform, Add Folder reports the error and the command line still works.
