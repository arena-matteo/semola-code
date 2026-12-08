---
name: context-efficiency
description: Optimize context consumption at every workflow stage
---

# Context Efficiency Strategies

## Philosophy

**Small, relevant context beats large, complete context.**

Workflow stages should include only what's needed to make the next decision. Avoid:
- Entire repository/files when excerpts suffice
- Verbose logs when errors + 2 context lines work
- Full documentation when a 3-line summary and reference link work
- Duplicate information across stages

## Stage-by-Stage Strategies

### Promptizer → Prompter (Task Brief)

**What to include:**
- Objective (1–2 sentences)
- Task class (question | small_change | substantial)
- 2–3 key facts with source references, not full files
- Known constraints (approval/scope/data boundaries)
- One blocking question (if any)

**What to exclude:**
- Full file contents (reference paths instead)
- Entire repository structure (mention only affected directories)
- Verbose logs (errors only)
- Off-topic commentary

**Example — GOOD** (`source_ref` is an artifact ID; the artifact carries the path):
```json
{
  "artifacts": [
    {"id": "A1", "path": "<manifest file>", "purpose": "Runtime version"},
    {"id": "A2", "path": "src/db", "purpose": "Connection pool"}
  ],
  "facts": [
    {
      "id": "fact-1",
      "statement": "Project runtime is version 20 of <runtime>",
      "source_ref": "A1",
      "locator": "lines 1-5, ^20.0"
    },
    {
      "id": "fact-2",
      "statement": "Database connection pool size is 10",
      "source_ref": "A2",
      "locator": "lines 12-18, Pool({ max: 10 })"
    }
  ]
}
```

**Example — BAD** (illustrative, not valid):
```text
facts: [ {statement: "[ENTIRE manifest file]"}, {statement: "[Full README.md]"} ]
```

---

### Prompter → Planner (Implementation Prompt)

**What to include:**
- Objective (crystal clear)
- Relevant context only (assume Planner read the brief)
- Acceptance criteria (measurable, with check commands/procedures)
- Constraints (approved paths, no-go areas)
- DONE WHEN (single criterion or list of independent sub-criteria)
- One nearby code example (if helpful)

**What to exclude:**
- Entire files (paste only affected functions)
- Architecture history (focus on current decision)
- Tangential requirements (out-of-scope should be explicit)

**Example — GOOD (excerpt):**
```
# Implement Order Authentication

## Objective
Add token-based authentication to the Order API endpoints.

## Context
- Project: REST API service
- Existing: OrderService in src/services/order
- Reference: See similar pattern in src/services/auth (lines 15–45)

## Constraints
- No new dependencies without approval (see APPROVED_DEPS.txt)
- Do not modify the data schema; use existing fields only
- Do not change OrderController interface (lines 1–10 of src/controllers/order)

## Acceptance Criteria
1. POST /auth/login accepts {email, password} → returns {token, expires_in}
2. All protected endpoints verify token via middleware
3. Invalid token returns 401 with message "Unauthorized"

## Check Procedures
- <test command> --filter "auth" → 8 passing
- curl -X POST http://localhost:3000/auth/login -d '{"email":"test@example.com","password":"wrong"}' → 401

## DONE WHEN
All acceptance criteria PASS
```

---

### Planner → Executor (Plan)

**What to include:**
- Summary of work (1 paragraph)
- Atomic steps with explicit dependencies
- One check per step
- Acceptance criteria IDs (not full text; Executor reads from parent handoff)
- File scopes (what changes)
- Rollback procedures (if applicable)

**What to exclude:**
- Full context from earlier briefs (Executor reads those if needed)
- Speculative implementation details ("might need to" → executable only)
- Diagram ASCII art (or minimize to <50 lines)

**Example — GOOD:**
```json
{
  "summary": "Implement token authentication with 3 steps: (1) add middleware, (2) add login endpoint, (3) test coverage",
  "steps": [
    {
      "id": "step-1",
      "action": "Add token verification middleware to the app",
      "paths": ["src/middleware/auth"],
      "depends_on": [],
      "acceptance_refs": ["crit-middleware-200", "crit-middleware-401"],
      "verification": {
        "kind": "command",
        "instruction": "<test command> --filter middleware",
        "expected_result": "4 passed"
      }
    }
  ]
}
```

Rollback, when needed, is described in the plan's `decision_record`, not as a step field.

---

### Executor Reads (before editing)

**What Executor actually needs:**
1. Approved plan JSON (1–5 KB)
2. Names of target files (not full contents yet)
3. The specific step being executed
4. Expected check command

**What Executor should read on-demand:**
- Target files (use grep/view sparingly)
- Recent git history (for rollback info)
- Error logs (if check fails)

**Example — Good discipline:**
```
Executor reads:
  1. plan.r1.approved.json (5 KB)
  2. Names of files to change: src/middleware/auth
  3. Current step ID: "step-1"
  4. Check command: "<test command> --filter middleware"

Executor then reads (on-demand):
  - src/middleware/auth (actual content when editing)
  - Test output if check fails
  - src/middleware/example (reference only, 1 KB excerpt)
```

---

## Compression Techniques

### Technique 1: Reference, Not Include
Instead of pasting 100 lines, say:
```
"See OrderService in src/services/order, lines 45–60 for similar pattern"
```

### Technique 2: Summarize Outputs
Instead of full test output:
```
❌ "<test command> output: ... [500 lines of logs] ..."
✅ "<test command>: 15 passed, 2 failed. Failures: test-auth:45 (missing middleware), test-auth:67 (wrong status code)"
```

### Technique 3: Indexed Facts
Instead of repeating context, index each source once as an artifact and cite it by ID:
```json
{
  "artifacts": [
    {"id": "A1", "path": "<manifest file>", "purpose": "Runtime version"},
    {"id": "A2", "path": ".env.example", "purpose": "Database settings"}
  ],
  "facts": [
    {"id": "fact-1", "statement": "Runtime is version 20", "source_ref": "A1", "locator": "line 1"},
    {"id": "fact-2", "statement": "Database version 15", "source_ref": "A2", "locator": "line 3"}
  ]
}
```

Then reference by ID: `Fact-1 and Fact-2 imply a runtime 20 compatible database driver is required`

### Technique 4: Link, Don't Copy
Instead of including architecture diagram:
```
"See project README section 'Architecture' for data flow;
focus on the 'User Service' box for this task"
```

---

## Checklist: Context Efficiency

Before handoff, verify:

- [ ] Included only files/lines actually needed (not full source tree)
- [ ] Logs/output truncated to errors + 3 context lines
- [ ] Facts indexed and referenced, not duplicated
- [ ] Code excerpts are <50 lines (reference longer files)
- [ ] Every assumption labeled `[ASSUMPTION]`
- [ ] No unmasked credentials/secrets
- [ ] Previous stage's work summarized, not copied verbatim
- [ ] Acceptance criteria indexed (IDs only, full text in schema)

---

## Context Budget Quick Math

| Artifact | Tokens | Rule |
|----------|--------|------|
| 1 KB text | ~250 tokens | Reference, don't include |
| Acceptance criterion (full) | 50 tokens | Use ID references only |
| Small code excerpt (10 lines) | 50 tokens | Include sparingly |
| Large code file (100 lines) | 400 tokens | Never include full; use grep/range |
| Test output (full) | 300–500 tokens | Summarize to pass/fail + error |
| Git log (full day) | 2,000+ tokens | Mention only relevant commits |
| Repository README (typical) | 500–1,000 tokens | Link, don't copy |

---

## Done When

- Handoff JSON is <20 KB
- Code excerpts are specific (function/method level, not files)
- Every artifact inclusion justified by an acceptance criterion
- No duplicate context from prior stages
- Recommendation is "proceed", "checkpoint", or transparent blocker
