---
name: feedback-loop
description: Deterministic handling of a plan step that FAILED its check: correction cycles, replan as a new human-approved revision, and fixed escalation. Not for new requirements on delivered work (use change-assurance).
---

# Feedback Loop — Failed Step Handling

Scope: a step of an approved plan whose check fails. A new requirement, fix, or evolution of work that already passed is not a failed step: use `skills/change-assurance/SKILL.md`.

Nothing in this skill is automatic. The Executor never invokes the Planner, the Planner never approves its own plan, and every replan is a new **pending** plan revision approved by a human (see `skills/agent-workflow/SKILL.md`).

## Fixed procedure

| Stage | Actor | Rule |
| --- | --- | --- |
| 1. Correct | Executor | Up to 5 correction cycles, each based on actual output, each re-running the same check. |
| 2. Stop | Executor | After cycle 5 fails, or earlier when evidence is insufficient or the next action is speculative: report `FAIL` or `BLOCKED` with the Failure Report. Dependent steps stay blocked. |
| 3. Decide | Human | Chooses exactly one outcome from the table below and states it. |
| 4. Replan | Planner | Only for outcomes R1/R2: new plan revision (higher number, approval pending), completed steps untouched, criterion IDs preserved. |
| 5. Approve | Human | Approves the exact revision; the Executor preflight runs again. |

## Outcome table (decided at step 3)

| Code | Condition | Outcome |
| --- | --- | --- |
| R1 | Root cause identified from evidence; fix stays inside the step's paths and criteria | Replan revision that modifies the step's action/check; same scope |
| R2 | Fix needs new paths, tools, or dependencies | Replan revision, only after the human authorizes the scope change in writing; recorded in constraints |
| R3 | Blocking external dependency (service, data, access) | Stay BLOCKED; record the blocker and the check that would unblock it |
| R4 | Root cause not identified | Stay BLOCKED; list the missing evidence and the next diagnostic check; no replan |
| R5 | Security, safety, or compliance violation | Stop; rollback per the plan's rollback procedure; human decides |
| R6 | Human declines further attempts | Stop; rollback per plan if declared; close as FAIL |

## Limits

- At most **2 replan revisions per step**. The third failure of the same step is always R3, R4, R5, or R6, never another replan.
- A replan must differ from the failed approach with cited evidence; repeating the same action is forbidden.
- Rollback: if the plan's `decision_record` describes a rollback for the step, the human decides whether to run it; the Executor runs it only when a step or an approved revision names it.
- Record each outcome as an event (`skills/audit-logging/SKILL.md`) when audit logging is in use. Every report records `correction_cycles` (schema 2.0), so retries per step are visible with `wf status`.

## Failure Report (Executor output)

Objective, correction cycles used (N/5), last error (verbatim), changes attempted, root-cause hypothesis marked `[ASSUMPTION]` unless proven, recommended outcome code.

## Done when

The failed step has one recorded outcome code; any replan is a pending revision approved by a human; no step beyond the failed one ran meanwhile.
