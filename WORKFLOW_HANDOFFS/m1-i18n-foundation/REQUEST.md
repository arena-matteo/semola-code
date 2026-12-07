# Original request: m1-i18n-foundation

Source: Claude Code session, owner message of 2026-12-07 (verbatim): "avvia T10", after T09 was merged (PR #17) and M0 was complete.

Owner decisions taken before the plan (2026-12-07):

- Default language: "Follow the system (Recommended)": setting `ui.locale` = `"system"` (default), `"en"` or `"it"`; with `"system"` an Italian OS gets Italian, any other language English (the fallback).
- Switching: "Live, no restart (Recommended)": labels and CodeMirror phrases update at once.
- Choosing before the Settings UI (T12): "Also a status-bar switch": `ui.locale` in `settings.json` and a small EN/IT item in the status bar that writes the setting.
- Italian wording: "I translate, you review (Recommended)": the Executor writes the Italian catalog; the owner reviews a screenshot of the app in Italian and the string list, and asks for changes before the merge.

Task request, as written in `docs/ROADMAP.md` (block T10, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-i18n-foundation
Intent: Introduce the i18n layer: EN (default) and IT catalogs, t() with interpolation, locale setting, CodeMirror phrases translation (KB S17); convert all existing UI strings.
Task class: substantial
Context: KB §a i18n; ED-15. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-i18n-foundation/.
Constraints: Catalogs are JSON under src/lib/i18n/locales/. A test fails if a key exists in one locale only or if UI source contains a hard-coded user-facing string outside t() (lint rule or test). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-i18n-foundation, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: catalog parity test, interpolation test; screenshot in IT.
Out of scope: Other languages. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-workbench-layout
Narrowest verification: npm run test -- --run i18n (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
