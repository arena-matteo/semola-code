# REQUEST: m1-suggest-save-format

## Owner (2026-12-14)

> avvia prossimo task

Next roadmap task (docs/ROADMAP.md, T30):

```text
Slug: m1-suggest-save-format
Intent: On save of an untitled or mismatched-extension buffer, pre-fill and suggest the detected language's preferred extension with Accept / Keep / Never; never rename automatically.
Task class: small_change
Context: KB §j; SF-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-suggest-save-format/.
Constraints: Only for confident detection (user override, shebang, strong sniff). Setting files.suggestSaveFormat. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-suggest-save-format, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest decision table (detected × current extension × confidence); e2e: untitled JSON → dialog pre-filled `.json`.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-registry, m1-explorer-create
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-14)

The app has no untitled buffers today (no New Untitled File command): every document has a path. Asked about it and about the behavior, the owner chose:

- Untitled: "Task a parte dopo" — this task covers files without an extension and files whose language the user changed by hand; a New Untitled File command (Ctrl+N) becomes a new roadmap task that reuses this suggestion.
- When: "Al salvataggio" — on Ctrl+S of such a file a non-blocking bar appears above the editor (the file is saved anyway); Save As also pre-fills the name with the right extension.
- Accept: "Rinomina il file" — renames the file on disk adding or changing the extension (data → data.json); the tab follows the new name; if the name exists, the app asks.
- Never: remembered for that file after restarts, in the app's data (not settings.json), "ma con possibilita di revertare la decisione in seguito. studia tu una strada per poter integrare la cosa che sia facile per l'utente" — the way back is THINK decision 5.

## Owner's request at the S5 check (2026-12-14): CR-001

At the check the owner created `dati` with New File (empty), typed `{"a": 1}` and pressed Ctrl+S: no bar ("1 e 2 non mi risulta abbia funzionato, controlla"). The log showed `doc.language {"id":"text","by":"plain"}` when the empty file opened and no detection after; the language is detected on open, reload and Save As only. Proposed: detect the language again on each Ctrl+S when the user did not choose it. Owner: "ok, prepara la r2 e poi la change request … terminare il task … Per il resto che sia una revisione o una CR da pianificare, pianifichiamo il tutto ma la implementiamo domani". T30 was merged (PR #74) with this limit recorded; this change request is planned on 2026-12-14 and implemented the next day.
