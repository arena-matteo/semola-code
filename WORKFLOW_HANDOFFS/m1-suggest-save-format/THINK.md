# THINK: m1-suggest-save-format

## Evidence (2026-12-14, `env/dev` d04314d)

- Every document has a path (`OpenDocument.path: string`, `src/lib/editor/documents.ts`); there is no untitled document and no New Untitled File command.
- The language of a document is `detectDocumentLanguage(path, text, languageOverride)`: the session choice (Change Language Mode "only now", `languageOverride`), else `files.associations`, else detection (`src/lib/languages/detect.ts`: filename, extension, shebang, heuristics, fallback, sniff, plain) after the learned step. `languageBy` says which step decided; an association reports `override` with `languageOverride` null.
- The registry gives each language `extensions` (primary first) and `saveExtension`, the extension a new file of that language is saved with.
- Detection by extension wins over content, so a file's extension and language disagree only when the file has no known extension (decided by shebang, sniff, heuristics or learned) or the user chose another language (session choice, learned correction or association).
- Save As is `pickSaveFile(title, suggestedName)` with the document's name (`documents.saveAs`).
- There is no rename command in the back end. Files are touched only inside `Scope` (`semola_core::scope`): the data directory, the files the user picked or named on the command line, and the workspace roots. `create_entry` (`semola_workspace`) shows the pattern: name rules per OS, scope check, logged `explorer.create`.
- Small app data files are read and written through `read_settings` / `write_settings`, limited to `semola_settings::ALLOWED_FILES` (`settings.json`, `language-learning.json`).
- Editor notices are banners above the editor in `src/lib/editor/EditorArea.svelte` (`data-notice` disk, read-only, large).
- Questions to the user go through `src/lib/ipc/questions.ts` (native or in-app).

## Decisions

1. **When a suggestion is made** (`src/lib/editor/save-format.ts`, pure): for a document that is not large, read-only or loading, with `files.suggestSaveFormat` on (new setting, default true, section files, window scope), not in the Never list, not dismissed this session, whose language is not plain text and has a `saveExtension`, when the language was decided confidently: `override` from the session choice, `learned`, `shebang`, `sniff` or `heuristics` (not an association: the user mapped that name on purpose; not `fallback`, `filename`, `extension`, `plain`). The current name either has no extension or has one that is not among the language's `extensions` (so `.yml` is fine for YAML). The suggested name is the base name with the extension added (no extension) or replaced (another one): `data` → `data.json`, `notes.txt` → `notes.json`. A decision table test covers detection step × current extension × setting/lists.
2. **On save** (owner): after Ctrl+S writes the file, a non-blocking bar above the editor (`data-notice="save-format"`): "Looks like JSON. Rename data to data.json?" with **Rename**, **Keep** and **Never for this file**. Rename: decision 3. Keep: hides it for this file until the app closes. Never: decision 5. The bar also closes on another save of a changed name or a language change that removes the mismatch.
   - **Save As** (owner) pre-fills the dialog with the suggested name when there is a suggestion (Never respected); the typed name always wins.
3. **Rename** (owner): a new back-end command `rename_file {path, newName, replace}` → `{path}`.
   - `semola_workspace::rename_file`: the source must be a file in scope; the new name follows the same name rules as `create_entry` (per OS) and stays in the same folder; when the source was a picked file (outside the roots) the new path is added to the picked files. If the target exists and `replace` is false: error `AlreadyExists`, and the front end asks "data.json already exists. Replace it?" (Replace / Cancel); Replace calls again with `replace: true`. The rename is `std::fs::rename` (atomic on the same volume).
   - Gateway command in the handler list, bindings, the contract test, `src/lib/ipc/files.ts` `renameFile`; logged `file.rename {outcome, code, replace, ms}` with the path as the other file events.
   - `documents.renameDocument(id, newName, replace)`: changes the document's path and name, the tab and the watched files (old path out, new path in, before the watcher can report the old one removed), decides the language again (the session choice is dropped when the new extension gives that language), logs `saveFormat.rename {outcome}`.
   - Never automatic: only the Rename button renames.
4. **Logs:** `saveFormat.suggest {language, by, reason}` (reason `noExtension` or `otherExtension`) when the bar appears, `saveFormat.choice {choice}` (rename, keep, never, undo, reset, resetAll); never names or text.
5. **Never, and the way back** (owner: "facile per l'utente"):
   - The Never list is kept in `save-format.json` in the data directory (added to `semola_settings::ALLOWED_FILES`; `{ "never": [paths] }`, at most 500, the oldest dropped), not in settings.json.
   - Right after Never the bar becomes "Rename suggestions are off for data." with **Undo** (it stays until the next save or tab change), so a wrong click is undone at once.
   - Two palette commands, category File: **Suggest Save Format: Turn On Again for This File** (shown while the active file is in the list) and **Suggest Save Format: Turn On Again for All Files** (shown while the list is not empty; it asks to confirm with the number of files).
   - The setting `files.suggestSaveFormat` turns every suggestion off and on; its description in Settings names the two commands.
6. **Texts and checks:** EN and IT texts in the editor feature's contributions, reference catalogs. Tests: the decision table, the Never list (cap, load/save, undo, reset), the rename in Rust (`semola_workspace` tests: same folder, name rules, scope, picked file, exists without and with replace), the contract test, the documents store rename (path, tab, watched files, language), the bar in the workbench end to end (a file `data` with JSON saved: the bar, Rename renames to `data.json`; a `.txt` set to JSON for this session: Keep; Never, Undo, the reset commands; Save As pre-filled; no bar for a `.json`, a plain text file or an association). The owner's check in the app.
7. **Docs:** README (Saving: the suggestion, Never and the way back, the setting), CHANGELOG, docs/ARCHITECTURE.md (the `rename_file` command), docs/FEATURES.md SF-01, docs/ROADMAP.md (T30 note; a new M1 task **T72 `m1-untitled-files`** for New Untitled File, Ctrl+N, reusing this suggestion, owner's decision).

## Risk

HIGH: a new IPC command (`rename_file`) and an addition to the app data files the back end accepts (`save-format.json`), both changes to the IPC contract that need the owner's approval in this plan; the command renames user files (and may replace one after the user confirms).

- Guards: only on the user's click; same folder only; the scope check before any change; replace only after an explicit Replace answer; Rust tests for every refusal.
- No new dependency. Rollback: revert the squash commit (renamed files stay renamed: the user's own action).
