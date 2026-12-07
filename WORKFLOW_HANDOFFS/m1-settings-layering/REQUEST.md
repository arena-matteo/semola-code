# Original request: m1-settings-layering

Source: Claude Code session, owner message of 2026-12-07 (verbatim): "avvia T11", after T10 was merged (PR #18).

Owner decisions taken before the plan (2026-12-07):

- Workspace layer: "Model only, storage later (Recommended)": the resolver accepts a workspace layer as input and is tested; no file is read or written in project folders; where workspace settings are stored is decided by the workspace/explorer task.
- Language-specific settings: "VS Code style blocks (Recommended)": `"[python]": { "editor.tabSize": 4 }` inside the same settings file.
- Invalid values: "Status-bar warning item (Recommended)": a ⚠ item in the status bar with the count; its tooltip lists each key, the wrong value and the value used; also logged.
- Validator: "Small built-in validator (Recommended)": the subset the schema uses, no new dependency.

Task request, as written in `docs/ROADMAP.md` (block T11, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-settings-layering
Intent: Implement settings resolution default < user < workspace < language-specific with schema validation and change events.
Task class: substantial
Context: KB §a settings (S68); data dir from m0-portable-data-dir. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-settings-layering/.
Constraints: Settings schema in src/lib/settings/schema.json is the single source for defaults and UI. Objects merge, primitives/arrays replace. Invalid user values fall back to default with a visible warning. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-settings-layering, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table tests for precedence and merge rules; schema validation tests.
Out of scope: Settings UI. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-portable-data-dir
Narrowest verification: npm run test -- --run settings (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```
