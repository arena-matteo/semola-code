# Original request: m1-tabs-documents

Source: Claude Code session, owner message of 2026-12-08 (verbatim): "avvia T15", after T14 was merged (PR #24).

Owner decisions taken before the plan (2026-12-08):

- Closing a tab with unsaved changes: "Salva / Non salvare / Annulla (Recommended)": a native three-button question through the dialog plugin already in use (no new dependency).
- Preview tab: "Modello ora, uso con Explorer (Recommended)": the document manager supports preview tabs now (tested), the tab shows it in italics and it is pinned by an edit or a double click; Open (Ctrl+O) opens normal tabs; the explorer will use previews when it arrives.
- Keys: "Anche Ctrl+Tab": VS Code keys (Ctrl+W close, Ctrl+PageDown / Ctrl+PageUp next and previous, Ctrl+Shift+PageDown / PageUp move the tab) plus Ctrl+Tab / Ctrl+Shift+Tab to go through the tabs in order (not by recent use). Close Others and Close All from the palette and the tab menu only.
- Reorder with the mouse: "Trascinamento con il puntatore (Recommended)": drag handled by the app with pointer events, plus the keys; no HTML drag-and-drop.

Task request, as written in `docs/ROADMAP.md` (block T15, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-tabs-documents
Intent: Multiple open documents with one EditorState each; tab strip with dirty marker, reorder, close/close others, preview tab; close-with-unsaved prompt.
Task class: substantial
Context: §State management (DocumentManager). ED-06. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-tabs-documents/.
Constraints: Switching tabs preserves selection, scroll and undo history. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-tabs-documents, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest for DocumentManager; e2e: open 3 files, edit one, close prompts.
Out of scope: Split view, session restore. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-editor-core, m1-command-palette
Narrowest verification: npm run test -- --run documents (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
