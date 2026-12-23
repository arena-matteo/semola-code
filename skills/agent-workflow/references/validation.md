# Validation Reference — preflight, steps, reports (Executor)

Read this together with `SKILL.md`. Producer-side envelope rules live in `envelope.md`; CLI commands in `tooling.md`.

## Deterministic validation

The portable validator needs Python >=3.11 and `jsonschema` >=4.23.0 (`requirements.txt`; `wf doctor` checks the environment). These are workflow-validator prerequisites, not a requirement that future applications use Python. Do not install them or add them to another project's application dependencies without authorization. An existing compatible JSON Schema validator may validate structure, but does not replace the reference/dependency checks below. The other `wf` commands need only Python >=3.9 and the standard library.

From the workspace root, after creating a handoff:

```text
python skills/agent-workflow/wf.py validate WORKFLOW_HANDOFFS/<task-slug>/brief.r1.json --check-files
```

Before the Executor edits any implementation file (`wf step start` runs this preflight for you and also checks dependencies and prior reports):

```text
python skills/agent-workflow/wf.py validate WORKFLOW_HANDOFFS/<task-slug>/plan.r1.approved.json --check-files --require-approved-plan
```

`validate_handoff.py` accepts the same arguments when called directly.

- The validator checks JSON Schema (1.0 or 2.0, chosen by `schema_version`), supported version/routing, unique IDs, resolvable internal references, criterion coverage, dependency order, scope prefixes, approval revision, file existence, supplied digests, predecessor identity/task/routing and, for 2.0, strict timestamps, unresolved `<FILL` placeholders, the content-bound approval digest (and equality with the reviewed draft `plan.r<N>.json` when it sits next to the snapshot), batch/risk rules and `evidence_ref` files. It never executes commands stored in JSON and does not authenticate approvals or prove application correctness.
- Exit codes: 0 means the requested checks passed; 1 means invalid input; 2 means a missing/unreadable input or another runtime blocker. Missing Python/jsonschema is BLOCKED, never PASS. Without `--check-files`, filesystem references and digests are not checked. Warnings (legacy schema-1.0 findings: sloppy timestamps, approval not bound to content) go to stderr and do not change the exit code; `--strict` turns them into errors.
- Executor must run the full preflight itself, verify real human approval and the current step, and stop if it is unavailable or unsuccessful. Do not claim that frontmatter, a handoff button, or a hook enforces these gates unless that mechanism is actually installed and verified.
- On later steps, read the same approved plan plus the named report chain. Verify each report against the plan: task, hashed plan artifact, actual step, step-specific scope, criterion coverage, dependency completion, and PASS evidence. A PASS for one step does not mean all plan criteria passed. Each next step is still user-mediated; failure or blocking evidence cannot authorize dependent work.

## Executing a step

1. `wf step start <approved plan> <step-id>`: preflight (validation, dependencies PASS, step not yet done) and baseline snapshot of the workspace; it writes `WORKFLOW_HANDOFFS/<slug>/.active-step.json`.
2. Read the target files, make the smallest authorized change, then run the narrowest check. `wf check <plan> <step-id>` runs the step's `command` criteria exactly as approved and stores evidence (`evidence/<step>.<criterion>.r<N>.json`: exit code, output tail, output digest, `match` result). When a criterion has no `match` rule the Executor still judges PASS/FAIL against `expected_result` and says so.
3. Track correction cycles (stop at five, or earlier when evidence is insufficient). Repair only from actual output and rerun the same check.
4. `wf report <slug> --plan <plan> --step <id> --cycles N` builds the report skeleton (plan digest, `changed_paths` from the baseline, results to fill). Fill statuses and evidence from the real check output; never invent PASS. Reference evidence files with `evidence_ref`.
5. Validate the report (`--check-files`), then `wf step finish <slug>`. Stop after this step unless the approved plan declares a batch.

A review step (`skills/independent-review/SKILL.md`) is executed in the same way: record the rounds before step 2's check, and place it after the work and before the human's own trial; corrections asked for by the trial get a further round before `close`, because any later change to a reviewed file makes its check fail. Commit its work only after its report: files committed earlier are not seen.

Report rules: the report keeps the approved plan unchanged and preserves task/criterion IDs; the plan is an indexed artifact with its actual SHA-256; criterion results cover exactly the executed step's `acceptance_refs`; `changed_paths` stay inside the step `paths` (files of the task folder are excluded unless the step lists them); `next_step` is null unless the status is PASS. A blocked preflight never becomes a successful report. Report JSON, Markdown summary, and actual check output must agree. The report is not a new approval.

## Batch execution (LOW risk, explicitly approved)

Only when the approved plan has `payload.execution.mode = batch` (LOW risk, 2-5 contiguous steps, never in the change path): run the listed steps one after another in one invocation. Each step still gets its own `wf step start`, check, validated report and `wf step finish`. Stop at the first FAIL/BLOCKED; dependents stay blocked. The context thresholds below still apply between steps: never start the next step of a batch above 50% context.

## Context and persistence

- Begin with the files being changed, definitions they depend on, and one nearby example. Add context only to resolve a concrete gap.
- Do not attach a whole repository or large source artifact when a filtered excerpt or summary suffices. Preserve meaningful error lines when quieting command output.
- Use the thresholds in `skills/context-budget-tracking/SKILL.md` (below 50% proceed; 50-59% finish the current deliverable, write the handoff, stop; 60% or more stop). If no reliable meter exists, estimate conservatively and label it. Do not claim exact token usage without evidence.
- Prefer a fresh session for a new task. At the handoff threshold, roles create `WORKFLOW_HANDOFFS/<task-slug>/HANDOFF.md` only when the location is authorized. Include the canonical JSON path/ID/revision, original request, status, completed work, remaining criteria, evidence, blockers, and next check. This is a resume summary, not a replacement contract. If the file cannot be created, return the handoff payload and name the blocker.
- For substantial cross-session planning, persist the approved brief/Think/Plan in a user-approved workspace location. Do not put credentials, unmasked identifiers, or unnecessary personal or incident data in handoff artifacts.
- Store recurring guidance in the narrowest applicable skill or scoped instruction. Do not turn a one-off correction into a global rule without evidence of recurrence.
- `wf status [slug]` shows what exists, which steps passed, and the derived next action from the artifacts themselves; use it instead of keeping a separate progress log. `workflow_state.py` and `audit_log.py` remain available for teams that want a manual log.
