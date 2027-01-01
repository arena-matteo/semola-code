# THINK: m1-text-conversions, revision 2

## What was wrong

THINK (revision 1) says that `write_file` with `windows-1252` and the line ending LF writes any bytes unchanged. **It does not.** Before the text is encoded, `apply_eol` (`src-tauri/crates/core/src/encoding.rs`) turns every CR LF and every CR into LF. A decoded file would lose each byte `0D`: a PNG has one in its first eight bytes and would be broken. No encoding avoids it, because this happens before the encoding.

Found on 2026-12-31 by reading the code before step S3, after S1 and before the end of S2. Neither step depends on it: the codec, the commands and the menu stay as they are.

## Decisions

1. **`write_file` accepts no line ending:** `eol` becomes optional in Rust and `Eol | null` in the generated types. With `null` the text is encoded as it is. With a line ending nothing changes, and every present caller gives one. The scope check, the atomic write, the errors and the log event stay the same; the event then says `eol: null`.
2. **Not a new command:** it would repeat the scope check, the atomic write and the log, and would add one more door to the disk.
3. **Bytes that are not text do not go to the content log.** With `eol: null` the text is only a vehicle for the bytes, of no use to who reads the log. This replaces the last sentence of decision 10 of revision 1.
4. **Proof:** a Rust test writes the 256 byte values, and CR, LF and CR LF, and reads the same bytes from the disk; a front-end test checks that each byte becomes the character Rust expects; the owner opens a saved image.
5. All the rest of `THINK.md` stays in force.

## Risk

HIGH, as before: the IPC contract changes, in a way that keeps the present calls valid. Rollback: revert of the squash commit.
