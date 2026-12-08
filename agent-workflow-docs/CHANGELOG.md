# Changelog — Agent Workflow

## [2.0.0] — Adoption and upgrade, content-bound approvals, hardened tooling

**Compatibility.** Everything that is valid under 1.5.2 stays valid. The 1.0 envelope schema and its example are frozen byte for byte; the validator output and exit codes for schema-1.0 documents, the certifier verdicts and gate details, and the state/audit file formats are unchanged. The test suite proves it: it extracts the 1.5.2 scripts from `history/legacy-1.5.2.zip` and compares them with the current ones on hundreds of mutated schema-1.0 documents, the change-assurance scenarios, and the state/audit command line. The only behavior changes are the fixes listed below. To move an existing installation, see [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md).

### Added
- **Adoption and upgrade** (`wf detect|adopt|upgrade|rollback|uninstall|adopt-task|doctor`): install the method into an existing, partly built project, or upgrade an installation of any earlier version, in the `github` (`.github/agents|instructions|skills`) or `template` layout. Dry-run by default; backup and journal before any change; byte-identical rollback; never edits project code, `WORKFLOW_HANDOFFS/` or files it does not own (conflicts become `<name>.new`); recognises 1.5.2 files exactly (newline-normalized hashes) and older versions by heuristics; project detection (mainstream ecosystems from marker files, a neutral fallback census for anything else, and user-defined detectors in `.agent-workflow/detectors.json`) writes a draft `project-context.md`; `adopt-task` writes an evidence pack for work already in progress (with or without git). See [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md) and the `adoption-upgrade` skill.
- **Envelope schema 2.0** (`handoff.schema.v2.json`, additive): `approval.evidence.approved_sha256`, `check.match`, `payload.change`, `payload.risk`, `payload.execution`, `payload.correction_cycles`, `results[].evidence_ref`; strict RFC 3339 timestamps; unresolved `<FILL...>` placeholders are rejected. The validator picks the schema from `schema_version`; mixed 1.0/2.0 chains validate.
- **Content-bound approval:** `wf approve` (human only) writes the approved snapshot with a digest of the reviewed plan content; editing steps, scope or criteria after approval is detected, as is a snapshot that differs from its reviewed draft.
- **`wf` command line:** `new`, `approve`, `migrate`, `replan`, `step start|finish|status`, `check`, `report`, `run-suite` (JUnit/TRX to certifier run files), `status`, `next`, `validate`, `selftest`, `manifest`, `version`, `hooks`, `render-agents`. Standard library only; `validate` needs jsonschema (`requirements.txt`). Files are written atomically (temporary file, then replace) and the replace or delete is retried briefly on Windows when a scanner, indexer or sync client holds the file for a moment.
- **LOW-risk batch** (`payload.execution`): 2-5 contiguous steps in one Executor invocation, approved with the plan, validator-enforced, never in the change path.
- **Optional guard hooks** (preview feature of the Copilot harness, fail-open) and **harness profiles** (`local` keeps the agent files byte-identical; `copilot` renders tool aliases without handoff buttons) with opt-in per-role model preferences.
- Skills: `adoption-upgrade`; `skills/prompter` (the former `skills/promptizer/`, now with a valid `SKILL.md`); `skills/agent-workflow/references/` (envelope, validation, tooling, hooks) and `templates/` (brief, prompt, plan, report).
- Certifier 1.3: `record_version` 1.1 with a structured `contingencies` field (the text statement still works).
- Packaging: `VERSION`, `MANIFEST.json`, `requirements.txt`, `.gitignore`, `.gitattributes`, `history/` (hashes and the 1.5.2 reference copy), a CI workflow (Windows and Linux, Python 3.9 to 3.15), and test suites for the validator, state/audit, scaffolding, install engine, hooks and legacy parity.

### Changed
- `skills/agent-workflow/SKILL.md` is a core file; the envelope, validation and tooling rules moved verbatim-in-substance to `references/`, so each role reads only what it needs instead of one 15 KB skill plus the 9 KB schema.
- `instructions/create-prompt.instructions.md` applies to `WORKFLOW_HANDOFFS/**` and `instructions/mcp-integration.instructions.md` is loaded on demand: they were attached to every request (`applyTo: "**"`).
- Agent files read the project context from `project-context.md`, use `wf step start` / `wf check` / `wf report` for the step flow, treat `wf approve` and applying an adoption/upgrade as human-only, and the MCP Agent treats retrieved content as untrusted data.
- `model-selection` no longer embeds a dated list of model names and prices; the `audit-logging` skill describes the real output format.
- Handoff validation keeps legacy 1.0 behavior: sloppy timestamps and unbound approvals are warnings on stderr (`--strict` turns them into errors).

### Fixed
- `workflow_state.py dashboard` crashed with `TypeError` as soon as a blocker or checkpoint existed.
- `workflow_state.py` and `audit_log.py` crashed on Windows with Python 3.14 and older (cp1252) when output was redirected or the dashboard was written (emoji, files without an encoding); `datetime.utcnow()` was deprecated; a task slug such as `..\..\x` wrote outside `WORKFLOW_HANDOFFS/`; missing arguments produced a traceback; the `checkpoint` event described in the audit skill did not exist; state writes are atomic.
- `certify_change.py`: malformed input exited with code 1 (the code of `NOT_CERTIFIED`) and a traceback, now exit 2 with a message; the latest report of a step was chosen by comparing timestamps as text (a fraction of a second or a different UTC offset could select an older PASS over a newer FAIL), now by instant.
- `validate_handoff.py`: `format: date-time` was not enforced (`created_at: "not-a-date"` passed, and the certifier then crashed on it); importing the module no longer exits when jsonschema is missing.
- Documentation: the envelope example in `ARCHITECTURE.md` did not validate, the facts examples of `context-efficiency` violated the schema, `task-patterns` contained corrupted characters, `create-plan`, `validate-output` and `ask-questions` had no front matter, `skills/promptizer/` had no `SKILL.md`, and the audit-log grep examples did not match the real line format.

### Removed
- `skills/promptizer/` (renamed to `skills/prompter/`) and the unmeasured performance figures of the 1.2.0 entry.

## [1.5.2] — Certifier recognises steps completed under earlier revisions

- Fixed `certify_change.py`: gate G4 treated as completed only the steps reported against the immediately previous plan, so a second change on the same task (r1 → r2 → r3) failed on steps completed under r1 and unchanged since. Steps without a report against the baseline plan are now looked up in earlier approved revisions of the same task, newest first, if the step definition is identical; a report against the baseline plan always decides. The earlier plans used are listed as `earlier_plan` inputs in the certificate. Certifier tool id `certify_change.py/1.2`.
- `test_certify_change.py`: new three-revision self-tests (carried steps certified; earlier FAIL, changed definition and a newer baseline report are not carried).
- `change-assurance/SKILL.md`: G4 row explains carried steps.

## [1.5.1] — Certifier reads the Contingencies statement from the decision record

- Fixed a contradiction between `validate_handoff.py` and `certify_change.py`: the validator requires `payload.decision_record` to be an indexed artifact ID, while gate G2 searched that same string for the `Contingencies:` statement, so no change plan could pass both. G2 now resolves the artifact and reads the statement from the decision-record file (THINK); a literal statement in the field is still accepted for compatibility. Certifier tool id `certify_change.py/1.1`.
- `test_certify_change.py`: new self-test for the artifact-based statement (as written, with deviations, missing, unreadable).
- `change-assurance/SKILL.md` and `planner.agent.md`: the statement goes in the indexed decision-record file.

## [1.5.0] — Opt-in multi-agent extension and enforced contingencies

- Re-added `skills/multi-agent-scalability/` as an opt-in extension: parallel sub-agents for independent steps (max 3), partial merge, deferred completion, before/during/after checklist, per-step merge gate. Requires explicit recorded user authorization, human launch of every sub-agent, human-approved replans, and is never used in the change path. No schema fields added.
- `certify_change.py` now enforces the `Contingencies:` statement in the plan `decision_record` (gate G2).

## [1.4.0] — Deterministic, project-neutral method

- Removed legacy material that conflicted with the human-mediated, sequential, schema-v1.0 model: `multi-agent-scalability`, `context-budget-tracking-v2`, `handoff.schema.v1.1.json`, `COMPLETION_SUMMARY.md`, `FOUR_FEATURES_SUMMARY.md`. Entries 1.2.0 and earlier describe those removed features and are kept as history only.
- Rewrote `feedback-loop` (5 cycles, outcome table R1–R6, at most 2 replan revisions, replans always human-approved), `approval-gate` (computed risk level, human approval only, no auto-approval), `context-budget-tracking` (one threshold table: 50% handoff, 60% stop; no `context_usage` field), and `orchestration-guide` (order only via `depends_on`; independence declared in `decision_record`).
- Added the case catalogue K1–K12 to `change-assurance`: every contingency has one fixed response and owner.
- Generalized examples and wording across the repository (no stack-, vendor-, or project-specific residues); recreated `INTEGRATED_FLOW_EXAMPLE.md` as a neutral walk-through; rewrote `OPERATIONS_GUIDE.md` and corrected `ARCHITECTURE.md`, `README.md`, `INDEX.md`, `QUICKSTART.md`, the agent files, and `task-patterns`.

## [1.3.0] — Change Assurance

- New skill `skills/change-assurance/`: method for fixes, change requests, and evolutions found after planning/implementation (impact analysis, insertion-point policies, non-regression layers R0-R5, change record).
- New `certify_change.py` (standard library only) recomputes a quality certificate with eight gates and a `CERTIFIED` / `CERTIFIED_WITH_RESERVATIONS` / `NOT_CERTIFIED` verdict; `test_certify_change.py` provides 15 self-tests.
- Integrated into Promptizer, Prompter, Planner, Executor, `agent-workflow`, and `create-plan` as the Change Control Path. Handoff schema unchanged.

## [1.2.0] — Enhancements later removed

Flexible token allocation across stages, N-failure retry with progressive escalation, partial merge with deferred completion for parallel agents, and an integrated example. Version 1.4.0 removed or replaced all of it with the deterministic rules above; the performance figures that accompanied the release were never measured and are not repeated here.

## [1.1.0] — 15 Improvements Released

The original improvement set introduced these workflow capabilities:

| # | Improvement | Canonical reference |
|---|---|---|
| 1 | Workflow state visibility, phase tracking, blockers, approvals, and checkpoints | [workflow state utility](./skills/agent-workflow/workflow_state.py) |
| 2 | Rollback procedure metadata and human-reviewed recovery | [agent-workflow skill](./skills/agent-workflow/SKILL.md) |
| 3 | Structured failure evidence for diagnosis and escalation | [feedback-loop skill](./skills/feedback-loop/SKILL.md) |
| 4 | Context-budget tracking across workflow stages | [context-budget-tracking skill](./skills/context-budget-tracking/SKILL.md) |
| 5 | Explicit parallel groups for independent plan steps | [orchestration-guide skill](./skills/orchestration-guide/SKILL.md) |
| 6 | Measurable acceptance criteria with executable checks | [acceptance-criteria-checks skill](./skills/acceptance-criteria-checks/SKILL.md) |
| 7 | Decision rationale and alternatives recorded in planning | [create-plan skill](./skills/create-plan/SKILL.md) |
| 8 | Reusable task-pattern templates | [task-patterns skill](./skills/task-patterns/SKILL.md) |
| 9 | Human-readable workflow status dashboard | [workflow state utility](./skills/agent-workflow/workflow_state.py) |
| 10 | Sequential, parallel, and hybrid orchestration guidance | [orchestration-guide skill](./skills/orchestration-guide/SKILL.md) |
| 11 | Agent version and instruction-change traceability guidance | [OPERATIONS_GUIDE](./OPERATIONS_GUIDE.md) |
| 12 | Append-only workflow audit events | [audit-logging skill](./skills/audit-logging/SKILL.md) |
| 13 | Structural, complete, and approval validation guidance | [validation reference](./skills/agent-workflow/references/validation.md) |
| 14 | Context-efficiency practices for handoffs and execution | [context-efficiency skill](./skills/context-efficiency/SKILL.md) |
| 15 | Documentation organized by onboarding, architecture, and operations | [QUICKSTART](./QUICKSTART.md), [ARCHITECTURE](./ARCHITECTURE.md), and [OPERATIONS_GUIDE](./OPERATIONS_GUIDE.md) |

Detailed procedures remain in the linked skills and workflow files.

## [1.0.0] — Original Release

First release of the five roles, the handoff contracts and the first skills.

---

This changelog records the documented workflow capabilities. Adoption and production readiness must be verified against the target project's tools, policies, and checks.
