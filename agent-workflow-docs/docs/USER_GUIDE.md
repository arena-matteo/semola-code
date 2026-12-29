# Agent Workflow — User Guide

This guide explains **what Agent Workflow is for**, **who should use it**, and **how to use it day to day**, from installing it in a project to closing a task with an audit trail. It complements the existing reference documents; where a topic is covered in depth elsewhere, this guide links to it instead of repeating it.

- Five-minute tour of a first task: [QUICKSTART.md](../QUICKSTART.md)
- Design reference: [ARCHITECTURE.md](../ARCHITECTURE.md)
- Decision trees: [OPERATIONS_GUIDE.md](../OPERATIONS_GUIDE.md)
- Navigation index of every file: [INDEX.md](../INDEX.md)

---

## 1. What problem does it solve?

AI coding agents are fast, but left alone they tend to:

- start editing before the goal is clear;
- expand the scope ("while I was there I also refactored…");
- declare success without running a real check;
- lose track of decisions when the context window fills up or the session changes;
- leave no record of *why* something was changed and *who* approved it.

Agent Workflow is a **method plus a small toolkit** that puts structure around the agent, so that work done with AI stays **small, verifiable, approved by a human, and traceable**:

| Without the method | With the method |
| --- | --- |
| One long chat does everything | Four focused roles, each with one job |
| The agent decides when it is done | Each step has a deterministic check and evidence |
| Plans are implicit | Plans are JSON files a human reviews and approves |
| Approval is "looks good" in chat | Approval is a file bound to the exact plan content (digest) |
| History lives in a chat log | Every brief, prompt, plan and report is committed under `WORKFLOW_HANDOFFS/<task>/` |
| Late fixes are folded into new work | Late fixes follow a change path with a regression baseline and a quality certificate |

It is **tool-agnostic**: the roles are plain Markdown agent files and skills that any AI tool able to load custom agents/instructions can use (GitHub Copilot custom agents, Claude Code, other harnesses with a configurable layout). The command line (`wf`) is pure Python standard library (jsonschema only for validation).

It is **stack-agnostic**: it does not scaffold an application nor impose a language or layout. A "check" can be any deterministic command: a unit test, a linter, a build, a schema validation, a `grep`.

## 2. Who is it for?

- **Solo developers** who build projects with an AI agent and want to keep control of what changes and why.
- **Teams** that need a reviewable trail of AI-assisted changes (who approved which plan, which evidence proved each step).
- **Maintainers of existing projects**, including projects partly built with AI *without* any method: the adoption engine installs the method next to existing code without touching it.

It is probably overkill for a one-line change you can review at a glance. The method itself recognises that: the Promptizer classifies requests as `question`, `small_change` or `substantial` and keeps the ceremony proportional.

## 3. Core concepts in one page

### The four roles (plus one optional)

```text
You ──► Promptizer ──► Prompter ──► Planner ──► (you approve) ──► Executor ──► you
         intake         technical     minimal                       one step
         + brief        prompt        plan                          + its check
```

| Role | Input | Output | Never does |
| --- | --- | --- | --- |
| **Promptizer** | Your request in plain language | Task Brief (`brief.rN.json`) | Plan or edit files |
| **Prompter** | Reviewed brief | Technical prompt with acceptance criteria and DONE WHEN (`prompt.rN.json`) | Plan or implement |
| **Planner** | Reviewed prompt | Smallest plan with atomic steps, checks, risk (`plan.rN.json`) | Implement or approve |
| **Executor** | *Approved* plan snapshot | One step done + its check run + report (`report.<step>.rN.json`) | Expand scope, skip checks, approve |
| **MCP Agent** (optional) | Your explicit request | External evidence with caveats | Decide, edit files, call other agents |

Agent files live in [agents/](../agents/); their rules come from the skills in [skills/](../skills/).

### Human-mediated handoffs

No agent ever starts another agent. **You** carry each artifact to the next role (a handoff button where your tool offers one, or `wf next <slug>` that prints the exact text to paste). This is deliberate: every transition is a point where a human can stop, correct or redirect.

### Artifacts and the envelope

Each handoff is a versioned JSON envelope (schema 2.0, `skills/agent-workflow/handoff.schema.v2.json`; schema 1.0 stays valid). Files are written per task:

```text
WORKFLOW_HANDOFFS/<task-slug>/
  brief.r1.json              Promptizer output
  prompt.r1.json             Prompter output
  plan.r1.json               Planner draft
  plan.r1.approved.json      written by YOU with `wf approve`
  report.S1.r1.json          Executor evidence for step S1
  report.S2.r1.json          ...
```

Revisions (`r1`, `r2`, …) are never overwritten: a change produces a new revision, so history is preserved.

### Content-bound approval

`wf approve` shows you the plan, asks for confirmation and writes `plan.rN.approved.json` with a SHA-256 digest of what you reviewed. If anyone edits steps, scope or criteria afterwards, validation fails. Approval is **human only**: agent files and the optional guard hooks forbid agents from running it.

### Risk levels

The Planner computes a risk level per step (LOW / MEDIUM / HIGH) following [approval-gate](../skills/approval-gate/SKILL.md). HIGH triggers (production data, security, irreversible operations…) need explicit approval evidence. Contiguous LOW-risk steps may be approved as a batch (2–5 steps in one Executor run).

### Independent review

The risk level also decides whether the work is reviewed before it is integrated, by a tool, an agent in a fresh session or a person that did not write it: LOW optional, MEDIUM by default, HIGH always. A MEDIUM plan without a review says why, and you read it before approving. Each round is a file in `WORKFLOW_HANDOFFS/<slug>/review/`; `check_review.py check <slug>` passes only when every changed file was reviewed in its present form and no important finding is open. The files are those the steps changed, taken from their reports; an edit made outside a step is not noticed. `check_review.py close <slug>`, after the last report, records that the work is finished: later tasks may then change the same files. It proves that the review is recorded and current, not that it was good. Each finding says whether a correction caused it: from round 3 such a defect asks for a different approach instead of another patch; from round 6 you may defer a pre-existing defect to an issue, and `check_review.py pending` keeps the work from being promoted until a later round fixes it. How it goes in practice: [The review, round by round](#the-review-round-by-round). Details: [independent-review](../skills/independent-review/SKILL.md).

### Context budget

Every prompt declares a context budget: hand over near **50%** of the window, stop at **60%** ([context-budget-tracking](../skills/context-budget-tracking/SKILL.md)). Each role reads only its own core skill plus one reference, not the whole method.

## 4. Installation

### Requirements

- Python **3.9+** for the `wf` command line (standard library only).
- Python **3.11+** and `jsonschema >= 4.23.0` for validation, approval and step preflight:

  ```sh
  python -m pip install -r requirements.txt
  ```

- An AI tool that can load custom agents / instructions / skills from the repository.

### Get the template

```sh
git clone https://github.com/arena-matteo/agent-workflow.git
cd agent-workflow
python skills/agent-workflow/wf.py version     # prints 2.2.1
python skills/agent-workflow/wf.py selftest    # unit tests + documentation consistency checks
```

Tip: define an alias so the rest of this guide reads naturally.

```sh
alias wf='python /path/to/agent-workflow/skills/agent-workflow/wf.py'
```

On Windows PowerShell: `function wf { python C:\path\to\agent-workflow\skills\agent-workflow\wf.py @args }`.

## 5. Bring the method into a project

There are three situations. `wf detect` tells you which one you are in.

```sh
cd /path/to/your-project
wf detect                      # read-only: what is installed, what to do next
```

| Your project | Command |
| --- | --- |
| Never had the method | `wf adopt` ([ADOPTION_GUIDE.md](../ADOPTION_GUIDE.md)) |
| Has any earlier version, also one before 1.5.0 or copied by hand | `wf upgrade` ([UPGRADE_GUIDE.md](../UPGRADE_GUIDE.md)) |
| You do not know | `wf detect`: it only reads, and recommends one of the two |

### 5.1 New or existing project without the method → `wf adopt`

```sh
wf adopt                       # dry run: shows every file it would write
wf adopt --apply               # performs it (backup + journal first)
```

What it does:

- copies agents, instructions and skills to where your tool loads them. Default layout `github`: `.github/agents`, `.github/instructions`, `.github/skills`. Use `--layout template` for the root layout, or name custom locations, for example `--agents-dir .claude/agents --skills-dir .claude/skills`;
- detects the project type from marker files and writes a **draft** `project-context.md` (never overwrites an existing one);
- records what it installed in `.agent-workflow/install.json`, so upgrades and uninstalls know which files it owns.

What it never does: edit project code, touch `WORKFLOW_HANDOFFS/`, or overwrite a file it does not own (conflicts become `<name>.new`).

Useful options: `--harness copilot` (tool aliases for the Copilot harness), `--with-hooks` (opt-in guard hooks), `--with-docs` (copies this documentation into `.agent-workflow/docs`), `--model Planner=<id>` (per-role model preference, nothing is pinned by default).

Full procedure: [ADOPTION_GUIDE.md](../ADOPTION_GUIDE.md).

### 5.2 Project that uses an older version → `wf upgrade`

```sh
wf upgrade                     # dry run
wf upgrade --apply
```

Files you modified locally are kept; the new template version is written next to them as `<file>.new` (or use `--on-conflict merge|replace`). In-flight tasks and schema 1.0 artifacts keep working. Details: [UPGRADE_GUIDE.md](../UPGRADE_GUIDE.md).

### 5.3 Work already in progress → `wf adopt-task`

If you started a task before adopting the method, record what exists as an evidence pack, then continue with the normal chain:

```sh
wf adopt-task my-feature --base main --note "started before adoption"
```

### Undo

```sh
wf rollback                    # dry run of restoring the last operation
wf rollback --apply            # byte-identical restore from the backup
wf uninstall --apply           # removes only unmodified files the engine installed
wf doctor                      # health check of the installed method
```

### 5.4 Fill in `project-context.md`

This short file is the **binding global context** every role reads. Start from the draft (or [project-context.example.md](../project-context.example.md)) and state:

- what the project is, its stack and its real check commands (test, lint, build);
- protected paths and frozen baselines the Executor must not touch;
- branching and commit rules;
- anything an agent must know before touching the code.

Keep it short: it is loaded by every role.

## 6. Running a task, end to end

The example uses the slug `add-export` and the `github` layout; adapt paths to yours.

### Step 1 — Describe the request to the Promptizer

Open your AI tool, select the **Promptizer** agent and describe the request in plain language: goal, context, constraints, expected result. The Promptizer classifies it, asks at most the blocking questions, and writes the Task Brief.

```text
WORKFLOW_HANDOFFS/add-export/brief.r1.json
```

Review it. If something is wrong, say so: you get `brief.r2.json`.

### Step 2 — Prompter

Start the **Prompter** with the brief (or paste the text of `wf next add-export`). It produces an English technical prompt: INTENT, CONTEXT, CONSTRAINTS, acceptance criteria, out-of-scope, context budget, DONE WHEN, recommended model category.

Check the acceptance criteria above all: they become the checks the Executor must pass.

### Step 3 — Planner

Start the **Planner** with the reviewed prompt. It verifies paths and checks, then writes the smallest plan: atomic steps, each with file scope, dependencies, one action, one deterministic check, and a risk level. Substantial tasks also get `THINK.md` (decisions) and `PLAN.md`.

Review checklist:

- every step is small and does one thing;
- every step has a check that can actually fail;
- paths exist; nothing outside the task's scope;
- risk levels make sense.

### Step 4 — You approve (human only)

In **your own terminal**:

```sh
wf approve WORKFLOW_HANDOFFS/add-export/plan.r1.json
```

It prints the plan and a digest, asks for confirmation, and writes `plan.r1.approved.json`. Non-interactive variant: `--confirm <first 8 chars of the digest>`; record who and why with `--approver` and `--statement`.

### Step 5 — Executor, one step per session

Start the **Executor** with the approved snapshot. For each step it runs:

```sh
wf step start  WORKFLOW_HANDOFFS/add-export/plan.r1.approved.json S1   # preflight + baseline
# ... the change itself ...
wf check       WORKFLOW_HANDOFFS/add-export/plan.r1.approved.json S1   # runs the approved check, stores evidence
wf report add-export --plan WORKFLOW_HANDOFFS/add-export/plan.r1.approved.json --step S1 --status PASS
wf step finish add-export                                               # changed paths, clears the marker
```

The report never invents a PASS: results come from the real check. The step ends with **PASS**, **FAIL** or **BLOCKED**.

- **PASS**: stop. Start a fresh Executor session for the next step (`wf next add-export` prints what to paste).
- **FAIL**: the Executor may try up to **5 correction cycles**, each based on evidence; then it stops and follows [feedback-loop](../skills/feedback-loop/SKILL.md) (outcomes R1–R6, possibly a human-approved replan).
- **BLOCKED**: something is missing or ambiguous; answer it or replan.

### The review, round by round

When the plan has a review step ([Independent review](#independent-review)), this is how it goes.

**Why.** Who writes the code also writes the checks, often with the same wrong assumption in both. So someone or something that did not write the work reads it. Two different things are involved:

- **the reviewer** (a review tool, an agent in a fresh session, or a person) looks for the defects and corrects nothing;
- **`check_review.py`** checks that the review is recorded, complete, current and that its rules were followed. It cannot say whether the review was good.

**A round**

1. `python skills/independent-review/check_review.py start <slug>` writes the round, with the files to read and the digest of each one: a file that changes afterwards must be read again.
2. You launch the reviewer on exactly those files. The Executor never launches it.
3. Every problem found is recorded as `important` (wrong result, lost data, security, broken behavior, an unmet criterion) or `minor`. From round 3 it also says where it comes from: `correction`, when the correction of another problem caused it, or `pre-existing`.
4. You are told the important ones; they are corrected, and the checks pass again.
5. The next round lists only what changed and what is still open. It ends when a round brings nothing important.
6. `check <slug>` gives the verdict; after the last report of the task, `close <slug>` records that the review is finished.

**Two rules keep it from going on for ever**

- **From round 3, change the approach.** When a correction causes an important problem, another patch is not enough: a later round records a different approach (`approach_change`), approved by you when it changes what you tried or the scope.
- **From round 6, you may defer.** An important problem that was already there, and does not stop the feature from being used, can go to an issue of your tracker. Only you decide it.

| Verdict | Exit | Meaning |
|---|---|---|
| `PASS` | 0 | Everything was reviewed as it is now, and nothing important is open (what you deferred is listed) |
| `PASS_WITH_RESERVATIONS` | 0 | The same, but a named person accepted something, for example a known problem |
| `FAIL` | 1 | Something was not reviewed or changed since, an important problem is not settled, or a rule was not followed |
| `BLOCKED` | 2 | It cannot be judged, for example because a record is incomplete or unreadable |

**Before a promotion**, for example from the test branch to `main`, run `python skills/independent-review/check_review.py pending`: it reads the reviews of every task and stops on what is deferred, unsettled or unreadable. Promote only when its exit code is 0.

When in doubt it blocks: a link to a folder inside a task, or a copy of a round kept under the same name, stops the promotion until you settle it. The message names the place.

Your part is to launch the reviewer, to decide on what is accepted or deferred, and to approve a new approach when asked. An agent never writes one of these decisions in your name unless you stated it. The complete rules are in [independent-review](../skills/independent-review/SKILL.md).

### Step 6 — Where am I?

```sh
wf status                      # list of tasks
wf status add-export           # artifacts, passed steps, retries, next action
wf next add-export             # who acts next, with the exact text to hand over
wf validate WORKFLOW_HANDOFFS/add-export/report.S1.r1.json --check-files
```

Commit `WORKFLOW_HANDOFFS/add-export/` with the code: it is the task's audit trail.

## 7. When something changes after delivery

A bug found in testing, a change request, or an evolution of work already planned or delivered is **never folded into a new feature task**. It follows the change path in [change-assurance](../skills/change-assurance/SKILL.md):

1. **Impact and replan**: a new plan revision with a deterministic insertion point; completed history is never rewritten. `wf replan <old approved plan> <new plan>` prints the skeleton of the diff.
2. **Safety net**: run the regression suite *before* the change (baseline) and *after* it (post), compared check by check. `wf run-suite` turns JUnit/TRX output into run files.
3. **Certificate**: `certify_change.py` recomputes eight gates from the persisted artifacts and returns `CERTIFIED`, `CERTIFIED_WITH_RESERVATIONS` or `NOT_CERTIFIED`.

```sh
python skills/change-assurance/certify_change.py WORKFLOW_HANDOFFS/add-export/change-record.r1.json
```

A full neutral walk-through of the normal path, a failed step and a late change: [INTEGRATED_FLOW_EXAMPLE.md](../INTEGRATED_FLOW_EXAMPLE.md).

## 8. Optional features

| Feature | When to use it | How |
| --- | --- | --- |
| Guard hooks (preview, fail-open) | You want the tool itself to block agents from running human-only commands or editing outside the active step | `wf hooks install --apply`, `wf hooks status`; reference: `skills/agent-workflow/references/hooks.md` |
| Copilot harness rendering | Your tool uses Copilot tool aliases and has no handoff buttons | `wf render-agents --harness copilot --out <dir>` |
| Per-role model preference | You want, for example, a powerful model for the Planner and a light one for the Promptizer | `wf adopt --model Planner=<id>`; guidance in [model-selection](../skills/model-selection/SKILL.md) |
| LOW-risk batch | 2–5 contiguous trivial steps | Declared by the Planner in `payload.execution`, approved with the plan; [orchestration-guide](../skills/orchestration-guide/SKILL.md) |
| Parallel sub-agents | Independent steps, explicit user authorization | [multi-agent-scalability](../skills/multi-agent-scalability/SKILL.md) |
| MCP Agent | You need external evidence (docs, tickets, APIs) | Invoke it yourself; it returns data and caveats only |
| Audit log | You want an append-only event trail | [audit-logging](../skills/audit-logging/SKILL.md) |

## 9. Command reference (summary)

Run `wf <command> -h` for every option. Exit codes: `0` ok, `1` findings / verification failed, `2` blocked or usage error.

| Group | Commands |
| --- | --- |
| Task artifacts | `wf new`, `wf migrate`, `wf validate` |
| Approval (human only) | `wf approve` |
| Step flow (Executor) | `wf step start`, `wf check`, `wf report`, `wf step finish`, `wf step status` |
| Orientation | `wf status`, `wf next` |
| Independent review | `check_review.py start`, `check_review.py check`, `check_review.py close`, `check_review.py pending` |
| Change assurance | `wf replan`, `wf run-suite`, `certify_change.py` |
| Install engine | `wf detect`, `wf adopt`, `wf upgrade`, `wf adopt-task`, `wf rollback`, `wf uninstall`, `wf doctor` |
| Harness | `wf hooks`, `wf render-agents` |
| Maintenance | `wf selftest`, `wf manifest`, `wf version` |

Full table with arguments: `skills/agent-workflow/references/tooling.md`.

## 10. FAQ

**Do I have to use all four roles for every request?**
No. A `question` is answered directly; a `small_change` gets a minimal plan; only `substantial` tasks get the full THINK/PLAN treatment. Approval before execution is the one thing that is never skipped.

**Can an agent approve its own plan?**
No. Approval is a human-only operation by rule in every agent file, enforced by the optional guard hooks, and the approval file records the approver and a digest of the reviewed content.

**Why one step per Executor session?**
Small sessions keep the context small and the evidence clear. If a step fails, nothing dependent has been built on top of it.

**Does it work with my AI tool?**
If your tool can load agent/instruction/skill Markdown files from configurable folders, yes. Use `--layout` or the `--agents-dir` / `--instructions-dir` / `--skills-dir` options to put files where it reads them.

**Does it change my code when I adopt it?**
No. Adoption writes only the method's files, keeps a backup and a journal, and can be rolled back byte for byte.

**What should I commit?**
The installed method files, `project-context.md` and `WORKFLOW_HANDOFFS/`. Ignore `.agent-workflow/backup/`.

**Can I customise the agents or skills?**
Yes, but treat changes to the method as their own task with an explicit scope. Upgrades keep your modified files and write the new version next to them.

## 11. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `wf validate` reports BLOCKED | Python < 3.11 or jsonschema missing: `python -m pip install -r requirements.txt`; `wf doctor` checks the environment |
| `wf step start` refuses the plan | You passed the draft, not `plan.rN.approved.json`, or the plan was edited after approval (digest mismatch): re-review and approve a new revision |
| Validation fails after editing an approved plan | Expected: approvals are bound to content. Create `plan.r(N+1).json` and approve it |
| `wf adopt` wrote `something.new` files | A file with the same name existed and is not owned by the engine; merge by hand, then delete the `.new` file |
| An agent says "validation NOT RUN" | Promptizer, Prompter and Planner have no terminal; run `wf validate` yourself or let the Executor run its preflight |
| The context window is filling up | Hand over at ~50%, stop at 60%: write the handoff summary and continue in a fresh session |
| Windows: replace/delete errors during writes | A scanner or sync client held the file; `wf` retries briefly, run the command again if it persists |

## 12. Where to go next

- Understand every design choice: [ARCHITECTURE.md](../ARCHITECTURE.md)
- Decide in doubtful cases: [OPERATIONS_GUIDE.md](../OPERATIONS_GUIDE.md)
- What changed between versions: [CHANGELOG.md](../CHANGELOG.md)
- Contribute to this repository: [CONTRIBUTING.md](../CONTRIBUTING.md)
