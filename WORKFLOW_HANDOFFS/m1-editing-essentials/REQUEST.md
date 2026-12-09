# Original request: m1-editing-essentials

Source: Claude Code session, owner message of 2026-12-09 (verbatim): "avvia T18", after T17 was merged (PR #27).

Owner decisions taken before the plan (2026-12-09):

- Find panel: "VS Code-style floating box (Recommended)": our own box at the top right of the editor, with a Find field and case, whole-word and regex buttons, a match count and previous/next. A toggle shows Replace, with preserve case, Replace and Replace All. Every text is translated. The search engine is `@codemirror/search`.
- Multi-cursor: "VS Code defaults (Recommended)":
  - Alt+Click adds a cursor;
  - Ctrl/Cmd+D adds the next match;
  - Ctrl/Cmd+Shift+L selects all matches;
  - add a cursor above or below with Ctrl+Alt+Up/Down on Windows, Shift+Alt+Up/Down on Linux, Cmd+Alt+Up/Down on macOS;
  - Shift+Alt+drag selects a column.
- Extras of the find box, all four chosen:
  - "Highlight all matches (Recommended)";
  - "Find in selection (Recommended)";
  - "Selected text fills Find";
  - "Regex error message".
- Evidence: "Vitest + your app check + diff (Recommended)": tests, including the preserve-case table; then the owner runs a regex Replace All on a test file in the real app and saves, and the agent compares the saved file with the expected one.

Task request, as written in `docs/ROADMAP.md` (block T18, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-editing-essentials
Intent: Enable and bind multi-cursor/column selection and the in-file find/replace panel with case, whole word, regex and preserve-case.
Task class: substantial
Context: KB §a (S64); ED-03, ED-04. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-editing-essentials/.
Constraints: Preserve-case replace is not built into CodeMirror (UNVERIFIED): implement as a replace transform with tests. Find panel strings translated. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-editing-essentials, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: preserve-case transform table; e2e: regex replace-all on fixture.
Out of scope: Search across files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: npm run test -- --run find (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

## Revision 2 (owner, 2026-12-09, after the S3 real-app check)

Owner, on the selection fix: "graficamente funziona. una sola correzione il ctrl+shift+up o down non deve selezionare la riga ma solo creare un cursore multiplo su piu row. Grazie"

## Revision 3 (owner, 2026-12-09, after the S4 recheck)

Owner: "allora ho sbagliato. Voglio che Shift+Alt+↑/↓ aggiunge cursore sopra sotto senza selezionare. Mentre, Ctrl+Shift+↑/↓ seleziona anche le righe. Grazie"
