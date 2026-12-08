# Original request: m1-settings-ui

Source: Claude Code session, owner message of 2026-12-08 (verbatim): "avvia T12", after T11 was merged (PR #20).

Owner decisions taken before the plan (2026-12-08):

- Placement: "Editor-area view (Recommended)": a Settings view in the editor area, opened by a gear in the activity bar and Ctrl/Cmd+, ; it becomes a real tab when tabs arrive (T15).
- Saving: "At once (Recommended)": each change is validated and written immediately and applies live; each row has "Reset to default"; no Apply button.
- New settings: "Keep the 4 for now (Recommended)": the UI is generated from the schema, so new settings appear when their features arrive.
- End-to-end check: "Component tests + real-app check (Recommended)": Vitest component tests with a fake backend verify the written settings.json, then one owner check in the real app; the E2E suite stays for a later task.

Task request, as written in `docs/ROADMAP.md` (block T12, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-settings-ui
Intent: Settings editor generated from the schema with search, plus 'Open settings.json'.
Task class: substantial
Context: m1-settings-layering schema. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-settings-ui/.
Constraints: Labels and descriptions via i18n keys. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-settings-ui, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests; e2e: change tab size in UI, verify settings.json.
Out of scope: Keybinding editor. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-settings-layering, m1-i18n-foundation
Narrowest verification: npm run test:e2e -- --spec settings-ui (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```
