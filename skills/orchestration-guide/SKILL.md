---
name: orchestration-guide
description: Deterministic rule for ordering plan steps and for declaring which steps are independent. Every step is a separate human-launched Executor invocation.
---

# Orchestration Guide

## Fixed model

- The Executor runs **one step per invocation**, launched by a human, with one exception: an explicitly approved LOW-risk batch (below). No component starts another.
- Order is expressed **only** by `depends_on` in the plan JSON (the schema has no other ordering field). Steps with no dependency path between them are *independent*: a human may launch them in any order or in separate sessions; each report is validated individually.
- The independence claim is written in the plan's `decision_record` (or the human-readable plan) as `Independent: step-a, step-b — disjoint paths <…>, separate checks`. It is not a JSON field.
- A change-assurance plan (`skills/change-assurance/SKILL.md`) never declares independent steps: `baseline → change → post` is strictly sequential.

## Decision rule (apply in order; first match wins)

| # | Condition | Result |
| --- | --- | --- |
| 1 | Plan has fewer than 4 steps, or any doubt about independence | Chain steps with `depends_on` |
| 2 | Step B reads, needs, or modifies anything Step A produces or modifies | `B.depends_on` includes A |
| 3 | The steps' `paths` overlap, or they share config, environment, data store, port, or external service state | Chain with `depends_on` |
| 4 | A step lacks its own deterministic check | Chain until the check exists |
| 5 | None of the above | May be declared independent |

Limits: at most 3 independent steps in one declaration; a step appears in at most one declaration; a step consuming their outputs depends on all of them.

## Batch execution (optional, LOW risk)

To cut session overhead on small, low-risk plans the Planner may declare `payload.execution = {"mode": "batch", "steps": [...]}` (schema 2.0). The validator enforces: `payload.risk.level` is LOW (computed per `skills/approval-gate/SKILL.md`), 2-5 steps, all listed steps exist, are contiguous and in plan order, and the plan is not a change-assurance plan. The human approves the batch together with the plan revision (the approval digest covers it). Execution stays sequential and one agent: each step keeps its own preflight, check, validated report and `wf step finish`; the first FAIL/BLOCKED stops the batch (feedback loop applies); never start a further step above 50% context. A batch is not the multi-agent extension below.

## Approval

The human approves the plan revision including the independence declaration. The risk level (`skills/approval-gate/SKILL.md`) is computed on the whole plan.

Simultaneous execution of independent steps is not part of this guide: it exists only as the opt-in extension `skills/multi-agent-scalability/SKILL.md`, with explicit user authorization.

## Example (neutral)

```json
"steps": [
  {"id": "step-1", "action": "Create module A", "paths": ["a/"], "depends_on": [], "acceptance_refs": ["AC-1"], "verification": {"kind": "command", "instruction": "<check A>", "expected_result": "<result A>"}},
  {"id": "step-2", "action": "Create module B", "paths": ["b/"], "depends_on": [], "acceptance_refs": ["AC-2"], "verification": {"kind": "command", "instruction": "<check B>", "expected_result": "<result B>"}},
  {"id": "step-3", "action": "Add a check covering A and B", "paths": ["checks/"], "depends_on": ["step-1", "step-2"], "acceptance_refs": ["AC-3"], "verification": {"kind": "command", "instruction": "<check A+B>", "expected_result": "<result>"}}
]
```

`decision_record`: `Independent: step-1, step-2 — disjoint paths a/ and b/, separate checks.`

Wrong: independence declared for steps with overlapping paths; more than 3 steps; a step declared independent of its own dependency.

## Failure of an independent step

Follows `skills/feedback-loop/SKILL.md`. The other independent steps are unaffected unless the revision changes shared paths, in which case the revision chains them with `depends_on`.

## Done when

Every step's order is fixed by `depends_on`; each independence declaration satisfies rule 5 and the limits; the human-readable plan agrees with the JSON; a human approved the revision.
