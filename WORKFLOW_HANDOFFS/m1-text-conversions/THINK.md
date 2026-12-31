# THINK: m1-text-conversions, revision 1

## Evidence (2026-12-31, env/dev at fe3d98b)

- `docs/KNOWLEDGE_BASE.md` §n: `btoa` breaks on text that is not Latin-1, so text becomes UTF-8 bytes first; `encodeURIComponent` throws on a lone surrogate; `Uint8Array.fromBase64` is recent and not verified in the webviews of the app.
- The editor has no context menu of its own: a right click shows the one of the webview. The explorer, the tabs and the terminals use `src/lib/ui/ContextMenu.svelte`.
- `write_file` takes text, an encoding and the line ending. With `windows-1252` each of the 256 bytes is one character and comes back the same, and with the line ending LF nothing is converted: it can write any bytes. No new command is needed.
- `src/app/QuestionDialog.svelte` asks a question inside the app; its first button has the focus.
- An edit in CodeMirror made in one transaction is undone in one step, also over several selections.

## Decisions

1. **Codec:** `src/lib/editor/convert.ts`, pure functions, no dependency. Each gives a result or a typed error, never an exception. It stays in the editor module: a module of its own would change `layers.json`.
2. **One own codec for Base64**, not the one of the webview: the same result on the three systems, and no second path to test. The request allows the one of the webview behind a check, it does not ask for it.
3. **Five commands**, category Convert: Base64 Encode, Base64 URL-safe Encode, Base64 Decode, URL Encode, URL Decode. In the palette, EN and IT; no key by default.
4. **What they act on:** each selection that is not empty, on its own; with none, the whole document. All the results are one edit, undone in one step, and stay selected. If one selection cannot be converted, nothing changes and the message says why.
5. **Three settings**, section Editor: `convert.output` (`replace`, the default, or `newTab`), `convert.base64Padding` (true), `convert.base64Strict` (false).
6. **Base64 Decode** recognises both alphabets. Loose: spaces and line breaks are skipped, padding may be missing. Strict: one alphabet, right padding, no other character, unused bits at zero (RFC 4648 §3.5). Characters of the two alphabets mixed are an error in both.
7. **Bytes of the text:** UTF-8, with the line ending of the document, as saving would write it. After decoding, every line ending becomes the one of the document.
8. **URL:** `encodeURIComponent` and `decodeURIComponent`. A lone surrogate or a wrong `%` sequence is an error with its position; `+` stays `+`.
9. **A result that is not UTF-8 never enters the document.** A question shows how many bytes there are and the first ones in hex: open them as hex in a new tab, Save Bytes as File…, or Cancel. With several selections it is an error that says which one: one file for each would be confusing.
10. **Save Bytes as File…** first warns: the bytes are written as decoded, nobody checked them, and an existing file is replaced. **Cancel is the first button and has the focus.** Then the save dialog and `write_file` that exist, so the save is logged as every other. The file is not opened. The bytes go to the content log as other saved text does, only if the user turned that log on, with the same redaction and limit.
11. **Where it cannot change the text** (read-only binary, a large file while it is being read) the commands are off. In a large file they need a selection, and at most 10 MB are converted at a time: the window would stop for seconds.
12. **Context menu of the editor:** Cut, Copy, Paste, Select All, then the five commands. Shift+F10 and the menu key open it too. It takes the place of the one of the webview only in the text of the editor. If the system refuses the clipboard to Paste, a message says to use the key.
13. **Log:** the command as every other, plus `convert.run {kind, outcome, ranges}`; never the text.
14. Existing tests stay, except the reference catalogs and the counts of commands and settings.
15. Independent review and SonarQube on a draft pull request, before the owner's check.

## Limits, known and accepted

- Hex, case, escapes, quoted-printable, hashes and Base32 are of T `m2-text-conversions-extra`.
- The menu of the webview offered things of the system (Look Up, Translate on macOS): in the editor they are left to the keys and menus of the system.

## Owner's check (S5)

Encode and decode a selection with accents and undo it with one key; no selection; two selections; a wrong text that stays as it was; the result in a new tab; an image in Base64, with hex, the warning (Cancel by default) and the saved file that opens; URL; the menu with the right button, with Paste; Italian texts.

## Rollback

Revert of the squash commit; the three settings are then unknown keys, which the app ignores with a warning.
