# Original request: m1-encoding-eol

Source: Claude Code session, owner message of 2026-12-08 (verbatim): "avvia T16", after T15 was merged (PR #25).

Owner decisions taken before the plan (2026-12-08):

- Encodings offered by Reopen with Encoding and Save with Encoding: "Tutte quelle WHATWG (Recommended)": every encoding of encoding_rs, the common ones first, with search in the picker.
- Saving a file in a legacy encoding: "Nella sua codifica (Recommended)": the file is saved in its own encoding; a character that the encoding cannot represent stops the save with a message naming it and where it is, and points to Save with Encoding; never a silent loss.
- Binary files (NUL in the first 8 KB): "Sola lettura con avviso (Recommended)": opened read-only with a notice, as in the roadmap; Save is disabled for that tab.
- Line breaks: "LF, CRLF e CR; misti → il più frequente (Recommended)": the three kinds are detected; in a mixed file the most frequent wins and saving uses it on every line (stated in the README); Change End of Line offers LF / CRLF / CR and marks the tab modified.

Task request, as written in `docs/ROADMAP.md` (block T16, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-encoding-eol
Intent: Backend decodes files with BOM sniffing, UTF-8 validation and chardetng fallback (encoding_rs); returns encoding + EOL; save re-encodes and applies EOL; 'Reopen with encoding' and 'Change EOL' commands.
Task class: substantial
Context: KB §a (S66, S67); ED-13, ED-14. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-encoding-eol/.
Constraints: UTF-16 save needs a custom encoder (encoding_rs has none). Binary files (NUL in first 8 KB) open read-only with a notice. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-encoding-eol, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests over fixture files (UTF-8, UTF-8 BOM, UTF-16LE/BE, windows-1252, Shift_JIS, CRLF, mixed EOL).
Out of scope: Status bar UI (m1-status-bar). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml encoding (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (encoding_rs, chardetng); file-system writes
```
