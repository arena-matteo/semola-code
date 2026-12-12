# REQUEST: m1-language-picker

## Owner (2026-12-12)

> prima T25 e poi promo di tutti e tre i task in main, grazie

Next roadmap task (docs/ROADMAP.md, T25):

```text
Slug: m1-language-picker
Intent: Language picker (status bar + command) and per-file association override persisted in workspace settings. A choice that differs from the detected language is a correction: it calls `learning.recordCorrection(learningKey(path, text), detected, chosen, text)` (src/lib/languages/learning.ts, m1-language-registry), so detection learns from it.
Task class: small_change
Context: SX-03.
Constraints: Override wins over detection everywhere (highlighting, outline, autocomplete, save suggestion).
Expected evidence: Vitest; e2e: set .txt file to JSON, outline appears.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m1-status-bar, m1-settings-layering
HIGH-risk triggers: none expected
```

## Owner's decisions (2026-12-12)

- Where a manual choice is remembered: "Tre opzioni" — after picking, "only now" (while the file is open), "always for this file" or "all .ext files" (a `files.associations` rule); the last two go to the workspace settings when a `.semola-workspace` file is open, otherwise to the user settings.
- Learning: "Solo se ricordata" — a choice different from the detected language is recorded as a correction only when it is remembered (this file or the extension), not for "only now".
