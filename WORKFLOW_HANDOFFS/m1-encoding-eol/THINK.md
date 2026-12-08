# m1-encoding-eol: THINK (decision record)

## Evidence (collected 2026-12-08, `main` 721ee10)

| Item | Value | Source |
| --- | --- | --- |
| Read | `files::decode`: NUL in the first 8 KB → `isBinary` with empty text; UTF-8 BOM; anything not valid UTF-8 → `Encoding` error; EOL = the first line break (LF or CRLF) | `src-tauri/src/files.rs` |
| Write | `files::encode`: UTF-8 only, optional BOM, every line break → LF or CRLF; atomic write | `src-tauri/src/files.rs` |
| IPC | `read_file {path, encoding?}` (only UTF-8 accepted), `write_file {path, text, encoding, bom, eol}` | `docs/ROADMAP.md` §IPC contract |
| Front end | `Encoding = "utf-8"`, `Eol = "lf" \| "crlf"`; binary and large files are not opened (notice); the status bar shows a fixed "UTF-8" and LF/CRLF | `src/lib/ipc/types.ts`, `src/app/StatusBar.svelte` |
| `encoding_rs` | 0.8.44 (2026-10-30): WHATWG encodings; decodes UTF-16 but encodes it as UTF-8 (a custom UTF-16 encoder is needed); treats ISO-8859-1 as windows-1252; license (Apache-2.0 OR MIT) AND BSD-3-Clause (WHATWG index data); rust-version 1.88 | crates.io, KB [S66] |
| `chardetng` | 1.0.0 (2026-03-30): legacy-encoding detector built for `encoding_rs`; Apache-2.0 OR MIT (the KB marked the license UNVERIFIED; crates.io now states it); rust-version 1.40 | crates.io, KB [S67] |

## Decisions

1. **Rust decoding** (new module `src-tauri/src/encoding.rs`, used by `files.rs`), in order:
   1. BOM: UTF-8, UTF-16LE, UTF-16BE (before the binary check, since UTF-16 has NUL bytes);
   2. UTF-16 without BOM: NUL bytes on one parity only in the first 8 KB, and the text decodes cleanly → UTF-16LE/BE;
   3. other NUL in the first 8 KB → **binary**: decoded as UTF-8 with U+FFFD for invalid bytes, `isBinary: true` (owner decision: read-only);
   4. valid UTF-8 (ASCII included) → UTF-8;
   5. else `chardetng` guesses (no TLD hint) and `encoding_rs` decodes.
   - `read_file {encoding}` forces an encoding (Reopen with Encoding); a name `encoding_rs` does not know is an `Encoding` error; replaced bytes are counted (`hadErrors`).
2. **Rust encoding** (save): UTF-8 with or without BOM; UTF-16LE/BE written by our own encoder (with BOM when the file had one); every other encoding through `encoding_rs`'s encoder. A character the encoding cannot represent stops the save with an `Encoding` error naming the character and its line and column (owner decision: never a silent loss; `encoding_rs` would otherwise write an HTML numeric reference). No file is touched on error.
3. **Line breaks** (owner decision): LF, CRLF and CR are counted; the most frequent wins (ties: LF, then CRLF, then CR); `eol` is reported, with `mixedEol: true` when more than one kind was found; saving writes every line break as `eol`. The front end normalizes all three to LF for the editor.
4. **Encodings list** (owner decision: all WHATWG): a Rust command `list_encodings` returns every encoding `encoding_rs` can decode and we can save (`replacement` and `x-user-defined` are left out; UTF-16 has its own encoder), each with its WHATWG name; the front end shows the common ones first (UTF-8, UTF-8 with BOM, UTF-16 LE, UTF-16 BE, windows-1252, ISO-8859-15, windows-1250, Shift_JIS, GBK, Big5, EUC-KR, KOI8-R) and a label for each in EN/IT.
5. **Document model** (`src/lib/editor/documents.ts`): `encoding` is any WHATWG name; `eol` adds `cr`; a document is dirty when its text, encoding, BOM or EOL differ from what was last saved. New operations:
   - `reopenWithEncoding(id, encoding)`: a dirty document asks Save / Don't Save / Cancel first (T15 question); the text is read again with that encoding, a fresh editor state follows (undo history starts again, as in VS Code);
   - `saveWithEncoding(id, encoding, bom)`: saves the document in that encoding; on an unrepresentable character the error is shown and nothing changes;
   - `setEol(id, eol)`: marks the document modified; the next save writes it.
   - Binary documents are `readOnly`: the editor is read-only, Save and Save As are disabled, a notice says why.
6. **Commands and picker**: `workbench.action.editor.changeEncoding` (asks "Reopen with Encoding" or "Save with Encoding", then the encoding) and `workbench.action.editor.changeEOL` (LF / CRLF / CR), category "File", EN/IT, no default keys; a palette-style **quick pick** component (list with search, keyboard, Esc) used by both. The status bar shows the document's real encoding name and EOL (text only; clickable items stay with `m1-status-bar`).
7. **Verification**: Rust tests over fixture files written by the tests (UTF-8, UTF-8 BOM, UTF-16LE/BE with and without BOM, windows-1252, Shift_JIS, CRLF, CR, mixed EOL, binary, unrepresentable character, forced encoding, round trips byte for byte); Vitest for the model (dirty on EOL/encoding change, reopen with the three answers, save with encoding, read-only) and the picker and commands; real-app check: the owner opens a windows-1252, a Shift_JIS and a UTF-16 file and a binary file, uses Reopen with Encoding and Change End of Line and saves; the agent checks the saved bytes with `xxd`.

## Deviations

- Roadmap "e2e" style evidence is a real-app check by the owner plus a byte check by the agent (no E2E suite).
- The status bar shows the real encoding and EOL as text: the minimum to see what the commands did; the clickable items stay in `m1-status-bar`.
- "Save with Encoding" is added next to "Reopen with Encoding" (owner decision on saving legacy files: the way out when a character cannot be represented).

## Risk

Approval-gate level **HIGH**, triggers:
- **new runtime dependencies**: `encoding_rs` 0.8.44 and `chardetng` 1.0.0;
- **file-system writes**: files saved in other encodings (through the existing atomic write and scope);
- **more than 10 files**.

**Rollback:** `git revert` of the squash commit; files saved meanwhile stay valid in the encoding they were saved in.

Contingencies: K1..K12 apply as written in change-assurance
