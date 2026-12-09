# Original request: m1-status-bar

Source: Claude Code session, owner message of 2026-12-09 (verbatim): "avvia T17", after T16 was merged (PR #26).

Owner decisions taken before the plan (2026-12-09):

- Language item: "Show Plain Text, not clickable (Recommended)": every file shows Plain Text; the item is registered through the new API and becomes clickable with `m1-language-picker`.
- Indentation item: "Spaces/tabs and size, plus detection (Recommended)": a VS Code-style picker sets spaces or tabs and a size from 1 to 8 for that file; on open the indentation is detected from the file (default 4 spaces).
- Ln/Col item (with the selected-character count): "Go to Line/Column, Ctrl/Cmd+G (Recommended)": a new command with a box like the log-marker one; typing 42 or 42:7 moves the cursor there.
- Evidence: "Vitest + your app check + xxd (Recommended)": component tests, then the owner clicks the items in the real app and the agent checks the saved bytes with xxd.

Task request, as written in `docs/ROADMAP.md` (block T17, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-status-bar
Intent: Status bar showing language, encoding, EOL, indentation, Ln/Col, selection count; each clickable to its picker/command.
Task class: small_change
Context: ED-17. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-status-bar/.
Constraints: Items register via a small API so later features can add items. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-status-bar, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests; e2e click EOL item converts CRLF→LF.
Out of scope: Language picker logic (m1-language-picker). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-encoding-eol
Narrowest verification: npm run test -- --run statusbar (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
