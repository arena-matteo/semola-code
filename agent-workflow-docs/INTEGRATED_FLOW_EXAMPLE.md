# Integrated Flow Example (stack-neutral)

A compact walk-through of the three paths the method defines. Names, commands and numbers are placeholders; the contracts are authoritative in [agent-workflow](./skills/agent-workflow/SKILL.md), [feedback-loop](./skills/feedback-loop/SKILL.md) and [change-assurance](./skills/change-assurance/SKILL.md).

Task `report-export`: "Add an export function to module `exporter/` and document it."

## 1. Normal flow

| Stage | Producer → Consumer | Artifact | Human gate |
| --- | --- | --- | --- |
| Intake | Promptizer → Prompter | `brief.r1.json` | Brief reviewed |
| Prompt | Prompter → Planner | `prompt.r1.json` (`implementation_prompt`, `done_when`) | Prompt approved |
| Plan | Planner → Executor | `plan.r1.json`, then `plan.r1.approved.json` after approval | Risk level computed ([approval-gate](./skills/approval-gate/SKILL.md)); human approves exactly revision 1 |
| Step 1 | Executor → User | `report.step-1.r1.json` | Report read |
| Step 2 | Executor → User | `report.step-2.r1.json` | Report read |

Plan r1 (summary): step-1 creates `exporter/export.<ext>` (check: `<test command>` → expected result); step-2 documents it in `docs/` with `depends_on: ["step-1"]`. Risk: LOW.

Commands (`wf` stands for `python skills/agent-workflow/wf.py`):

```text
wf new brief report-export --objective "Add an export function to exporter/ and document it"   # skeleton; the agents fill the placeholders
wf approve WORKFLOW_HANDOFFS/report-export/plan.r1.json                  # you, in your terminal: writes plan.r1.approved.json
wf step start WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json step-1   # preflight: validation, dependencies, baseline
# ... the Executor makes the change, then:
wf check  WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json step-1       # runs the approved check, stores evidence
wf report report-export --plan WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json --step step-1 --cycles 0
wf validate WORKFLOW_HANDOFFS/report-export/report.step-1.r1.json --check-files
wf step finish report-export
```

The preflight (`validate_handoff.py plan.r1.approved.json --check-files --require-approved-plan`, run by `wf step start`) must pass. Because this plan is LOW risk, the Planner could instead declare a batch (`payload.execution`) of `step-1` and `step-2`: the Executor then runs both in one invocation, each with its own check and report.

## 2. A step fails

Step 1's check fails after 5 correction cycles. The Executor stops and returns a Failure Report; step-2 stays blocked.

The human picks an outcome from the [feedback-loop](./skills/feedback-loop/SKILL.md) table. Here: R1 (root cause identified, same scope). The Planner writes `plan.r2.json` (approval pending) changing only step-1's action; the human approves revision 2; the Executor re-runs the preflight and executes step-1 again.

## 3. A late change on delivered work

While testing, the user finds that the export must also support a second format (an evolution, not a failed step).

1. Prompter writes `brief.r2.json` / `prompt.r2.json` with the change request and its new criteria.
2. Planner analyses impact, chooses the insertion point by the insertion policy, and writes `plan.r3.json` as a new revision with: a `baseline` step (run the full non-regression suite before touching code), the `change` step(s), and a `post` step (the same suite again). All sequential. `wf replan plan.r2.approved.json plan.r3.json` prints the skeleton of the declared differences (`added`, `modified`, ...) from the real plan diff.
3. Human approves revision 3.
4. Executor runs `baseline → change → post`, saving run files under `change/runs/` (`wf run-suite --junit <report.xml> ...` converts the suite's own JUnit/TRX report into that format).
5. The change record `change/change-record.r3.json` links request, impact, plan diff, runs and coverage.
6. Certification (dry run first, then write):

```bash
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/report-export/change/change-record.r3.json
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/report-export/change/change-record.r3.json --write
```

Result: `CERTIFIED`, `CERTIFIED_WITH_RESERVATIONS`, `NOT_CERTIFIED`, or `BLOCKED` (exit 0/0/1/2). Every non-certified outcome maps to a fixed action in the case catalogue in [change-assurance](./skills/change-assurance/SKILL.md).

## What decides the path

| Situation | Path |
| --- | --- |
| New work | 1 |
| A step of an approved plan fails its check | 2 |
| New requirement or fix on work already delivered or verified | 3 |

Never mix them: a failed step is not a change request, and a change request is never absorbed by retrying a step.
