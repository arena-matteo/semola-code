---
name: context-budget-tracking
description: Canonical context-budget rule (single set of thresholds) for every role, with deterministic actions at each threshold.
---

# Context Budget (canonical)

This is the only threshold table in the project; other documents link here.

| Used context | Action |
| --- | --- |
| below 50% | Proceed normally |
| 50% to below 60% | Finish the current deliverable, write `WORKFLOW_HANDOFFS/<task-slug>/HANDOFF.md` (when the location is authorized, otherwise return the content inline), then stop |
| 60% or more | Stop. Do not start new work; continue only in a fresh session from the handoff |

Rules:
- Use a reliable meter when one exists; otherwise estimate conservatively and label it `(estimated)`. Never claim exact counts without evidence.
- The budget is not part of the handoff JSON (the schema has no such field). It is reported in the human-readable view only.
- `HANDOFF.md` is a resume summary: canonical JSON path/ID/revision, original request, status, completed work, remaining criteria, evidence, blockers, next check. It never replaces the JSON contract.
- A change-assurance run is checked at step boundaries: do not start a baseline, change, or post step above 50%; the pair baseline/post must complete within one plan, so plan a fresh session before `baseline` if needed. In a LOW-risk batch (`payload.execution`) every step boundary is a check point: never start the next step above 50%.
- To reduce usage: excerpts instead of full files, quiet command output that still keeps error lines, references by artifact ID instead of copies (see `skills/context-efficiency/SKILL.md`).

## Done when

Every role applies the table above; nothing contradicts it elsewhere; estimates are labeled.
