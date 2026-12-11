# THINK: m1-explorer-create

## Evidence (2026-12-11, `env/dev` b897483)

- `semola-workspace::list_dir(scope, path)` checks `scope.check(path)` and `scope.in_roots(dir)`: the explorer reaches only the workspace folders. `Scope::allow` adds a single picked file; `Scope::check` canonicalizes (the path must exist).
- No command writes into a workspace folder yet; `write_file` writes files that are in scope (picked or inside a root).
- The explorer (`src/lib/explorer/Explorer.svelte`) has a virtualized tree with a context menu on the roots (Refresh, Remove Folder) and a title bar with buttons; the tree reloads a folder with `tree.refresh(path)`. There is no file watching yet (T22).
- `src-tauri/crates/core/src/content.rs` already reads a front-end JSON file in a Rust test (`include_str!`), a precedent for one fixture shared by Rust and TypeScript tests.

## Decisions

1. **Name rules, one table, two implementations.** Rust `semola_workspace::names::check_name(name, os) -> Result<Vec<NameWarning>, NameError>` is authoritative; TypeScript `src/lib/explorer/names.ts` gives instant feedback with the same rules. Both are tested against one fixture, `src/lib/explorer/name-cases.json` (name, expected result on `windows`, on `linux`/`macos`), read by the Rust test with `include_str!`.
   - Always refused: an empty name or segment, `.` or `..` as a segment, an absolute path, a NUL or other control character, a name longer than 255 bytes per segment.
   - `/` separates segments (and `\` on Windows): `x/y` creates folder `x` then `y` (or file `y`).
   - Windows rules: reserved names `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9` (also with an extension, any case), a segment ending with a dot or a space, the characters `< > : " | ? *`. On Windows they are errors; on Linux and macOS warnings (owner's decision): the entry is created and the warning says it will not be usable on Windows.
   - Anything else is accepted: dotfiles (`.env.local`), no extension (`Makefile`), several dots (`a.b.c.yaml`), spaces and non-ASCII letters inside a name.
2. **Creating, never overwriting.** `semola_workspace::create_entry(scope, parent, name, kind)` (kind `file` or `folder`): the parent must be a folder inside a workspace folder (`scope.check` + `in_roots`); the name passes `check_name` for this OS; missing intermediate folders are created one by one, each checked to stay inside the root after creation (no symlink escape); the last segment is created with `create_new` (file, empty) or `create_dir` (folder), so an existing path is refused with `exists` and never touched. Returns `{ path, warnings }`; a new file joins the scope through the root it is in. Gateway command `create_entry` (bindings, contract test) logs `explorer.create {kind, path, outcome, warnings}`.
3. **The editable row (owner's decision).** New File and New Folder start an editable row inside the target folder of the tree: the selected folder, the selected file's folder, or the only root; the folder is expanded first. Enter creates, Esc or losing focus cancels; while typing, errors show under the row and Enter is refused; Windows warnings show under the row on Linux and macOS and do not block. After creating: the folder is refreshed, the new entry is selected and, for a file, opened in a kept tab with the editor focused. Rust's answer wins over the instant check: an error from `create_entry` (for example `exists`) keeps the row open with the message.
4. **Where the actions are:** commands `explorer.newFile` and `explorer.newFolder` (explorer contribution, palette; enabled when there is a workspace folder), two buttons in the explorer's title bar, and New File / New Folder in the context menu of every folder row (not only roots). No default keys (VS Code has none).
5. **Checks:** Rust tests (the fixture on both OS families, existing file and folder refused and unchanged, nested `x/y`, `.env.local`, `Makefile`, `a.b.c.yaml`, out of scope, `..`, a symlink pointing outside the root); TS tests (the fixture; the row: typing, error, warning, Enter, Esc, Rust error kept); the contract test; the owner's check in the app (create `.env.local`, `Makefile`, `a.b.c.yaml`, folder `x/y`, an existing name refused, `aux.txt` warned on Linux). The roadmap's e2e names are covered by the Rust tests and the owner's check: the e2e script drives the app through the command line and the log, and cannot type in the tree.

## Risk

HIGH (file-system writes): new entries in the user's folders. Guards: one authoritative Rust check, `create_new`/`create_dir` never overwrite, scope and root checks after each created folder, the owner's check before merge. Rollback: revert the squash commit (entries already created by users stay; nothing is deleted by this feature).

## Revision 2 (2026-12-11, after S4 and the owner's check)

The owner's check (evidence/S5.owner-check-r1.txt) passed for every name, but two messages under the row were cut with an ellipsis in a narrow side bar ("“esiste.txt” already exists here: choo…", "Not usable on Windows: “aux.txt” is a na…"), readable only in the tooltip; the error line also took the explorer's banner style, since both use the class `error`.

6. **Messages wrap.** Each message under the row wraps onto as many lines as it needs; the rows after the name row move down by its measured height (one line per message where nothing can be measured, as in tests). The message lines get their own classes (`msg-error`, `msg-warning`), so no other explorer style applies.

## Revision 3 (2026-12-11, after the CI of PR #48)

The owner's re-check passed (evidence/S6.owner-check.txt) and the docs were written, but `verify (windows-latest)` failed (evidence/S6.ci-windows-r1.txt): on Windows, `create_new` on a path where a **folder** exists fails with `PermissionDenied` (ERROR_ACCESS_DENIED), not `AlreadyExists`. Nothing is overwritten, but the user would read "permission denied" instead of "already exists".

7. **An existing path is `Exists` on every system.** When creating the last segment fails, and something is at that path (`symlink_metadata` succeeds, so a dangling link counts), the error is `Exists`; any other failure keeps its own code. The same applies to a folder on the way that cannot be created. The existing test (a file over a folder) then passes on Windows; a test with a read-only parent on Unix keeps `PermissionDenied` when nothing is there.
