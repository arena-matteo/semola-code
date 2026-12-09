# m1-large-file-mode: THINK (decision record)

## Evidence (collected 2026-12-09, `main` 076d1f9)

| Item | Value | Source |
| --- | --- | --- |
| Size limit today | Files above 10 MB (`LARGE_FILE_BYTES`) are not read: `read_file` returns `{largeFile: true, size}` and the editor shows a message. | `src-tauri/src/files.rs`, `src/lib/ipc/types.ts` |
| Read path | `read_file` reads the whole file (`fs::read`) and decodes it in one go (BOM, UTF-16 without BOM, NUL sniff in 8 KB, whole-buffer UTF-8 check, else `chardetng` over the whole buffer); the text crosses IPC as one string; the whole text goes to the content API. | `files.rs`, `encoding.rs`, `lib.rs` |
| Save path | `write_file(path, text, encoding, bom, eol)`: one string over IPC, encoded and written atomically (temporary file, rename); the whole text goes to the content API. | `files.rs`, `lib.rs` |
| Editor cost | Per document: fold gutter and indentation fold service, bracket matching, indentation detection over the text, find model (scans until 10 000 matches), content logging of typed text (batched). No syntax highlighting, outline or autocomplete exist yet. CodeMirror renders only the viewport. | `src/lib/editor/*.ts`, KB §a |
| Settings | `src/lib/settings/schema.json` is the single source of defaults; integer settings with minimum/maximum are supported and shown in the Settings tab. | `src/lib/settings/` |
| Command line | Only `--data-dir` is parsed. Files are reachable only after the Open/Save dialog adds them to the scope. | `data_dir.rs`, `files.rs` `Scope` |
| Perf tooling | `scripts/perf/measure.py` starts the app with a fresh `--data-dir`, reads the `at` of a ready event from the log, and compares with `budgets.json` (warn mode); stdlib plus psutil. | `scripts/perf/` |
| E2E | No E2E suite (`project-context.md`); the native dialogs cannot be driven. | `project-context.md` |
| Feature | ED-16: above a threshold, plain mode (no highlight/outline/autocomplete), warning banner; never freeze the UI. KB §a decision 4: threshold 20 MB proposed, load in chunks. | `docs/FEATURES.md`, `docs/KNOWLEDGE_BASE.md` |

## Decisions

1. **Settings** (owner: 20 MB and 256 MB, both changeable in the app's settings):
   - `files.largeFileThresholdMB`: integer, default 20, minimum 1, maximum 2048, scope application;
   - `files.maxFileSizeMB`: integer, default 256, minimum 1, maximum 2048, scope application;
   - EN/IT titles and descriptions; read at each open, so a change applies to the next file opened;
   - a threshold above the maximum means no file is in large mode (the maximum wins).
2. **Reading in chunks** (Rust):
   - `read_file` takes the two limits from the front end. Up to the threshold nothing changes. Above the maximum it returns `{tooLarge: true, size, limit}` and nothing is read. In between it returns `{large: true, id, size, encoding, bom, eol, mixedEol...}` after reading only the start.
   - Encoding of a large file from its first 1 MB: BOM; UTF-16 without BOM; NUL bytes in 8 KB (binary, read-only, as today); UTF-8 if the first 1 MB is valid (a cut character at the end allowed); otherwise `chardetng` on the first 1 MB. Reopen with Encoding works on large files too.
   - `read_file_chunk(id)` returns the next ~4 MB as text, decoded with `encoding_rs`'s streaming decoder (a character cut between chunks is carried over), CRLF and CR turned into LF (a CR at the end of a chunk is carried over), and counts of each line break; the last chunk says `done` with the final line-break counts and whether bytes were replaced. `close_large_read(id)` drops an unfinished read (tab closed while loading).
   - Large files are logged as `file.open {mode: "large", ...}`; only the first 1 MB of text goes to the content API (its 1 MB cap; the rest is never stringified for logging).
3. **Saving in chunks** (Rust): for large documents the front end saves with `write_begin(path, encoding, bom, eol) -> id`, `write_chunk(id, text)` (~4 MB of LF text, encoded with a streaming encoder, LF turned into the file's line break) and `write_commit(id)` (flush, keep permissions, atomic rename) or `write_abort(id)`. An unmappable character aborts with the same message as today (line and column counted across chunks). Small files keep `write_file`.
4. **Large-file mode** (front end):
   - the tab opens at once with a banner: "Large file (120 MB): plain mode, some features are off." and a progress bar while loading; the editor is read-only until the last chunk;
   - chunks are appended one per task (yielding between them with `setTimeout`), outside the undo history (`addToHistory: false`), and do not mark the file modified;
   - off in large mode: folding (gutter and service), bracket matching, indentation detection (default indentation; detection on the first 1 MB only), find runs after a 300 ms pause in typing; a `largeFile` facet lets later features (highlighting, outline, autocomplete, minimap) switch themselves off;
   - on: editing, undo, save, find and replace, multi-cursor, encoding and line-break commands, the status bar;
   - typed-text logging still works (batched as today).
5. **Too large**: above `files.maxFileSizeMB`, the file does not open; the message gives the size, the limit and the setting's name (EN/IT); logged as `file.open {tooLarge: true, size, limit}`.
6. **Responsiveness, measured by the app**:
   - while a large file loads, a monitor measures the longest gap between timer ticks on the main thread; at the end the app logs `file.load {ms, bytes, chunks, maxStallMs}`;
   - for a large document, typing is sampled (key press to the next painted frame); every 5 s with typing, `editor.inputLatency {samples, maxMs, p95Ms}` is logged.
7. **Command line** (owner: command-line argument): `semola-code [--data-dir <dir>] <file>...` opens the files at start. Rust collects the arguments that are not options, canonicalises them, adds existing regular files to the scope (the user named them, as with the Open dialog), and returns them from `get_startup_files` once; the workbench opens them after `workbench.ready` (`file.open {source: "cli"}`). A missing file shows the usual error. Single instance and open-with remain in T56.
8. **Automated script** (owner: also an automated script): `scripts/perf/large_file.py`:
   - generates a 100 MB fixture in a temporary folder at run time (lines of varied ASCII and some non-ASCII text, with a fixed seed; never committed);
   - starts the app with a fresh `--data-dir` and the fixture, waits for `file.load` in the log, reads `ms` and `maxStallMs`, and stops the app; N runs (default 3), medians;
   - budgets in `scripts/perf/budgets.json` under `large_file`, **PROPOSED**: load of 100 MB ≤ 15 s and longest stall ≤ 250 ms on Linux, `warn` mode as the other budgets; the owner sets the final values after the measurements;
   - unit tests for the fixture generator and the log parsing; also run by the CI `perf` job (pushes to `main`).
9. **Verification**:
   - Rust tests: chunked decoding with characters and CRLF cut at chunk boundaries (UTF-8, UTF-16, windows-1252), encoding from the first 1 MB, line-break counts, too large, chunked save byte-identical to `write_file`, unmappable character, abort, command-line parsing and scope;
   - Vitest: limits from settings, large-mode loading in chunks (not undoable, not dirty, read-only while loading), banner and progress, features off, chunked save, too-large message EN/IT, startup files, `file.load` and `editor.inputLatency` events;
   - the script on a 100 MB fixture (timings recorded in the evidence);
   - the owner's check in the real app: open the 100 MB file from the command line, see the banner, scroll, type, find, save; the agent compares the saved file with the expected bytes (`cmp`) and reads the timings in the log.

## Deviations

- Roadmap "e2e" evidence is the automated script (timings from the app's log), the owner's real-app check and a byte comparison by the agent; there is still no E2E suite.
- The command-line file argument is part of PL-04 (T56); only opening files at start is done here, because the script needs it (owner decision).
- Size limits: the 10 MB refusal becomes the 20 MB large-mode threshold and a 256 MB refusal, both settings (owner decisions).

## Risk

Approval-gate level **HIGH**, triggers:
- **new IPC commands and scope change**: chunked read and write, and files named on the command line become reachable;
- **file-system writes**: a second save path (chunked, atomic);
- **more than 10 files**.

No new dependency (`encoding_rs` already has the streaming decoder and encoder; the script uses the standard library).

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
