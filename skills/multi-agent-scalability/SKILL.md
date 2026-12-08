---
name: multi-agent-scalability
description: Optional, opt-in extension. Run independent steps of an approved plan through several Executor sub-agents at once, with partial merge and deferred completion. Active only with explicit written user authorization; never in the change-assurance path.
---

# Multi-Agent Scalability (opt-in extension)

Default model: one step per human-launched Executor invocation (an approved LOW-risk `payload.execution` batch is sequential, single-agent, and not this extension). This skill is an exception that exists only when the user authorizes it in writing. Without that authorization, ignore this skill.

## Activation (all must hold, else use sequential execution)

1. The user's explicit statement is recorded in the plan's `scope.constraints` and `approval.evidence`: `Multi-agent authorized: max <N> sub-agents, steps <ids>`. N is at most 3.
2. The steps satisfy the independence rule of `skills/orchestration-guide/SKILL.md` (disjoint `paths`, no shared state, each with its own check) and the independence is declared in `decision_record`.
3. The plan revision, including this authorization, is approved by a human; the risk level is computed on the whole plan (`skills/approval-gate/SKILL.md`).
4. The plan is not a change-assurance plan (no change record). The change path is always sequential.

## Roles and limits

- **Launcher:** the human-started Executor session. It starts at most N sub-agents, one per authorized step, each given: the approved plan path and revision, its single step ID, and nothing else.
- **Sub-agent:** an Executor limited to one step; it follows `agents/executor.agent.md` in full (preflight, scope, 5 correction cycles, one report). It never starts another agent.
- No launcher or sub-agent approves, edits the plan, or replans. Nothing is automatic beyond the authorized launch.

## Procedure

**Before**
- [ ] Authorization and independence checks pass; preflight (`validate_handoff.py --check-files --require-approved-plan`) passes for the approved revision.
- [ ] Each sub-agent has a distinct report path `report.<step-id>.r<N>.json`.
- [ ] Launcher context is below 50% (`skills/context-budget-tracking/SKILL.md`); otherwise run sequentially.

**During**
- Each sub-agent works only inside its step `paths`. A write outside them, or into another sub-agent's paths, makes that step `BLOCKED`.
- No sub-agent reads another's unfinished output.

**After (merge gate, per step, independently)**
A step is accepted only if: its report validates against the plan and digest; status is `PASS` for every criterion; `changed_paths` are inside the step `paths`; the check was actually run. Otherwise it is not accepted.

## Partial merge

Accepted steps are kept even if sibling steps fail. Dependents of a failed or deferred step stay blocked (cascade-stop); dependents whose every dependency is accepted may proceed. Never discard an accepted step because another failed.

## Deferred completion

A `FAIL` or `BLOCKED` step is **deferred**, never retried automatically:
- It keeps its report (with the Failure Report) and is marked deferred in `WORKFLOW_STATUS.md` or the audit log.
- The human chooses among outcomes R1–R6 of `skills/feedback-loop/SKILL.md`; a replan is a new pending revision, approved by a human, touching only the deferred step.
- A deferred step does not block independent steps. The task is complete only when every step is accepted or the human closes it explicitly listing the deferrals.
- Maximum 2 replan revisions per step; a third failure ends in R3–R6.

## Fixed cases

| Situation | Response |
| --- | --- |
| Authorization missing, ambiguous, or N exceeded | Sequential execution |
| Two steps touch the same path | Both `BLOCKED`; human decides a chained order in a new revision |
| One sub-agent fails | Partial merge of the others; failed step deferred |
| All sub-agents fail | Stop; human picks R1–R6 per step |
| Context at 50% or more | Do not launch; finish accepted work, write `HANDOFF.md` |
| A report fails the merge gate | Treat as `FAIL`; deferred |
| User revokes authorization | Launch nothing new; running steps complete or are reported `BLOCKED`; continue sequentially |

## Record

With audit logging, log launch, per-step acceptance, deferral and final merge (`skills/audit-logging/SKILL.md`). Metrics are descriptive only (accepted/deferred steps, elapsed time); no speedup is claimed without measurement.

## Done when

Every authorized step is accepted or deferred with a recorded outcome code; accepted steps passed the merge gate; no sub-agent exceeded its step; every replan was approved by a human.
