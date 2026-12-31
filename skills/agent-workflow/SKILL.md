---
name: agent-workflow
description: Coordinate Promptizer, Prompter, Planner, Executor, and optional MCP research through explicit human-mediated handoffs. Use for task intake, prompt construction, decomposition, or implementation.
---

# Agent Workflow (core)

## Architecture

`Promptizer -> Prompter -> Planner -> Executor` is the default path. Promptizer and Prompter are distinct: intake/classification comes first; technical prompt authoring comes second. The user controls every handoff. MCP Agent is an optional external-data broker, not an implementation stage and not an automatic sub-agent.

## Choose the Smallest Workflow

- Every request gets a concise classification: question/analysis, simple bounded change, or substantial/ambiguous/multi-operation work.
- Questions that need no file change should not be routed through an implementation chain.
- Simple, well-specified work gets one prompt and a one-step plan. Do not create Think/Plan files or multiple prompts just to follow a template.
- Substantial, ambiguous, cross-component, or multi-operation work uses separate THINK, PLAN, and CODE artifacts. Add one independently verifiable sub-DONE-WHEN per operation.
- Model preference per role may be set in the agent frontmatter (`model`); otherwise use the model-selection skill only to recommend a category or Auto. The user keeps the final choice in their tool.

## Handoff Contracts

1. **Promptizer -> Prompter:** a `Task Brief` with intent, task class, known target/context, constraints, unknowns, expected evidence, and authorized scope. Ask at most one focused question if a missing detail blocks a correct prompt. Do not draft the technical prompt or plan.
2. **Prompter -> Planner:** a self-contained implementation prompt with objective, relevant context, requirements, assumptions where necessary, acceptance criteria, explicit non-goals, and a checkable DONE WHEN. Do not implement.
3. **Planner -> Executor:** an approved plan. For substantial work, Think records the evidence/options/chosen approach/constraints/blast radius/questions; Plan records scope, dependencies, atomic steps, verification, rollback where relevant, and acceptance coverage. Never treat an AI draft as human approval.
4. **Executor:** implement only the next authorized plan step (or the steps of an approved LOW-risk batch). Read before editing, make a small change, run the narrowest relevant deterministic check, and record PASS, FAIL, or BLOCKED with evidence. Continue only after PASS. At failure, repair from actual output and rerun the same focused check; stop at five correction cycles or sooner if progress is speculative.
5. **MCP Agent:** only when external information is required. Send one bounded request specifying operation, source, desired output, and why it is needed. Return evidence, exact failure, and caveats; never choose implementation or alter local files.

## Independent Review

Work of MEDIUM or HIGH risk is reviewed before it is integrated by someone or something that did not write it: an ordinary plan step, checked by a command (`skills/independent-review/SKILL.md`). From round 3 a defect caused by a correction asks for a different approach; from round 6 the human may defer a pre-existing defect to an issue, and the work is not promoted unless `check_review.py pending` ends with exit code 0.

## Change Control Path

A fix, change request, or evolution of something already prompted, planned, or implemented is a **change**, not a new task: keep the task slug and follow `skills/change-assurance/SKILL.md` (change brief, `CRn`/`REGn` criteria, impact analysis and a new plan revision, baseline/post regression runs, `certify_change.py`). `NOT_CERTIFIED` is never reported as done. Pure questions and isolated changes with no prior delivered work do not need this path.

## Precedence Over Legacy Documents

If another document conflicts with this file, the references it names, the handoff schemas (`handoff.schema.json` for 1.0, `handoff.schema.v2.json` for 2.0) or `validate_handoff.py`, these prevail. Approval is always human and attached to the exact plan revision (2.0: bound to its content by digest); a replanned plan is always a new pending revision. Each step is a separate human-launched Executor invocation, except an explicitly approved LOW-risk batch; no component invokes another. Companion rules: `skills/feedback-loop`, `skills/approval-gate`, `skills/orchestration-guide`, `skills/context-budget-tracking`, `skills/change-assurance`. The only other exception to one-step-per-invocation is the opt-in extension `skills/multi-agent-scalability` (explicit recorded user authorization, never in the change path).

## Where to Read More (load only what your role needs)

| You are / you need | Read |
| --- | --- |
| Promptizer, Prompter or Planner producing an envelope | `references/envelope.md` and `templates/<stage>.template.json` |
| Executor (preflight, step, check, report, batch) | `references/validation.md` |
| Any `wf` command | `references/tooling.md` |
| Optional guard hooks / agent files per harness | `references/hooks.md` |
| Adopt the method in an existing project or upgrade an older version | `skills/adoption-upgrade/SKILL.md` |
| The review step of a plan | `skills/independent-review/SKILL.md` |
| A failed step, a late change, risk and approval, context thresholds | `skills/feedback-loop`, `skills/change-assurance`, `skills/approval-gate`, `skills/context-budget-tracking` |

## Stop and Scope Rules

- Every reasoning or execution cycle ends with a named check and PASS, FAIL, or BLOCKED. A blocker names missing evidence and the next check.
- Completion requires evidence for every acceptance criterion. Never report an unverified hypothesis as a fact or a blocked criterion as complete.
- Do not add files, dependencies, tools, tests, or adjacent cleanup outside authorized scope. Ask the user before widening scope.
- Preserve any frozen or protected paths declared in the project context file (`project-context.md`); use the project's existing regression entrypoints and compare expected artifact schema, paths, coverage, and counters for behavior-preserving work.
- Do not execute destructive changes on shared or production data. Protect credentials and personal or financial identifiers; use masked data in prompts and handoffs.

## Done When

The next role receives a complete, bounded handoff; every planned action has a verification condition; human approvals remain human; and no phase claims success without evidence.
