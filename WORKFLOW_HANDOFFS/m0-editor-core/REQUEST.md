# Original request: m0-editor-core

Source: Claude Code session, owner message of 2026-12-05 (verbatim): "avvia T05", after T04 was merged (PR #10).

Task request, as written in `docs/ROADMAP.md` (block T05, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-editor-core
Intent: Mount a CodeMirror 6 editor in the editor area; open a file via the OS dialog and save it back through Rust read_file/write_file commands; undo/redo, line numbers, folding, bracket matching.
Task class: substantial
Context: KB §c (CodeMirror 6 chosen), IPC contract in docs/ROADMAP.md §IPC contract. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-editor-core/.
Constraints: UTF-8 only at this stage (encoding handled in m1-encoding-eol). Atomic save. Document model in src/lib/editor/documents.ts per §State management. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-editor-core, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests for read_file/write_file (atomic write, permission error mapping); vitest for document model; e2e smoke: open fixture, type, save, re-read bytes.
Out of scope: Tabs, highlighting, encodings, large files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-workbench-layout, m0-portable-data-dir
Narrowest verification: npm run test:e2e -- --spec editor-open-save (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: new dependencies (@codemirror/*); file-system writes; tauri-plugin-dialog
```
