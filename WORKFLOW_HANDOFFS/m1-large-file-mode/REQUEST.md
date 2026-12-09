# Original request: m1-large-file-mode

Source: Claude Code session, owner message of 2026-12-09 (verbatim): "avvia T19", after T18 was merged (PR #28).

Owner decisions taken before the plan (2026-12-09):

- Threshold: "20 MB di default, modificabile in configurazioni dell'app".
- Upper limit: "256 MB modificabile sempre in configurazioni app".
- Editing in large-file mode: "Sì, modificabile (Recommended)": large files can be edited and saved; only the heavy features are off.
- Evidence: "Anche script automatico": Vitest, the owner's check in the app with the generated 100 MB file, timings in the log, and also a script that starts the app and measures the times by itself.
- How the script opens the file without the native dialog: "Argomento da riga di comando (Recommended)": `semola-code <file>` opens the file at start, like `code <file>`; single instance and open-with stay in T56.

Task request, as written in `docs/ROADMAP.md` (block T19, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-large-file-mode
Intent: Above a size threshold (setting, default 20 MB, PROPOSED) open in plain mode: no highlighting/outline/autocomplete, banner, chunked read; never block the UI.
Task class: substantial
Context: KB §a decision 4; ED-16. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-large-file-mode/.
Constraints: Threshold and behaviour validated with a 100 MB fixture generated at test time (not committed). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-large-file-mode, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e: open generated 100 MB file, UI responsive (input latency check), banner visible; timing recorded.
Out of scope: Editing files larger than available memory. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-encoding-eol
Narrowest verification: npm run test:e2e -- --spec large-file (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
