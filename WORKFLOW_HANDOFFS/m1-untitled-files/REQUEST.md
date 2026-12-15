# REQUEST: m1-untitled-files

## Owner (2026-12-15)

> sì, prepara il piano di T72

Roadmap task (docs/ROADMAP.md, T72):

```text
Slug: m1-untitled-files
Intent: New Untitled File (Ctrl+N, Cmd+N on macOS) opens a tab without a file ("Untitled-1"); its language is detected from the text as it is typed (or chosen with Change Language Mode); Ctrl+S opens Save As pre-filled with the save-format suggestion (Untitled-1.json for JSON); closing it with text asks Save / Don't Save / Cancel; the app's close question includes it.
Task class: substantial
Context: KB §j; SF-01; m1-suggest-save-format (the suggestion, suggestName), m1-language-registry (detection), m1-editor-core (documents store). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-untitled-files/.
Constraints: Documents without a path in the documents store (no file watching, no reload, no rename until saved); untitled text is never written anywhere until the user saves (no hot exit). IT and EN strings. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-untitled-files, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: the documents store with untitled documents (save, close, detection from text); e2e: Ctrl+N, paste JSON, Ctrl+S, the dialog pre-filled with .json.
Out of scope: restoring untitled tabs after a restart (hot exit). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-suggest-save-format
Narrowest verification: npm run verify
HIGH-risk triggers: none expected
```

## Earlier words of the owner about it

- Planning T30 (2026-12-14), on untitled documents: "Task a parte dopo".
- At the T30 check (2026-12-14): "non riesco a testare neanche il pnto uno, non trovo il tasto nuovo file".
- After T30's CRs (2026-12-15): "non portare tutto anche su main. Lo facciamo a seguito implementazione altri task": this task ends in env/dev; no promotion.

## Proposed by the Planner, decided by approving the plan

Not in the roadmap text: the visible buttons (THINK 2), the same name in both languages (THINK 1), the language that stays while the text is momentarily not valid (THINK 3), and T54 `m2-untitled-detection` delivered here (THINK 3).

## Owner's decision on text typed while the Save As dialog is open (2026-12-15)

> non e` un bug, e` un comportamento voluto il fatto che mentre c'e` la finestra di salvataggio aperta non salva ulteriore testo. Percio` dovesse verificarsi e` ok

For untitled documents, asked which text the first save takes, A (also what was typed while the dialog was open) or B (only the text when Ctrl+S was pressed):

> A : ok, approvo
