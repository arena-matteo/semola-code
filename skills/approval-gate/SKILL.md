---
name: approval-gate
description: Deterministic risk classification of a plan and the evidence a human approver must record before the Executor runs. Approval is always human and attached to the exact plan revision.
---

# Approval Gate

The gate decides **how much review evidence** a plan needs. It never approves anything by itself: only a human can approve, and only the exact plan revision they reviewed (`skills/agent-workflow/SKILL.md`). There is no automatic approval at any risk level.

## Risk level (computed, not chosen)

Take the highest level whose trigger matches any step or the plan scope. If a trigger is uncertain, treat it as matched.

| Level | Triggers (any) |
| --- | --- |
| HIGH | Changes to production or shared data stores; deployment/release steps; authentication, authorization, secrets, or security configuration; destructive or irreversible operations; paths outside the project; more than 10 files; scope authorized only through an exception |
| MEDIUM | 2–10 files; configuration or build changes; schema/format migrations; new dependencies; public interface changes; a change-assurance plan (`change-record` indexed) |
| LOW | Everything else (one or few files, no trigger above) |

A plan that matches a BLOCK condition is not approvable: a secret or sensitive value in an artifact, a step path outside `scope.allowed_paths`, a step without a deterministic check, or a HIGH plan whose `decision_record` lacks a rollback description. Fix the plan; do not waive it.

## Required evidence by level

| Level | Reviewer(s) | Checklist the approver confirms |
| --- | --- | --- |
| LOW | 1 human | Scope, checks, and criteria coverage read |
| MEDIUM | 1 human | LOW items + risks, dependencies, rollback where relevant, blast radius |
| HIGH | Every approver listed under "approvers" in the project context file; if none is listed, 1 human who explicitly acknowledges each HIGH trigger | MEDIUM items + each HIGH trigger acknowledged + rollback described in the plan |

Record in `approval.evidence` (a single object) `source_ref`, `statement`, and `approved_revision` (schema 2.0 also `approved_sha256` and `approved_by`, written by `wf approve`). When several approvers are required, the statement lists each approver and what they confirmed; the Executor preflight proceeds only when all are named.

## Independent review by level

The level also decides whether the plan needs a review step (`skills/independent-review/SKILL.md`): LOW optional; MEDIUM by default, left out only with a reason in `payload.summary`; HIGH always. A HIGH plan without it goes back to the Planner, and the approver of a MEDIUM plan without it confirms the reason. Plans approved before method 2.1.0 are not affected. A plan that promotes work to a higher environment lists `check_review.py pending` among its checks, with `match` `{"exit_code": 0}`.

## Process

1. Planner produces the pending plan revision and lists the computed risk level with the matched triggers in the human-readable plan and in `payload.risk` (2.0).
2. Human reviews against the checklist for that level.
3. Human approves (or requests changes → new pending revision).
4. Schema 2.0: the human runs `wf approve <draft>`, which shows the plan, asks for confirmation and writes `plan.r<N>.approved.json` with the real evidence and the digest of the approved content (any later edit of the plan invalidates it). Legacy schema 1.0: the Planner creates the snapshot with the real evidence after the human's explicit statement.
5. Executor runs `wf step start` (or `validate_handoff.py --check-files --require-approved-plan`) and independently verifies the evidence.

Any substantive plan change resets approval and the risk level is recomputed.

## Done when

The risk level and its triggers are written in the plan; the evidence required for that level is recorded on the exact revision; no step ran before that.
