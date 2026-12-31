# Workflow Architecture — Design Principles

## Philosophy

**Humans approve. Agents execute. Transitions are manual.**

This workflow distributes work across five specialized roles:

- **Promptizer:** Classify and intake
- **Prompter:** Draft technical prompt
- **Planner:** Decompose into atomic steps
- **Executor:** Execute one step, report evidence
- **MCP Agent:** External data retrieval (user-initiated)

No role invokes another automatically. Every transition is a human decision point.

Work of MEDIUM or HIGH risk is reviewed before it is integrated by someone or something that did not write it. The review is an ordinary plan step ([independent-review](./skills/independent-review/SKILL.md)), not a role or a stage. From round 3 a defect caused by a correction asks for a different approach; from round 6 the human may defer a pre-existing defect to an issue, which blocks the promotion until it is fixed.

When testing or review of delivered work reveals a fix, change request, or evolution, the same roles run the **Change Control Path** ([Change Assurance](#change-assurance)).

---

## Workflow Diagram

```
┌─────────────┐
│   User      │
│  Request    │
└──────┬──────┘
       │ (plain language request)
       ▼
┌──────────────────────────────────┐
│   Promptizer (Intake)             │
│  • Classify (Q/small/substantial) │
│  • Gather context                 │
│  • Ask one clarifying question    │
│  • Produce Task Brief             │
└──────┬───────────────────────────┘
       │ (manual handoff)
       ▼ [Human reviews brief]
┌──────────────────────────────────┐
│   Prompter (Technical Writing)    │
│  • Draft implementation prompt    │
│  • Define acceptance criteria     │
│  • Write DONE WHEN               │
│  • Recommend model (optional)    │
└──────┬───────────────────────────┘
       │ (manual handoff)
       ▼ [Human approves prompt]
┌──────────────────────────────────┐
│   Planner (Decomposition)         │
│  • Break into atomic steps        │
│  • Define dependencies            │
│  • Declare independent steps      │
│  • One check per step             │
│  • Optional THINK artifact        │
└──────┬───────────────────────────┘
       │ (manual handoff)
       ▼ [Human approves plan]
┌──────────────────────────────────┐
│   Executor (Implementation)       │
│  • Run one approved step          │
│  • Read files before editing      │
│  • Run narrowest check            │
│  • Report PASS/FAIL/BLOCKED       │
│  • Repair up to 5 times          │
└──────┬───────────────────────────┘
       │ (repeats for each step)
       ▼ [All steps PASS]
       
       ┌─────────────────────┐
       │  Task Complete! 🎉  │
       └─────────────────────┘
       
       └─► [Optional] MCP Agent
           (user-initiated external research)
           • Retrieve evidence
           • No decisions
           • No file modifications
           • No other agent invocations
```

---

## Role Responsibilities

### Promptizer

**Input:** Raw user request  
**Output:** Task Brief JSON (1–2 KB)

| Responsibility | Does NOT |
|----------------|----------|
| Classify task (Q/small/substantial) | Write technical prompt |
| Gather minimum context | Plan or implement |
| Read affected files (3–5 excerpts) | Modify code |
| Ask ONE blocking question | Make design decisions |
| Recommend model category (optional) | Approve next stage |

---

### Prompter

**Input:** Task Brief  
**Output:** Implementation Prompt + DONE WHEN

| Responsibility | Does NOT |
|----------------|----------|
| Draft technical prompt | Choose model in picker |
| Define INTENT/CONTEXT/CONSTRAINTS | Plan or implement |
| Write measurable acceptance criteria | Make final scope decisions |
| Recommend model category | Approve plan |

---

### Planner

**Input:** Implementation Prompt  
**Output:** Atomic Plan + optional THINK

| Responsibility | Does NOT |
|----------------|----------|
| Decompose into atomic steps | Implement or change code |
| Define `depends_on` and declare independent steps | Approve on behalf of human |
| Identify one check per step | Invent tests or tools |
| Surface risks and decisions | Modify frozen artifacts |
| *Change to delivered work:* analyze impact, choose insertion point, issue a new plan revision, author the change record | Delete or reorder completed steps |

---

### Executor

**Input:** Approved Plan  
**Output:** Report (step result + evidence)

| Responsibility | Does NOT |
|----------------|----------|
| Execute one approved step only | Expand scope |
| Read files before editing | Skip checks |
| Run narrowest deterministic check | Make design decisions |
| Report PASS/FAIL/BLOCKED + evidence | Deploy or modify production |
| Repair from actual errors (≤5 cycles) | Approve next step |
| *Change to delivered work:* baseline run before the change, post-change run, `certify_change.py` | Edit run files or the record to improve a verdict |

---

### MCP Agent (Optional)

**Input:** User request for external data  
**Output:** Evidence + caveats

| Responsibility | Does NOT |
|----------------|----------|
| Retrieve external data with authorized tools | Invoke other agents |
| Return raw evidence | Modify local files |
| Explain limitations/caveats | Make implementation decisions |
| *Initiated by user; never automatic* |

---

## Communication Contract

### Handoff Payload (JSON, schema 2.0)

Two envelope schemas exist: `skills/agent-workflow/handoff.schema.v2.json` (2.0, used by every new artifact) and the frozen `skills/agent-workflow/handoff.schema.json` (1.0, still valid for in-flight and legacy tasks; each document is validated with its own `schema_version`). Both use `additionalProperties: false`. The envelope below is a prompt-stage handoff; unknown fields fail validation.

Every role exchange uses a canonical JSON envelope:

```json
{
  "schema_version": "2.0",
  "task_id": "task-123",
  "handoff_id": "task-123.prompt.r1",
  "revision": 1,
  "created_at": "2024-01-01T10:00:00Z",
  "stage": "prompt",
  "producer": "Prompter",
  "consumer": "Planner",
  "predecessor": {
    "path": "WORKFLOW_HANDOFFS/task-123/brief.r1.json",
    "handoff_id": "task-123.brief.r1",
    "revision": 1
  },
  "intent": {
    "objective": "Add an optional field to a data record definition",
    "task_class": "small_change"
  },
  "scope": {
    "allowed_paths": ["src/records/", "docs/"],
    "exclusions": ["Existing fields must not change"],
    "constraints": ["Backward compatible"]
  },
  "context": {
    "facts": [
      {"id": "fact-1", "statement": "Records are defined in one file", "source_ref": "art-1", "locator": "line 10-40"}
    ],
    "assumptions": ["Existing identifiers are unique"],
    "blocking_unknowns": []
  },
  "artifacts": [{"id": "art-1", "path": "src/records/record.def", "purpose": "Current definition"}],
  "acceptance_criteria": [
    {
      "id": "crit-1",
      "condition": "The definition includes the new optional field",
      "verification": {
        "kind": "command",
        "instruction": "<check command>",
        "expected_result": "<expected output>"
      }
    }
  ],
  "approval": {"status": "pending", "evidence": null},
  "payload": {
    "implementation_prompt": "[Full technical prompt...]",
    "done_when": "All acceptance criteria PASS"
  },
  "next_action": "Send to Planner for decomposition"
}
```

Only a **plan** can carry an approval. In schema 2.0 the human runs `wf approve plan.r1.json`, which writes the approved snapshot with the approver, the statement and a digest of the reviewed content:

```json
"approval": {
  "status": "approved",
  "evidence": {
    "source_ref": "wf approve (interactive)",
    "statement": "Approved plan r1 (digest 3f9a1c0d2b7e)",
    "approved_revision": 1,
    "approved_sha256": "<sha256 of the plan content, see plan_digest>",
    "approved_by": "<approver>",
    "approved_at": "2024-01-01T10:20:00Z"
  }
}
```

**Key principles:**
- Canonical source of truth (JSON, not Markdown)
- Immutable: once approved, never edited; a change of steps, scope or criteria after approval breaks the digest and the validator fails
- Schema-validated: `python skills/agent-workflow/wf.py validate <file> --check-files --require-approved-plan`
- Versioned: each revision increments, old ones remain; legacy schema-1.0 artifacts stay valid

---

## State Tracking

The handoff artifacts are the source of truth: `wf status [slug]` derives the stage, approval, step progress, retries (`correction_cycles`) and the next action from them, and `wf next <slug>` prints who acts next with the exact handoff text. The two logs below stay available for teams that want an explicit manual trail (`workflow_state.py`, `audit_log.py`); neither is required by any role.

### Workflow State Log (optional)

**File:** `.workflow-state.json` (updated after each phase)

```json
{
  "task_id": "task-123",
  "created_at": "2024-01-01T10:00:00Z",
  "timeline": [
    {"phase": "intake", "start": "...", "end": "...", "status": "complete", "actor": "Promptizer"},
    {"phase": "prompt_review", "start": "...", "end": null, "status": "pending_approval", "actor": "Human"}
  ],
  "current_phase": "prompt_review",
  "blockers": [],
  "checkpoints": []
}
```

### Audit Log

**File:** `.workflow-audit.jsonl` (append-only event log; lines are written with the standard `json.dumps` separators, abbreviated here)

```jsonl
{"timestamp":"2024-01-01T10:00:00Z","task_id":"task-123","event":"task_created","created_by":"user-a","intent":"Add an optional field"}
{"timestamp":"2024-01-01T10:15:00Z","task_id":"task-123","event":"approval","stage":"prompt","approved_by":"user-a","revision":1}
{"timestamp":"2024-01-01T10:30:00Z","task_id":"task-123","event":"execution_complete","step_id":"step-1","status":"PASS","attempt":1}
```

---

## Context Budget

Single canonical table in [context-budget-tracking](./skills/context-budget-tracking/SKILL.md). It is not part of the handoff JSON.

| Used context | Action |
|--------------|--------|
| below 50% | Proceed |
| 50% to below 60% | Finish the current deliverable, write `HANDOFF.md`, stop |
| 60% or more | Stop; resume in a fresh session |

---

## Failure and Rollback

### Executor Failure Flow

```
Step execution starts
       ↓
Runs check → PASS ✅ → Report complete, next step ready
       ↓
Runs check → FAIL ❌ → correction cycle (up to 5, same check each time)
       ↓
Still FAIL after 5 cycles → Report FAIL/BLOCKED + Failure Report; stop
       ↓
[Human] chooses outcome R1–R6 (feedback-loop); replans are new pending revisions
```

### Rollback

A rollback, when needed, is described in the plan's `decision_record` and executed only through a step of an approved plan revision. The human decides whether to run it ([feedback-loop](./skills/feedback-loop/SKILL.md) R5/R6; change-assurance K4/K12).

---

## Change Assurance

Late fixes, change requests, and evolutions found while testing delivered work. Method and gate definitions: [change-assurance skill](./skills/change-assurance/SKILL.md). It differs from the [feedback loop](./skills/feedback-loop/SKILL.md): the feedback loop replans a step that **failed**; Change Assurance integrates a **new requirement** into a plan whose earlier steps already passed.

```
Change found in testing (same task slug)
   ↓
Promptizer: change brief (kind, trigger, baseline plan + reports indexed)
   ↓
Prompter: CRn + REGn criteria, DONE WHEN includes certificate verdict
   ↓
Planner: impact analysis → insertion policy → plan r(N+1) + change-record.r(N+1).json
   ↓ [Human approves the exact plan revision]
Executor, one step per invocation:
   pin (optional) → baseline run → change step(s) → verify reopened steps → post run → certify
   ↓
certify_change.py → CERTIFIED | CERTIFIED_WITH_RESERVATIONS | NOT_CERTIFIED
```

- **Artifacts** (under `WORKFLOW_HANDOFFS/<slug>/`): `plan.r<N+1>.approved.json`, `change/change-record.r<N+1>.json`, `change/runs/baseline.r1.json`, `change/runs/post.r1.json`, `report.<step>.r1.json`, and the generated `change/change-certificate.r<N+1>.json`.
- **Contract impact:** the handoff schema and `validate_handoff.py` are unchanged. The record is an indexed plan artifact, run files and the certificate live in the task folder, and the plan's `scope.allowed_paths` must include the product paths and `WORKFLOW_HANDOFFS/<slug>/`.
- **Trust model:** the certifier recomputes verdicts from persisted files; it does not authenticate human approval or prove that run files match real command output.

---

## Step Independence

Order is defined only by `depends_on`. Steps with no dependency path between them are independent; this is declared in the plan's `decision_record`, and a human still launches each step separately. The change path never declares independent steps. Rules: [orchestration-guide](./skills/orchestration-guide/SKILL.md).

---

## Decision Records (THINK)

For substantial, ambiguous tasks, Planner produces an optional THINK artifact, e.g. `WORKFLOW_HANDOFFS/task-123/THINK.md`:

```markdown
# Decision Record: <decision title>

## Decision Point
Choose between <option A> and <option B> for <purpose>.

## Options Evaluated
### Option A
- Pros / Cons / Effort / Risk
### Option B
- Pros / Cons / Effort / Risk

## Chosen: Option A
Rationale: <evidence-based reason>.

## Reopen Condition
<measurable condition that would trigger revisiting the decision>
```

---

## Batch Execution (optional, LOW risk)

A plan may declare `payload.execution = {"mode": "batch", "steps": [...]}` for 2-5 contiguous LOW-risk steps. The human approves it with the plan revision (the approval digest covers it); execution stays sequential and single-agent, each step keeps its own preflight, check and validated report, and the first FAIL/BLOCKED stops the batch. Never in the change path. Rules: [orchestration-guide](./skills/orchestration-guide/SKILL.md).

---

## Adoption and Upgrade

The method can be installed into a project that already exists (`wf adopt`) and an installed older version can be moved to this one (`wf upgrade`). Both are dry-run by default, human-applied, backed up and reversible (`wf rollback`), and they never modify project code or `WORKFLOW_HANDOFFS/`. A small state directory `.agent-workflow/` records the version, layout, installed files and hashes. Guides: [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md), [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md); procedure for agents: [adoption-upgrade](./skills/adoption-upgrade/SKILL.md).

---

## Optional Enforcement (hooks, preview)

Instructions guide the model but do not guarantee compliance. For harnesses that support agent hooks, `wf adopt --with-hooks` can install a fail-open guard (`skills/agent-workflow/hooks/workflow_guard.py`) that denies agents the human-only commands (`wf approve`, applying an adoption/upgrade), lets authoring roles only create new files under `WORKFLOW_HANDOFFS/<slug>/`, and limits the Executor to the `allowed_paths` of the active step. Details: [hooks reference](./skills/agent-workflow/references/hooks.md). Without hooks the same rules remain instructions.

---

## Done When

- Task Brief is classified, contextualized, and ready for Prompter
- Technical prompt has INTENT, CONTEXT, CONSTRAINTS, acceptance criteria, DONE WHEN
- Plan is decomposed into atomic steps with explicit dependencies
- Each step has a narrowest deterministic check
- Executor reports PASS/FAIL/BLOCKED with evidence
- Approval chain is complete (always human-initiated, schema-validated)
- Audit log records every transition
- Context usage stays below 60% of budget (handoff at 50%), per context-budget-tracking
