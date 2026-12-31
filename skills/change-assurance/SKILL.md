---
name: change-assurance
description: Handle a fix, change request (CR), or evolution discovered after something was already prompted, planned, or implemented. Provides impact analysis, replanning with a deterministic insertion point, a non-regression safety net, and a machine-recomputed quality certificate. Use whenever a new change must be integrated into an existing task or plan.
---

# Change Assurance

A repeatable method to integrate a late change into already planned or delivered work without breaking it, and to prove it. It is domain-agnostic: "code", "tests" and "suite" mean any artifact, any deterministic check, and any set of checks (unit tests, linters, schema validations, link checks, data comparisons, build gates).

## When it applies

Trigger: during testing, review, or use, something delivered needs a change to what was prompted/planned/implemented.

| Kind | Meaning |
| --- | --- |
| `fix` | Delivered behavior deviates from the approved criteria. |
| `change_request` | Approved behavior must change. |
| `evolution` | A whole new activity is added to the roadmap. |

Not covered: a question (answer it), or work outside any existing task (use the normal path). A change that is only logged for later changes no plan: record it in a backlog and apply this method when it is scheduled.

## Method (C0-C6)

| Phase | Owner | Output |
| --- | --- | --- |
| C0 Intake | Promptizer | Brief marked as a change: kind, trigger, observed vs expected, reference to the existing task slug and approved plan revision |
| C1 Prompt | Prompter | Prompt with change criteria, non-regression criteria, and a DONE WHEN that includes the certificate verdict |
| C2 Impact analysis | Planner | `impact` section of the change record |
| C3 Replan | Planner | New plan revision + `replan` and `insertion` sections |
| C4 Safety net | Planner designs, Executor runs | Baseline run, pin tests, post run |
| C5 Execute | Executor | One step per invocation, reports as usual |
| C6 Certify | Executor | `change-certificate.rN.json` from `certify_change.py` |

The usual rules still hold: manual handoffs, human approval of the exact plan revision, one step per Executor invocation. Nothing here lets an agent approve itself.

Conventions that remove ambiguity:

- **Change brief encoding.** Schema 2.0 carries the change in the structured `payload.change {kind, baseline_plan {path, revision}, trigger}` of the brief and the prompt; both also start `payload.summary` / `implementation_prompt` with `CHANGE kind=<fix|change_request|evolution> task=<slug> baseline_plan=<path> rev=<N>` for human readers, then trigger and observed vs expected. A schema-1.0 brief has only `payload.summary`, so that first line carries the change. Index the baseline plan and its reports in `artifacts`.
- **Sequential only.** The change path runs one step at a time, chained by `depends_on`. Do not declare independent steps among pin/baseline/change/verify/post/certify steps, and do not use sub-agents or auto-replans (see the precedence rule in `skills/agent-workflow/SKILL.md`).
- **Proportionality.** The path is mandatory for every change to delivered work, but its size scales: a small isolated change needs only `baseline`, `change`, `post`, `certify`, with the suite being the single narrow check. Omit `pin` and `verify` only when no affected path lacks a check and no completed step is reopened.
- **Revisioned records.** For a change, write THINK/PLAN files with the revision suffix (`THINK.r<N>.md`, `PLAN.r<N>.md`) so earlier ones are never overwritten.
- **Step paths.** Each `baseline`, `post`, and `certify` step lists its run file or certificate path (inside `change/`) in its own paths, so the Executor's "only files named in the step" rule holds.

### C2 Impact analysis

Record in `impact`: `affected_paths` (workspace-relative files/prefixes the change will touch), `expected_collateral` (tests, docs, configs that will legitimately change), `invariants` (behavior that must not change), and which completed steps own the affected paths. Completed steps that touch `affected_paths` are *reopened*. Use real evidence (reads, searches), never guesses; mark assumptions `[ASSUMPTION]`.

### C3 Replan and insertion point

Baseline = the last approved plan plus its PASS reports. Produce a new revision (higher number; approval resets to pending). Rules:

1. Never delete or reorder completed steps. A completed step affected by the change is *reopened* and re-verified by a new `verify` step (see C5), not rewritten.
2. Preserve criterion IDs. New criteria use `CRn` (the change) and `REGn` (non-regression). A criterion may only disappear via `dropped_criteria` with a reason.
3. Declare every plan difference in `replan` (`added`, `removed`, `modified`, `reordered`, `reopened`) with a reason. The certifier recomputes the real diff and rejects any mismatch. `wf replan <baseline plan> <new plan>` prints the skeleton of the real diff; add the reasons and the roles of the added steps.
4. Choose the insertion `policy` with this table:

| Policy | Use when | Checked rule |
| --- | --- | --- |
| `immediate` | The change blocks later steps or fixes a completed step | Added steps precede every still-pending baseline step |
| `before_dependents` | The change touches the scope of pending steps | Added steps precede `anchor_step` (first dependent pending step) |
| `next_milestone` | Independent of pending work, but touches a finished milestone | Added steps follow `anchor_step` (last step of the current milestone) |
| `new_milestone` | Evolution: a whole new activity | Added steps follow every baseline step |

5. Index the change record in the plan `artifacts`, keep every step path inside `scope.allowed_paths`, and extend the scope only with explicit human authorization.

### C4 Non-regression safety net

Layers, from cheapest to broadest. Use all that apply; justify any omission.

| Layer | What | Enforced by the certifier |
| --- | --- | --- |
| R0 Baseline | Run the full agreed suite before changing anything; it must be green or its failures declared in `known_failures` | G6 |
| R1 Characterization | If an affected path has no check, add checks that pin current behavior and pass on unchanged code (role `pin`, before the baseline) | G7 |
| R2 Targeted | Checks for the changed area and its direct dependents | step checks |
| R3 Contract | Interfaces, schemas, public signatures, data formats listed in `invariants` | step checks |
| R4 Full regression | Same suite, same command, after the change; compare check by check with the baseline | G6 |
| R5 Re-verification | Re-run the verification of reopened completed steps | G5 |

If the baseline run is not green and its failures are not in `known_failures`, the Executor reports BLOCKED and changes nothing; the Planner then issues a new revision that declares them (human-approved) or adds a fix step first. A baseline step never repairs product code.

If no suite exists and none can be added, declare `coverage_waivers` with a reason: the verdict can then be at best `CERTIFIED_WITH_RESERVATIONS`.

A run file (`change/runs/baseline.rN.json`, `post.rN.json`) is written by the Executor from real command output, never reconstructed (`wf run-suite --junit|--trx FILE ...` converts the suite's own JUnit/TRX report into this format, refuses duplicate check IDs and records `workspace_ref` from git):

```json
{"phase": "baseline", "suite_id": "unit", "command": "<test command>",
 "executed_at": "2026-01-02T10:00:00Z", "workspace_ref": "commit or tree digest",
 "tests": [{"id": "tests/orders/test_totals.py::test_total", "status": "PASS"}]}
```

`status` is `PASS`, `FAIL`, or `SKIP`. Check IDs must be stable between runs.

### C5 Plan step template

Roles are declared on the added steps in `replan[].role`:

| Order | Role | Step |
| --- | --- | --- |
| 1 | `pin` (optional) | Add characterization checks; they must pass on unchanged code |
| 2 | `baseline` | Run the suite, write `baseline` run file; no product change |
| 3 | `change` (1..n) | Apply the change in atomic steps, each with its narrow check |
| 4 | `verify` | Re-verify each reopened completed step; declared in `reverification` as `{step_id, by_step}`; its `acceptance_refs` must include the reopened step's criteria |
| 5 | `post` | Run the same suite, write `post` run file |
| 6 | `certify` | Run `certify_change.py` (excluded from its own certificate) |

Every added step carries criteria (`CRn`, `REGn`) so the existing validator's coverage rule still holds.

A change plan is at least MEDIUM risk, so it has a review step by default (`skills/independent-review/SKILL.md`): an added step with the role `change`, after the other `change` steps and before `verify` and `post`, so that its corrections are re-verified too. It uses the review folder of the task: list `WORKFLOW_HANDOFFS/<slug>/review` in `impact.expected_collateral`. A small isolated change may leave it out with a reason in `payload.summary`.

### C6 Certificate

Executor, after the `post` step passes, from the workspace root:

```text
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/<slug>/change/change-record.r<N>.json --write
```

Run it first **without** `--write` as a dry run and fix any evidence problem that does not need a record change. Use `--write` once, for the final result: the certifier refuses to overwrite an existing certificate. A `NOT_CERTIFIED` outcome that requires editing the record or the plan is never patched in place: the Planner issues a new revision `r<N+1>` with a new record (its baseline is the last approved plan and its PASS reports), the human approves it, and the cycle repeats. `CERTIFIED_WITH_RESERVATIONS` is reported to the human with every waiver, known failure, and removal; the work counts as done only after the human explicitly accepts it. Only `CERTIFIED` closes the change without that acceptance.

Only Python >= 3.9 is needed (standard library). The certifier never executes commands and recomputes every verdict from persisted files; the record cannot declare a gate as passed. It writes `change-certificate.r<N>.json` (inputs with SHA-256, per-gate details, verdict).

| Gate | Verifies |
| --- | --- |
| G1 | Record is complete: kind, trigger, impact, insertion, regression, change criteria, rollback |
| G2 | Same task, higher revision, human approval of the new revision, record indexed in the plan, `contingencies` of a 1.1 record or `Contingencies:` statement in the decision record (the indexed artifact named by `decision_record`, or the field text), baseline digest if given |
| G3 | Declared replan equals the recomputed diff; no completed step reordered; no silent criterion loss; insertion policy respected |
| G4 | Roles and order (pin < baseline < change < post); every non-carried step has a PASS report on the new plan; baseline taken before and post after the change. A carried step is one completed (PASS) and unchanged: its latest report against the baseline plan decides; without one, its latest report against the newest earlier approved revision that defines it identically (listed as `earlier_plan` in the certificate inputs) |
| G5 | Completed steps touching the impacted scope are declared reopened and re-verified after the change |
| G6 | Same suite and command; baseline green; no check PASS before and not PASS after (unless declared in `allowed_removals`); no new failure |
| G7 | Every affected path is covered by a pre-change check that passes before and after, or has an explicit waiver |
| G8 | No changed path outside `affected_paths`, `expected_collateral`, and the change folder |

Verdicts: `NOT_CERTIFIED` (any gate FAIL, exit 1), `CERTIFIED_WITH_RESERVATIONS` (all pass but waivers, known failures, removals, an empty suite, or declared criterion drops exist, exit 0), `CERTIFIED` (exit 0). Missing, malformed or unreadable input is BLOCKED (exit 2). The certificate attests structure, traceability and the evidence supplied; it does not authenticate the human approval or prove that the supplied runs are truthful. Spot-check the run files against real command output.

## Case catalogue (fixed responses)

Every situation below has one predetermined response and owner. The Planner states in the decision-record artifact (THINK file) that the plan's `payload.decision_record` names by artifact ID, exactly: `Contingencies: K1..K12 apply as written in change-assurance`, or `Contingencies: K1..K12 with deviations: <list>` (deviations approved by the human before execution). A record with `record_version` "1.1" may state the same in the structured field `contingencies` (`{"mode": "as_written"}` or `{"mode": "deviations", "deviations": [...]}`), which the certifier prefers over the text statement. Nobody improvises a response during execution. The certifier reads that indexed file (a literal statement in the field itself is also accepted) and enforces the statement in gate G2 (absent or unreadable → FAIL; with deviations → reservation); the content of the deviations is judged by the human approver.

| ID | Situation | Fixed response | Owner |
| --- | --- | --- | --- |
| K1 | Baseline run is red (existing failures) | Stop before `change`. List failures as `known_failures` only if the human accepts them in writing; otherwise a new revision first fixes or isolates the red checks. Verdict can be at best `CERTIFIED_WITH_RESERVATIONS` | Human decides, Planner revises |
| K2 | No suite exists for an affected path | Add a pin step creating the check before `baseline`; if impossible, declare `coverage_waivers` with a reason (reservations apply) | Planner |
| K3 | `change` step fails its check | Handle with `skills/feedback-loop/SKILL.md` (a failed step, not a new change) | Executor, then human |
| K4 | `post` run shows a regression (G6 FAIL) | `NOT_CERTIFIED`. Human chooses: new revision `r<N+1>` that fixes it, or rollback as described in the record. No in-place patching | Human |
| K5 | Verdict `NOT_CERTIFIED` for any other gate | New revision `r<N+1>` with a new record; the cycle repeats | Planner |
| K6 | Verdict `CERTIFIED_WITH_RESERVATIONS` | Report every waiver, known failure and removal; the change is done only after the human's explicit written acceptance | Human |
| K7 | Verdict `BLOCKED` (missing input) | Supply the missing file or run; never alter the record to bypass it; re-run the dry run | Executor |
| K8 | The change needs paths outside `scope.allowed_paths` | Stop; new revision only after the human authorizes the scope extension in writing (recorded in `scope.constraints`) | Human |
| K9 | The approved plan must change during execution | Stop at the current step boundary; new pending revision; completed steps untouched; a human approves; preflight again | Planner, human |
| K10 | Request to drop or weaken a criterion | Only through `dropped_criteria` with a reason and human approval; the verdict becomes at best `CERTIFIED_WITH_RESERVATIONS` | Human |
| K11 | A new change request arrives while a change is open | Record it in a backlog; start a new change only after the open one is closed or abandoned by the human | Human |
| K12 | Rollback is chosen | Execute the record's `rollback` as plan steps in a new approved revision; the closed change is `abandoned` and is not certified | Human, Planner |

Any situation not in this table is a planning defect: stop, record it as a blocking unknown, and let the human extend the catalogue in a new plan revision before proceeding.

## Change record

Authored by the Planner (`create_file`) as `WORKFLOW_HANDOFFS/<slug>/change/change-record.r<N>.json`, with the revision equal to the new plan revision. See [change-record.example.json](./change-record.example.json) for every field. Required: `record_version` ("1.0" or "1.1"), `change_id`, `task_id`, `kind`, `trigger{source,description}`, `baseline_plan{path,revision[,sha256]}`, `new_plan{path,revision}`, `impact`, `insertion{policy,anchor_step,rationale}`, `replan[]`, `regression{suite_id,command,baseline_run,post_run}`, `change_criteria[]`, `rollback`. Optional: `reverification[]`, `dropped_criteria[]`, `contingencies` (structured statement, see the case catalogue), and under `regression`: `coverage_map[]`, `coverage_waivers[]`, `known_failures[]`, `allowed_removals[]`.

Each revision of the change is a new file; never overwrite one that a plan already indexes. The plan JSON schema is unchanged: the record travels as an indexed artifact and the Executor reads it through the plan.

## Repeatability test

The method itself is tested: `python skills/change-assurance/test_certify_change.py` builds a synthetic task and checks that a clean change is certified and that each defect class (regression, removed check, undeclared replan, dropped criterion, wrong insertion, missing re-verification, bad ordering, blast-radius drift, missing coverage, unapproved or missing plan, dirty baseline) is caught. Run it after changing the certifier.
