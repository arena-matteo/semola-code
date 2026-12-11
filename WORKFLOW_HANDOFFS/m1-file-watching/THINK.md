# THINK: m1-file-watching

## Evidence (2026-12-11, `env/dev` a238710)

- Workspace folders enter the scope in Rust (`Scope::add_root`, from the folder dialog, a workspace file or the command line) and leave it with `remove_root`, `clear_roots` (`open_workspace`, `close_workspace`). Files picked in a dialog are in `Scope::picked`.
- The front end knows both sets: the workspace store's folders and the documents store's open documents (path, `dirty`, `large`). Reopen with Encoding already reads a document again in place (`documents.reopen`).
- The explorer tree lists a folder again with `tree.refresh(path)`; nothing tells it about changes made outside the app.
- `notify` 9.0.0 (CC0-1.0, Rust 1.91) and `notify-debouncer-full` 0.8.0 (MIT OR Apache-2.0, Rust 1.91, default feature `macos_fsevent`) are the current releases; the project's Rust is 1.94. Both are new dependencies (HIGH-risk trigger).

## Decisions

1. **A new BE4FE crate `semola-watch`** (`src-tauri/crates/watch`, ADR-0002), depending on `semola-core`, `serde`, `notify` =9.0.0 and `notify-debouncer-full` =0.8.0. `Watches::set(roots, files)` makes the watched set equal to the given one, diffing what is watched:
   - each workspace folder recursively;
   - each open file outside them through its folder, non-recursively, keeping only that file's events (owner's decision).
   - Events are debounced (300 ms) and handed to a callback as one batch: `{ changes: [{ path, kind: created | modified | removed }], rescan }` (`rescan` when the system dropped events, then everything is listed again).
   - **Exclusions** (roadmap: "ignore .git, node_modules, target by default (setting)"): the setting `files.watcherExclude`, a list of folder names (default `.git`, `node_modules`, `target`); an event whose path has one of them as a segment under a watched folder is dropped. Folder names, not globs: no glob crate is needed, and these are the cases the roadmap names. On Linux, excluded folders are also not watched (inotify is per folder, so `target/` does not eat the watch limit).
   - **Fallback** (roadmap): when the native watcher cannot be created or cannot watch a folder (for example the inotify limit), that folder is watched by a `PollWatcher` (every 2 s) and `watch.fallback {path, error}` is logged.
2. **Gateway.** Command `set_watched {roots, files}`: each path must pass `Scope::check` (roots must be workspace folders, files in scope), others are ignored and counted. Event `files-changed` with the batch to the window. Logs: `watch.set {roots, files, polled, ignored}` and `watch.change {created, modified, removed, rescan}` (counts per batch, not paths, so a big checkout does not flood the log). The setting's value is passed with `set_watched` (`exclude`), so a change applies at once.
3. **Front end, platform:** `src/lib/ipc/watch.ts` (`setWatched`, `onFilesChanged`). **Shell:** whenever the workspace folders, the open documents' paths or `files.watcherExclude` change, it calls `setWatched` (only when the set changed). **Explorer:** for a batch, each listed folder that holds a changed path is listed again (`tree.refresh` of that folder); `rescan` lists every expanded folder again.
4. **Documents** (`src/lib/editor/documents.ts`), for a change to an open document's path:
   - **modified or created, clean** document: read again (same encoding) and, when the text differs, replaced as a reload: the cursor stays where it was when the line still exists; undo history starts again; logged `doc.reload {reason: "external", outcome}`. A change that leaves the text as last saved (the app's own save) does nothing.
   - **modified or created, dirty** document: read again; if the disk text equals what was last saved, nothing; else `diskChanged` is set and the **bar** shows (owner's decision). Reload reads it again and drops the edits; Keep mine hides the bar, and the next save writes over the disk. Logged `doc.externalChange {dirty: true}` and the choice.
   - **large** documents (large-file mode) are not read again by themselves: the bar offers Reload whether clean or dirty.
   - **removed** (also a rename, which is a removal for the old path): `deleted` is set; the tab shows the name struck through with "(deleted)" and the bar says the file is gone and Save creates it again; the text stays (owner's decision). Created again later: `deleted` clears and it counts as modified.
5. **The bar** is part of the editor area, above the editor of the active document: text, and Reload / Keep mine (changed) or Dismiss (deleted). Texts in English and Italian (editor contribution and the reference catalogs).
6. **Checks.**
   - Rust tests in temporary folders: create, modify, remove inside a root; an excluded folder's events dropped; a file outside watched alone (its siblings ignored); the set changed in place; the poll fallback forced.
   - Front-end tests: the shell's watched set, tree refresh, reload of a clean document, the bar for a dirty one (Reload, Keep mine), a large document, deleted and created again, the app's own save ignored.
   - `scripts/e2e/explorer.py` gains the roadmap's check: a file open and clean is changed by the script, and the log shows `doc.reload {reason: "external", outcome: "reloaded"}`; a deleted file shows `doc.deleted`.
   - The owner's check in the app (KDE): an external edit of a clean file, of a dirty file (bar: Reload, Keep mine), a deletion, `git checkout` of another branch in a workspace folder (tree and tabs follow), a folder under `node_modules` ignored.

## Risk

HIGH: new dependencies (`notify`, `notify-debouncer-full`), and a reload replaces a document's text. Guards: a dirty document is never replaced without the user's Reload; the app's own saves are recognised by comparing with the last saved text; exclusions and per-batch counts keep a large checkout cheap. Rollback: revert the squash commit (the setting is new; nothing on disk changes).
