# m0-editor-core: THINK (decision record)

## Evidence (collected 2026-12-05)

| Item | Value | Source |
| --- | --- | --- |
| `@codemirror/state` | 6.7.6, MIT; depends on `@marijn/find-cluster-break` | `npm view` |
| `@codemirror/view` | 6.44.2, MIT; depends on `crelt`, `style-mod`, `w3c-keyname` | `npm view` |
| `@codemirror/commands` | 6.11.2, MIT (history, undo/redo, default keymap) | `npm view` |
| `@codemirror/language` | 6.13.1, MIT (folding, bracket matching); depends on `@lezer/common`, `@lezer/lr`, `@lezer/highlight`, `@codemirror/streamparser` | `npm view` |
| `tauri-plugin-dialog` | 2.9.0 (latest 2.x; 3.0.0-alpha.4 not used), Apache-2.0 OR MIT, **rust-version 1.94**. Linux back ends via `rfd` (`gtk3` or `xdg-portal`) | `cargo info tauri-plugin-dialog@2` |
| Project Rust | `rust-version` 1.92; local toolchain 1.100 | `src-tauri/Cargo.toml` |
| Existing code | `IpcError`/`IpcErrorCode` (`ipc_error.rs`, with `from_io`), `settings::atomic_write` (temp file + sync + rename), content API `content.rs`, `src/lib/log.ts` | T02/T03 code |
| Contract | `read_file {path, encoding?}` → `{text, encoding, hadBom, eol, isBinary, size}` or `{largeFile:true}`; `write_file {path, text, encoding, bom, eol}` → `{size, mtime}`; scope rule: data dir, registered roots, or a path picked in an OS dialog this session, else `OutOfScope` | docs/ROADMAP.md §IPC contract |
| Model | DocumentManager owns one `EditorState` per document `{id, path?, encoding, bom, eol, dirty, …}`; every write atomic | docs/ROADMAP.md §State management |

## Decisions

1. **Dependencies (HIGH trigger), exact versions**, recorded in `docs/DEPENDENCIES.md` with licenses and the transitive packages they add:
   - npm: `@codemirror/state 6.7.6`, `@codemirror/view 6.44.2`, `@codemirror/commands 6.11.2`, `@codemirror/language 6.13.1`. Not the `codemirror` meta package, which also pulls autocomplete, lint and search (later tasks).
   - Rust: `tauri-plugin-dialog =2.9.0`. Its `rust-version` is 1.94, so the project `rust-version` goes from 1.92 to **1.94** (DEPENDENCIES.md too). The local toolchain is 1.100.
   - **No `@tauri-apps/plugin-dialog`.** Dialogs are opened by Rust commands, so the web view gets no dialog permission and the capability file is unchanged. This is what lets Rust know which paths the user picked (scope rule).
2. **Scope.** A session scope in Rust holds the canonical paths the user picked in an Open or Save dialog during this session, plus the data dir. Registered roots arrive with `m1-explorer-multiroot`. `read_file`/`write_file` on any other path return `OutOfScope`. For a Save target that does not exist yet, the parent is canonicalised and the file name appended.
3. **`read_file`**, UTF-8 only at this stage:
   - a UTF-8 BOM is stripped and reported as `hadBom`;
   - `eol` is `"crlf"` if the first line break is CRLF, else `"lf"` (also for files without line breaks);
   - a NUL byte in the first 8 KiB gives `isBinary: true` and no text;
   - invalid UTF-8 gives the `Encoding` error;
   - above 10 MB the result is `{largeFile: true}` without reading the content (large files are out of scope; the UI says so).
4. **`write_file`** (`{path, text, encoding: "utf-8", bom, eol}` → `{size, mtime}`):
   - converts `\n` to the document's EOL and writes the BOM back if the file had one, so a file opened and saved unchanged keeps its bytes;
   - atomic: `atomic_write` moves from `settings.rs` to a shared `fsutil.rs` (temp file beside the target, sync, rename). On Unix the existing file's permission bits are kept;
   - I/O errors map to `NotFound`, `PermissionDenied` or `Io` with the path.
5. **Dialog commands and close guard** (`dialog.rs`):
   - `pick_open_file` → path or null; `pick_save_file {suggestedName}` → path or null. Both add the picked path to the scope;
   - `confirm_discard {name}` → bool (native "Discard unsaved changes?" dialog);
   - `set_dirty {dirty}`: on window close with unsaved changes, Rust prevents the close and asks; "Discard" closes, "Cancel" keeps the window.
6. **Document model** `src/lib/editor/documents.ts`: a store with the current document `{id, path, name, encoding, bom, eol, size, dirty}` and its `EditorState`. One document at a time (tabs are `m1-tabs-documents`).
   - `dirty` compares the current text with the last saved text, so undoing back to the saved state makes it clean.
   - Actions: `open()` (asks to discard if dirty, then dialog, then read), `save()` (Save As when there is no path), `saveAs()`.
   - Typed TS wrappers in `src/lib/ipc/files.ts`; types in `src/lib/ipc/types.ts`.
7. **Editor** `src/lib/editor/editor.ts` (CodeMirror 6, mounted in the editor area):
   - line numbers, active-line highlight, history (undo/redo), default keymap with Tab indentation (Esc then Tab leaves the editor, as CodeMirror documents for accessibility), bracket matching, fold gutter with an indentation-based fold service (no languages yet);
   - CodeMirror's own strings through `EditorState.phrases` and `t()`;
   - theme from the Xcode-like tokens: new tokens for gutter, active line, selection, cursor and matching bracket in both palettes, with the gutter text in the contrast test;
   - the Welcome tab stays when no document is open; the tab shows the file name and a dot when dirty; the status bar shows Ln/Col, `UTF-8` and `LF`/`CRLF`;
   - shortcuts Ctrl/Cmd+O open, Ctrl/Cmd+S save, Ctrl/Cmd+Shift+S save as;
   - errors are shown in the editor area (`role=alert`), one i18n message per `IpcError` code.
8. **Log events** (D13):
   - `file.dialog {kind: open|save, outcome: picked|cancelled}`;
   - `file.open {outcome, size, eol, bom, ms, code?}` and `file.save {outcome, size, ms, code?}`. The path goes through the redactor, so the account name shows as `<user>`;
   - content API: the file text on open and on save (`kind: file`), and editor changes (`kind: edit`): inserted text with positions, batched after 1 s without typing;
   - `app.closeGuard {choice: discard|cancel}`.
9. **E2E deviation (declared, as in T04).** There is still no WebDriver toolchain. The ROADMAP's `editor-open-save` e2e is replaced by:
   - Rust tests for `read_file`/`write_file`: atomic write, BOM/CRLF round trip, binary, invalid UTF-8, large file, permission error mapping (read-only dir on Unix), out-of-scope paths;
   - Vitest for the document model and the mounted editor with mocked IPC;
   - a launch smoke with the owner: open a fixture (UTF-8 with BOM, CRLF, accented text) from the scratch dir via the dialog, type, save. I re-read the bytes: BOM and CRLF are kept and the typed text is there. Plus the close guard, a screenshot (path hidden) and a log excerpt.

## Assumptions

- U1: `tauri-plugin-dialog` 2.9.0 builds on this Fedora/KDE system with its default Linux back end. If it needs a system library that is missing, S2 stops and reports.
- U2: the dialog crate pulls `tauri-plugin-fs` as a Rust dependency. It is not registered as a plugin and gets no capability; S2 records the actual dependency tree.

## Risk

Approval-gate candidate **HIGH**:
- new dependencies (4 npm packages plus their transitive ones, 1 crate plus its transitive ones);
- file-system writes to user-chosen paths;
- a native dialog plugin;
- raising the minimum Rust version.

Mitigations:
- writes only to paths the user picked in a dialog this session, or inside the data dir, and they are atomic, so a failed save leaves the old file intact;
- the web view gets no file-system or dialog permission;
- byte round trip (BOM, CRLF) tested;
- unsaved changes are protected on Open and on window close;
- the owner checks a real save in the smoke.

**Rollback:** `git revert` of the task's commits. No data format change. Files the user saved are their own.

Contingencies: K1..K12 apply as written in change-assurance
