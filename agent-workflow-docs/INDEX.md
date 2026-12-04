# Agent Workflow v2 — Complete Navigation Index

**Navigation for the foundational workflow and its advanced capabilities.**

---

## 🚀 Getting Started (Choose Your Path)

### I'm New Here
1. Read: [QUICKSTART.md](./QUICKSTART.md) ← **Start here!** (5 min)
2. Run: Your first task (25 min)
3. Read: [ARCHITECTURE.md](./ARCHITECTURE.md) (15 min)
4. Keep: [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) handy

### I Want to See an End-to-End Example
→ [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) — Neutral worked example: normal flow, failed step, and a late change with certificate (10 min)

### I Need to Plan/Planner Is Confused
→ [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) — Decision Trees

**Find your decision:**
- Decision 1: What type of task is this?
- Decision 2: Should I parallelize?
- Decision 3: What acceptance check?
- Decision 4: When to checkpoint?
- Decision 5–11: ...and more

### I Found a Fix / CR / Evolution While Testing Delivered Work
→ [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md) — impact analysis, replan insertion point, non-regression runs, quality certificate
→ [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) — Decision 11

```bash
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/<task>/change/change-record.r2.json --write
```

### I Need to Execute/Something Failed
→ [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) — Decision 5: Executor Failure

**Commands:**
```bash
# Check workflow status
python skills/agent-workflow/workflow_state.py <task> dashboard

# View audit log
python skills/audit-logging/audit_log.py <task> timeline

# Validate a plan
python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/<task>/plan.r1.approved.json --check-files --require-approved-plan
```

### I Want to Understand Everything
→ [ARCHITECTURE.md](./ARCHITECTURE.md) — Full Design Reference

---

## 📚 Documentation Structure

| File | Purpose | Read Time |
|------|---------|-----------|
| [README.md](./README.md) | Project overview + links | 2 min |
| [QUICKSTART.md](./QUICKSTART.md) | Your first workflow task | 5 min |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Design, roles, communication | 15 min |
| [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) | Decision trees + reference | 20 min |
| [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) | Neutral end-to-end example | 10 min |
| [CHANGELOG.md](./CHANGELOG.md) | Release history, including original improvements | Reference |
| [INDEX.md](./INDEX.md) | This file — navigation | 2 min |

---

## 🛠️ Core Files by Role

### Promptizer
- Agent: [agents/promptizer.agent.md](./agents/promptizer.agent.md)
- Skill: [skills/ask-questions/SKILL.md](./skills/ask-questions/SKILL.md)
- Skill: [skills/model-selection/SKILL.md](./skills/model-selection/SKILL.md)

### Prompter
- Agent: [agents/prompter.agent.md](./agents/prompter.agent.md)
- Skill: [skills/promptizer/prompter-system-instructions.md](./skills/promptizer/prompter-system-instructions.md)
- Skill (changes to delivered work): [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md)

### Planner
- Agent: [agents/planner.agent.md](./agents/planner.agent.md)
- Skill: [skills/create-plan/SKILL.md](./skills/create-plan/SKILL.md)
- Skill (changes to delivered work): [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md)

### Executor
- Agent: [agents/executor.agent.md](./agents/executor.agent.md)
- Skill: [skills/validate-output/SKILL.md](./skills/validate-output/SKILL.md)
- Skill (changes to delivered work): [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md)

### MCP Agent (Optional)
- Agent: [agents/mcp-agent.agent.md](./agents/mcp-agent.agent.md)
- Instructions: [instructions/mcp-integration.instructions.md](./instructions/mcp-integration.instructions.md)

---

## 🎯 Skills Directory (Alphabetical)

### Core Workflow
| Skill | Purpose | File |
|-------|---------|------|
| **agent-workflow** | Core handoff protocol & validation | [skills/agent-workflow/SKILL.md](./skills/agent-workflow/SKILL.md) |
| **acceptance-criteria-checks** | Transform vague criteria into executable checks | [skills/acceptance-criteria-checks/SKILL.md](./skills/acceptance-criteria-checks/SKILL.md) |
| **context-budget-tracking** | Canonical context thresholds (50% handoff, 60% stop) | [skills/context-budget-tracking/SKILL.md](./skills/context-budget-tracking/SKILL.md) |
| **context-efficiency** | Optimize context consumption | [skills/context-efficiency/SKILL.md](./skills/context-efficiency/SKILL.md) |

### Planning & Execution
| Skill | Purpose | File |
|-------|---------|------|
| **create-plan** | Decompose into atomic steps | [skills/create-plan/SKILL.md](./skills/create-plan/SKILL.md) |
| **feedback-loop** | Failed-step handling: 5 cycles, outcome table R1–R6, human-approved replan | [skills/feedback-loop/SKILL.md](./skills/feedback-loop/SKILL.md) |
| **orchestration-guide** | Deterministic step ordering and independence rule | [skills/orchestration-guide/SKILL.md](./skills/orchestration-guide/SKILL.md) |
| **multi-agent-scalability** | Opt-in extension: parallel sub-agents, partial merge, deferred completion (explicit user authorization required) | [skills/multi-agent-scalability/SKILL.md](./skills/multi-agent-scalability/SKILL.md) |
| **task-patterns** | Reusable plan templates (11 patterns) | [skills/task-patterns/SKILL.md](./skills/task-patterns/SKILL.md) |
| **change-assurance** | Late fix/CR/evolution: impact, replan insertion point, non-regression safety net, **quality certificate** | [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md) |

### Operations & Quality
| Skill | Purpose | File |
|-------|---------|------|
| **ask-questions** | Focused clarification questions | [skills/ask-questions/SKILL.md](./skills/ask-questions/SKILL.md) |
| **approval-gate** | Computed risk level and required human approval evidence | [skills/approval-gate/SKILL.md](./skills/approval-gate/SKILL.md) |
| **audit-logging** | Append-only event log system | [skills/audit-logging/SKILL.md](./skills/audit-logging/SKILL.md) |
| **model-selection** | Choose Lightweight/Versatile/Powerful/Auto | [skills/model-selection/SKILL.md](./skills/model-selection/SKILL.md) |
| **usage-analysis** | Optimize repeated tasks | [skills/usage-analysis/SKILL.md](./skills/usage-analysis/SKILL.md) |
| **validate-output** | Check evidence against criteria | [skills/validate-output/SKILL.md](./skills/validate-output/SKILL.md) |

---

## 🐍 Python Utilities

### Workflow State Tracker
**File:** [skills/agent-workflow/workflow_state.py](./skills/agent-workflow/workflow_state.py)

```bash
python skills/agent-workflow/workflow_state.py <task> phase_start <phase> <actor> [description]
python skills/agent-workflow/workflow_state.py <task> phase_complete <phase> <status> [evidence]
python skills/agent-workflow/workflow_state.py <task> approval <stage> <approved_by> <statement> <revision>
python skills/agent-workflow/workflow_state.py <task> blocker <description> [resolution_path]
python skills/agent-workflow/workflow_state.py <task> checkpoint <name> <description> [files...]
python skills/agent-workflow/workflow_state.py <task> dashboard
```

### Audit Log System
**File:** [skills/audit-logging/audit_log.py](./skills/audit-logging/audit_log.py)

```bash
python skills/audit-logging/audit_log.py <task> task_created <created_by> <intent>
python skills/audit-logging/audit_log.py <task> approval <stage> <approved_by> <revision>
python skills/audit-logging/audit_log.py <task> execution_complete <step> <status> <attempt>
python skills/audit-logging/audit_log.py <task> blocker <description>
python skills/audit-logging/audit_log.py <task> timeline
python skills/audit-logging/audit_log.py <task> export [output_path]
```

---

## 📋 Schema & Validation

### Handoff Schema
- **Schema:** [skills/agent-workflow/handoff.schema.json](./skills/agent-workflow/handoff.schema.json) — the only handoff schema (`additionalProperties: false`; stages brief, prompt, plan, report)
- Order and independence of steps: `depends_on` plus the `decision_record` note (see [orchestration-guide](./skills/orchestration-guide/SKILL.md))

### Example Handoffs
- [skills/agent-workflow/handoff.example.json](./skills/agent-workflow/handoff.example.json)

### Validator
Requires Python ≥3.11 and `jsonschema` ≥4.23; it validates against `handoff.schema.json` (v1.0).
```bash
# Schema + structure (drafts)
python skills/agent-workflow/validate_handoff.py <file>

# Plus referenced files and digests
python skills/agent-workflow/validate_handoff.py <file> --check-files

# Plan ready for execution (human approval recorded)
python skills/agent-workflow/validate_handoff.py <file> --check-files --require-approved-plan
```

### Change Certifier
Stdlib-only (Python ≥3.9); does not use the handoff schema.
```bash
python skills/change-assurance/certify_change.py <change-record.rN.json> [--root DIR] [--task-dir DIR] [--write]
python skills/change-assurance/test_certify_change.py
```
Exit codes: 0 certified (with or without reservations), 1 NOT_CERTIFIED, 2 BLOCKED.

---

## 🎯 Key Concepts — Quick Reference

### Task Classes
- **Question:** Facts, no implementation → Ask directly
- **Small Change:** 1 file, 1 step, 15 min → Fast workflow
- **Substantial:** 3+ files, 5+ steps, 2+ hours → Full workflow with THINK/PLAN

### Check Kinds (schema `check.kind`)
```
command     → deterministic command with an expected result (tests, linters, HTTP calls, validators, ...)
observation → manual checklist, only when no command can verify the criterion
```

### Step Status
```
PASS | FAIL | BLOCKED
```
Failed or blocked steps follow [feedback-loop](./skills/feedback-loop/SKILL.md).

### Context Thresholds (canonical: [context-budget-tracking](./skills/context-budget-tracking/SKILL.md))
```
< 50%    → proceed
50–59%   → finish current deliverable, write HANDOFF.md, stop
>= 60%   → stop, resume in a fresh session
```

---

## 🔀 Workflow Diagram (Quick)

```
Request → Promptizer → Prompter → Planner → Executor → Done ✅
            (Intake)   (Prompt)   (Plan)   (Execute)
              ↓          ↓         ↓         ↓
            Brief     Prompt   Plan JSON  Report
              ↓          ↓         ↓         ↓
            [Review]  [Review]  [Approve] [Execute]
```

**Golden Rule:** Every transition is manual. No automatic agent-to-agent invocations.

---

## 📂 Directory Structure

```
agent-workflow-v2/
├── README.md                           ← Project overview
├── QUICKSTART.md                       ← 30-min first task
├── ARCHITECTURE.md                     ← Design reference
├── OPERATIONS_GUIDE.md                 ← Decision trees
├── INTEGRATED_FLOW_EXAMPLE.md          ← Neutral worked example
├── CHANGELOG.md                        ← Release history
├── INDEX.md                            ← This file
│
├── agents/                             ← Agent definitions
│   ├── promptizer.agent.md
│   ├── prompter.agent.md
│   ├── planner.agent.md
│   ├── executor.agent.md
│   └── mcp-agent.agent.md
│
├── instructions/                       ← Scoped instructions
│   ├── create-prompt.instructions.md
│   └── mcp-integration.instructions.md
│
├── skills/                             ← Reusable skills
│   ├── agent-workflow/
│   │   ├── SKILL.md
│   │   ├── handoff.schema.json
│   │   ├── handoff.example.json
│   │   ├── workflow_state.py
│   │   └── validate_handoff.py
│   │
│   ├── acceptance-criteria-checks/
│   │   └── SKILL.md
│   │
│   ├── ask-questions/
│   │   └── SKILL.md
│   │
│   ├── audit-logging/
│   │   ├── SKILL.md
│   │   └── audit_log.py
│   │
│   ├── approval-gate/
│   │   └── SKILL.md
│   │
│   ├── change-assurance/
│   │   ├── SKILL.md
│   │   ├── certify_change.py
│   │   ├── test_certify_change.py
│   │   └── change-record.example.json
│   │
│   ├── context-budget-tracking/
│   │   └── SKILL.md
│   │
│   ├── context-efficiency/
│   │   └── SKILL.md
│   │
│   ├── create-plan/
│   │   └── SKILL.md
│   │
│   ├── feedback-loop/
│   │   └── SKILL.md
│   │
│   ├── model-selection/
│   │   └── SKILL.md
│   │
│   ├── multi-agent-scalability/
│   │   └── SKILL.md
│   │
│   ├── orchestration-guide/
│   │   └── SKILL.md
│   │
│   ├── promptizer/
│   │   └── prompter-system-instructions.md
│   │
│   ├── task-patterns/
│   │   └── SKILL.md
│   │
│   ├── usage-analysis/
│   │   └── SKILL.md
│   │
│   └── validate-output/
│       └── SKILL.md
│
└── WORKFLOW_HANDOFFS/                  ← Task artifacts (created per task)
    └── <task-slug>/
        ├── brief.r1.json
        ├── prompt.r1.json
        ├── plan.r1.approved.json
        ├── report.step-1.r1.json
        ├── plan.r2.approved.json           (change: new plan revision)
        ├── change/                         (change: record, runs, certificate)
        │   ├── change-record.r2.json
        │   ├── runs/baseline.r1.json, post.r1.json
        │   └── change-certificate.r2.json  (generated)
        ├── THINK.md (optional)
        ├── PLAN.md (optional)
        ├── .workflow-state.json
        ├── .workflow-audit.jsonl
        └── WORKFLOW_STATUS.md
```

---

## ✅ Implementation Status

| # | Improvement | Priority | Status | File(s) |
|---|-------------|----------|--------|---------|
| 1 | State Visibility | P0 | ✅ Done | workflow_state.py |
| 2 | Rollback Procedures | P0 | ✅ Done | create-plan (`decision_record`), feedback-loop |
| 3 | Failure Evidence | P0 | ✅ Done | feedback-loop (Failure Report), report schema |
| 4 | Context Budget Tracking | P1 | ✅ Done | context-budget-tracking/SKILL.md |
| 5 | Step Independence | P1 | ✅ Done | orchestration-guide/SKILL.md |
| 6 | Acceptance Criteria Checks | P1 | ✅ Done | SKILL.md |
| 7 | Decision Tracing | P1 | ✅ Done | Guidance |
| 8 | Task Patterns | P1 | ✅ Done | SKILL.md |
| 9 | Handoff UI Dashboard | P2 | ✅ Done | workflow_state.py |
| 10 | Orchestration Guide | P2 | ✅ Done | SKILL.md |
| 11 | Agent Versioning | P3 | ✅ Done | Guidance |
| 12 | Audit Logging | P3 | ✅ Done | audit_log.py + SKILL.md |
| 13 | Validator flags (`--check-files`, `--require-approved-plan`) | P3 | ✅ Done | validate_handoff.py |
| 14 | Context Efficiency | P3 | ✅ Done | SKILL.md |
| 15 | Documentation Restructure | P4 | ✅ Done | QUICKSTART, ARCHITECTURE, OPERATIONS |

### Enhanced Features (Post-15)
| Feature | Status | File(s) |
|---------|--------|---------|
| **Deterministic failure policy** | ✅ Done (v1.4.0) | feedback-loop/SKILL.md |
| **Computed risk level + human approval evidence** | ✅ Done (v1.4.0) | approval-gate/SKILL.md |
| **Single context threshold table** | ✅ Done (v1.4.0) | context-budget-tracking/SKILL.md |
| **Neutral worked example** | ✅ Done (v1.4.0) | INTEGRATED_FLOW_EXAMPLE.md |
| **Change Assurance (fix/CR/evolution + certificate)** | ✅ Done (v1.3.0) | change-assurance/SKILL.md, certify_change.py |

---

## 🚀 Quick Commands

```bash
# View workflow status
python skills/agent-workflow/workflow_state.py my-task dashboard

# View audit timeline
python skills/audit-logging/audit_log.py my-task timeline

# Validate a plan before execution
python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/my-task/plan.r1.approved.json --check-files --require-approved-plan

# Certify a fix/CR/evolution on delivered work
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/my-task/change/change-record.r2.json --write
# Start a phase
python skills/agent-workflow/workflow_state.py my-task phase_start planning Planner "Decomposing requirements"

# Record approval
python skills/agent-workflow/workflow_state.py my-task approval prompt alice "Looks good, proceed" 1

# Add blocker
python skills/agent-workflow/workflow_state.py my-task blocker "Missing dependency" "Install it, then re-run the step check"
```

---

## 🎓 Learning Path

### 5 Minutes — Get Oriented
1. Read: [README.md](./README.md)
2. Skim: [QUICKSTART.md](./QUICKSTART.md)

### 30 Minutes — Run First Task
1. Follow: [QUICKSTART.md](./QUICKSTART.md) step-by-step
2. Load: Promptizer agent
3. Complete: One simple task

### 1 Hour — Learn The System
1. Read: [ARCHITECTURE.md](./ARCHITECTURE.md)
2. Bookmark: [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md)
3. Explore: Skill files in `skills/`

### 2 Hours — Advanced Usage
1. Study: Parallelization in [orchestration-guide](./skills/orchestration-guide/SKILL.md)
2. Study: Task patterns in [task-patterns](./skills/task-patterns/SKILL.md)
3. Practice: Run a multi-step task with independent steps
4. **Study:** [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) — Normal flow, failed step, late change
5. **Study:** [change-assurance](./skills/change-assurance/SKILL.md) — Late fixes/CR/evolutions with regression safety net and certificate

---

## 🆘 Troubleshooting

**Problem:** "I don't know what to do next"  
**Solution:** Read [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) — find your decision tree

**Problem:** "What's the right check command?"  
**Solution:** See [acceptance-criteria-checks/SKILL.md](./skills/acceptance-criteria-checks/SKILL.md) for examples by type

**Problem:** "Task is using too much context"  
**Solution:** See [context-efficiency/SKILL.md](./skills/context-efficiency/SKILL.md) for compression techniques

**Problem:** "I need to roll back my changes"  
**Solution:** Check the rollback description in the plan's `decision_record`; see [feedback-loop](./skills/feedback-loop/SKILL.md) outcomes R5/R6

**Problem:** "I want to run steps in parallel"  
**Solution:** See [orchestration-guide/SKILL.md](./skills/orchestration-guide/SKILL.md) decision rule (independence is declared via `depends_on` and `decision_record`; each step is still launched by a human). Simultaneous sub-agents exist only as the opt-in [multi-agent-scalability](./skills/multi-agent-scalability/SKILL.md) extension, with explicit user authorization.

**Problem:** "Testing delivered work revealed a fix/CR/evolution"  
**Solution:** Follow [change-assurance/SKILL.md](./skills/change-assurance/SKILL.md) (new plan revision, baseline/post runs, `certify_change.py`); not the feedback loop, which handles failed steps only

**Problem:** "What do I do when a step fails repeatedly?"  
**Solution:** Follow the outcome table in the [feedback-loop skill](./skills/feedback-loop/SKILL.md); replans are new pending revisions approved by a human.

---

## 📞 Still Need Help?

1. **Understand roles?** → [ARCHITECTURE.md](./ARCHITECTURE.md) — Responsibilities section
2. **Stuck on a decision?** → [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) — Decision trees
3. **Need a worked example?** → [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) — Normal flow, failed step, late change
4. **Need more examples?** → Each skill file has inline examples
5. **Configure validation?** → [skills/agent-workflow/SKILL.md](./skills/agent-workflow/SKILL.md)

---

**Navigation complete! Choose your starting point above. 🎯**

