# Operations Guide — Decision Trees and Reference

**Use this guide to answer: "What should I do in this situation?"** Every branch has one fixed answer; if a situation is not covered, stop and record it as a blocking unknown for the human.

---

## Decision 1: What Type of Task Is This?

```
START: "I have something to do..."
  │
  ├─→ Is it a yes/no or factual question?
  │   YES → QUESTION: do NOT use the workflow; answer directly (or use the MCP Agent for external evidence)
  │   NO ↓
  │
  ├─→ Can you describe it in 1 sentence with 1 file affected?
  │   YES → SMALL_CHANGE: Promptizer → Prompter → 1-step Plan → Executor
  │   NO ↓
  │
  └─→ Ambiguous, multi-file, or affects multiple components?
      YES → SUBSTANTIAL: full workflow with THINK/PLAN artifacts

Special case — independent of the class above:
  Does it change something already prompted, planned, or implemented
  (a fix, change request, or evolution found while testing)?
  YES → Change Control Path: same task slug, new plan revision, regression
        baseline/post runs, quality certificate (see Decision 11)
```

**Output:** Task class + workflow path.

---

## Decision 2: How Do I Order Steps?

Order exists only through `depends_on`. Apply the table in [orchestration-guide](./skills/orchestration-guide/SKILL.md) top to bottom; first match wins:

```
< 4 steps, or any doubt             → chain with depends_on
B needs or changes A's output       → B depends_on A
paths or shared state overlap       → chain with depends_on
a step lacks its own check          → chain until it has one
none of the above                   → may be declared independent (≤ 3 steps) in decision_record
```

Each step is still a separate, human-launched Executor invocation, with two opt-in exceptions: a LOW-risk **batch** (`payload.execution`, 2-5 contiguous steps, sequential, approved with the plan, validator-enforced) and the [multi-agent-scalability](./skills/multi-agent-scalability/SKILL.md) extension (explicit user authorization recorded in the plan). Neither is ever used in the change path, which also never declares independent steps.

**Output:** `depends_on` structure + optional `Independent:` note in `decision_record` + optional `payload.execution` batch.

---

## Decision 3: Which Check Does an Acceptance Criterion Get?

```
START: Defining acceptance_criteria[i].verification
  │
  ├─→ A deterministic command can verify it (test, linter, validator, HTTP call, query, diff, build)?
  │   YES → kind: command
  │         instruction: the exact command
  │         expected_result: a specific observable result (exit code, count, string)
  │   NO ↓
  │
  └─→ kind: observation
      Provide an exact checklist; last resort, explain why no command can verify it
```

Expected results must be specific: BAD "checks pass"; GOOD "`<N>` checks passed, 0 failed". See [acceptance-criteria-checks](./skills/acceptance-criteria-checks/SKILL.md).

**Output:** `verification {kind, instruction, expected_result}` per criterion.

---

## Decision 4: When Do I Write a Handoff Summary?

Use the canonical table in [context-budget-tracking](./skills/context-budget-tracking/SKILL.md):

| Used context | Action |
| --- | --- |
| below 50% | Proceed |
| 50% to below 60% | Finish the current deliverable, write `HANDOFF.md`, stop |
| 60% or more | Stop; resume in a fresh session |

Optional state checkpoint: `python skills/agent-workflow/workflow_state.py <task> checkpoint <name> <description> [files...]`.

**Output:** `HANDOFF.md` (and `WORKFLOW_STATUS.md` when the state tracker is used).

---

## Decision 5: A Step's Check Fails. What Now?

```
Check = FAIL
  ├─→ cycle 1–5: correct from the actual error, rerun the same check
  └─→ still FAIL after cycle 5 (or evidence insufficient) → STOP
        Executor reports FAIL/BLOCKED with a Failure Report. Nothing else runs.
        Human picks exactly one outcome R1–R6 (table in feedback-loop):
          R1 same-scope fix → new pending plan revision
          R2 scope extension (written authorization) → new pending plan revision
          R3 external blocker → BLOCKED
          R4 cause unknown → BLOCKED + diagnostic check
          R5 security/safety → stop, rollback per plan
          R6 human declines → stop
        At most 2 replan revisions per step.
```

**Output:** Report status (PASS/FAIL/BLOCKED), evidence, recorded outcome code. Details: [feedback-loop](./skills/feedback-loop/SKILL.md).

---

## Decision 6: Plan Validation Checklist

```
Before handoff to the Executor:

□ Every acceptance criterion is covered by at least one step?
□ Each step has at least one acceptance_ref and exactly one verification?
□ All depends_on references exist; no cycles?
□ Check commands are copy-pasteable in the target environment?
□ Expected results are specific, not vague?
□ Every step path lies inside scope.allowed_paths?
□ Rollback described in decision_record (mandatory for HIGH risk)?
□ Any independence declaration satisfies the orchestration-guide rule?
□ Risk level computed and its triggers listed (approval-gate) and recorded in `payload.risk`?
□ A batch (`payload.execution`) only for LOW risk, 2-5 contiguous steps, never in the change path?
□ Steps atomic, one concern each?
□ Change to delivered work? Record indexed, baseline < change < post order,
  reopened steps re-verified, completed steps untouched, Contingencies K1..K12
  stated (Decision 11)?

All checked → ready for human approval. Any unchecked → revise and re-validate.
```

**Output:** `Validation PASS` or the list of corrections.

---

## Decision 7: When to Use the MCP Agent?

```
"I need external information..."
  ├─→ Needed to decide the plan?  YES → stop; the user invokes the MCP Agent with a bounded request,
  │                                      reviews the evidence, then resumes
  ├─→ Plan already approved and executing?  YES → stop; log a blocker; the user invokes the MCP Agent; resume after
  └─→ Otherwise: not needed now
```

Rules: user-initiated only; returns evidence only; makes no decisions; does not modify local files or invoke other agents.

---

## Decision 8: When Do I Change Agent Instructions?

```
"Agent behavior is wrong..."
  ├─→ One-off edge case?            YES → handle manually; do not change instructions
  ├─→ Seen in fewer than 3 tasks?   YES → observe more
  └─→ Seen in ≥3 tasks:
        1. Edit the role file under agents/
        2. Test with a simple task (backward compatibility)
        3. Add a CHANGELOG.md entry
        4. Tell the team about the new behavior
```

**Output:** Updated agent file + changelog entry.

---

## Decision 9: Context Is High — What To Do?

Apply Decision 4's table. Between 50% and 60%: finish the current deliverable, write `HANDOFF.md`, stop. At 60% or more: stop immediately. Reduce usage only through [context-efficiency](./skills/context-efficiency/SKILL.md) techniques (excerpts, quiet output with error lines kept, references by artifact ID).

---

## Decision 10: Who Approves What?

```
Handoff produced.
  ├─→ Brief (Promptizer → Prompter)  → read by the human; no recorded approval needed
  ├─→ Prompt (Prompter → Planner)    → human reviews objective, constraints, measurable criteria; records approval
  ├─→ Plan (Planner → Executor)      → human MUST approve the exact revision before execution (2.0: `wf approve`,
  │                                     bound to the plan content);
  │                                     evidence required depends on the computed risk level (approval-gate)
  └─→ Report (Executor → User)       → no approval; evidence the human reads and accepts or rejects
```

**Golden Rule:** nothing executes before a human approves the exact plan revision; no automatic approval at any risk level.

---

## Decision 11: A Change Arrives on Delivered Work

```
Testing or review shows something delivered must change.

START: "What is it?"
  ├─→ Delivered behavior contradicts the approved criteria?  → kind: fix
  ├─→ Approved behavior must change?                         → kind: change_request
  ├─→ A whole new activity must be added?                    → kind: evolution
  └─→ Only noted for later?  → backlog; no plan change, no certificate yet

Where does it go in the plan? (insertion policy)
  ├─→ Blocks later steps, or fixes a completed step     → immediate
  ├─→ Touches the scope of pending steps                → before_dependents (anchor: first dependent step)
  ├─→ Independent, but touches a finished milestone     → next_milestone (anchor: last step of the milestone)
  └─→ New activity                                      → new_milestone

Safety net: baseline run → pin tests when an impacted path has no check → change
→ re-verify reopened steps → same suite after.

Every other situation (red baseline, regression, scope extension, rollback, second
change arriving, ...) has a fixed response in the case catalogue K1–K12.

Finish: python skills/change-assurance/certify_change.py <change-record>   (dry run; --write once, for the final result)
  ├─→ CERTIFIED                     → done
  ├─→ CERTIFIED_WITH_RESERVATIONS   → done only after the human accepts every reservation
  └─→ NOT_CERTIFIED                 → not done; new plan revision + new record
```

**Output:** change kind, insertion policy, contingencies, certificate verdict. Full method: [change-assurance skill](./skills/change-assurance/SKILL.md).

---

## Decision 12: Adopt the Method or Upgrade It?

```
START: "I have a project and want to work with the method"
  ├─→ No method files in the project yet?
  │     ADOPT: wf detect → wf adopt (dry-run) → review → wf adopt --apply
  │            → complete project-context.md → wf doctor        (ADOPTION_GUIDE.md)
  ├─→ The method is installed, at any older version?
  │     UPGRADE: wf detect → wf upgrade (dry-run) → review → wf upgrade --apply
  │              → resolve every <name>.new → wf doctor        (UPGRADE_GUIDE.md)
  ├─→ A feature is half-built outside the method?
  │     wf adopt-task <slug> --base <git ref>; the Promptizer plans only the remaining work from the evidence pack
  └─→ Something went wrong?
        wf rollback (restores the state before the last operation)
```

Applying, rolling back and uninstalling are human-only operations; agents may run the dry-runs and the read-only commands (`skills/adoption-upgrade/SKILL.md`). Project code and `WORKFLOW_HANDOFFS/` are never modified by them.

---

## Done When

- You can classify any task and pick the path (normal, failed step, change)
- You order steps only through `depends_on` and the orchestration rule
- Every criterion has a deterministic check
- You know the single context threshold table
- A failed step ends in exactly one outcome code
- You know who approves what, and that approval is always human
- A late fix, CR, or evolution ends with a certificate verdict
- You can bring the method into an existing project, or upgrade an older installation, without touching project code or in-flight artifacts
