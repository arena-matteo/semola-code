# Quick Start — Your First Workflow Task

Get your first task from intake to completion in 30 minutes.

## Prerequisites

- Access to your AI chat/agent tool
- A simple, well-defined task (not ambiguous)
- Python 3.9+ and `pip install -r requirements.txt` (jsonschema) for validation and approvals; `python skills/agent-workflow/wf.py doctor` checks the environment
- 30 minutes

Starting from a project that already exists, or one that uses an older version of the method? See [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md) and [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md) first.

## Step 1: Describe Your Request (5 minutes)

**In your AI chat/agent tool**, write your request in plain language:

```
I want to add a new field "subscription_tier" to the Account data model.

Context:
- Relational database
- Data model defined in src/models/account
- Existing migrations in db/migrations/

Constraints:
- Do not modify existing columns
- Must be backward compatible
- Needs migration file

Expected result:
- New field in schema
- Migration file created
- Schema tested
```

## Step 2: Intake — Load Promptizer (5 minutes)

**In your AI chat/agent tool**, load the Promptizer agent:

```
Load agent: Promptizer
Your request: [paste the request from Step 1]
```

**What Promptizer will do:**
1. Classify your request (small change ✅)
2. Ask clarifying questions (if needed)
3. Create a Task Brief
4. Offer to handoff to Prompter

**At this point**, you should see:
- Intent: "Add subscription_tier field to Account schema"
- Task Class: "small_change"
- Constraints: "No existing column changes, backward compatible"
- Expected Evidence: "Schema includes subscription_tier, migration created, tests pass"

✅ **Next:** Review the brief, then start the Prompter stage yourself and provide the brief as its input. Agents do not start other agents automatically.

---

## Step 3: Review Prompt (10 minutes)

Start the Prompter stage and provide the reviewed Task Brief.

**What you should see:**
- Technical prompt with INTENT/CONTEXT/CONSTRAINTS
- Acceptance criteria (observable, measurable)
- DONE WHEN condition
- Recommended model category (Auto, Lightweight, Versatile, or Powerful)

**Your job:** Review each section. Ask for changes if anything is wrong:

```
The prompt looks good, but I need to add one more constraint:
  - Must use UUID as the primary key type (not auto-increment)
```

Prompter will revise and re-ask.

**When satisfied:**
✅ **Next:** Start the Planner stage yourself and provide the reviewed prompt.

---

## Step 4: Approve Plan (10 minutes)

After you start Planner and provide the reviewed prompt, it prepares the plan for your review.

**What you should see:**
A step-by-step plan:

```
Step 1: Create migration file
  - File: db/migrations/20240101_add_subscription_tier
  - Check: Migration syntax validates (<migration validate command>)

Step 2: Add field to Account model
  - File: src/models/account
  - Check: Tests pass (<test command>)

Step 3: Verify backward compatibility
  - File: db/migrations/
  - Check: Existing records migrate correctly (<migration test command>)
```

**Your job:** Check that:
- [ ] All steps are small and atomic
- [ ] Each step has a clear check command
- [ ] File paths are correct
- [ ] No dependencies are missing
- [ ] No unrelated work is included

**If the plan looks good:**
✅ **Next:** Approve the exact plan revision yourself, in your own terminal (agents never run this command):

```text
python skills/agent-workflow/wf.py approve WORKFLOW_HANDOFFS/<slug>/plan.r1.json
```

It shows the plan, asks you to confirm, and writes `plan.r1.approved.json` bound to exactly what you reviewed. Approval is required before execution.

---

## Step 5: Execute — Run the Plan (variable time, usually 5–15 minutes)

Start the Executor stage yourself and provide the exact approved plan snapshot. `python skills/agent-workflow/wf.py next <slug>` prints who acts next and the exact text to paste.

**For each step** the Executor runs (see [tooling reference](./skills/agent-workflow/references/tooling.md)): `wf step start` (preflight and baseline), the change, `wf check` (the approved check, with evidence), `wf report` (report skeleton; real results only) and `wf step finish`.

**For each step:**

1. Executor reads the files
2. Makes the necessary change
3. Runs the check immediately
4. Reports PASS ✅ or FAIL ❌

**If PASS:**
- Record the step as complete.
- Stop the Executor stage. For the next step, use a fresh, user-mediated invocation with the approved plan and report.

**If FAIL:**
- Executor shows the error
- Executor attempts a fix (up to 5 tries)
- After 5 failures, stops and asks for help

**Example successful execution:**

```
✅ Step 1: Create migration file
   Created: db/migrations/20240101_add_subscription_tier
   Check: <migration validate command>
   Result: ✅ PASS

✅ Step 2: Add field to Account model
   Modified: src/models/account
   Check: <test command>
   Result: ✅ 12 tests passed

✅ Step 3: Verify backward compatibility
   Check: <migration test command>
   Result: ✅ PASS

🎉 All steps complete!
```

---

## Step 6: Done! 🎉

Your task is complete. Files are changed, tests pass, and the artifacts are your audit trail:

**Check these files:**
- `python skills/agent-workflow/wf.py status task-123` — what exists, which steps passed, retries, next action
- `WORKFLOW_HANDOFFS/task-123/plan.r1.approved.json` — your approved plan (content-bound)
- `WORKFLOW_HANDOFFS/task-123/report.step-1.r1.json` — evidence per step

---

## Troubleshooting

### "Promptizer asked me a question. What do I do?"

Answer the question directly in chat. It will refine the brief and ask for confirmation.

### "Prompter didn't understand my intent."

Say: "I need to clarify the prompt. Here's what's wrong: [specific feedback]"

Prompter will revise and re-ask for approval.

### "Executor failed with an error. What now?"

Executor will show the error and attempt to fix it up to 5 times.

**If it's a quick fix:** You can say "Here's the issue: [explanation]" and Executor will retry.

**If it's stuck:** Report to your team or move to a fresh session.

### "I found a bug or need a change after something was already implemented."

Describe it in the same task (keep the slug) and say it is a fix, change request, or evolution. The agents switch to the change path: impact analysis, a new plan revision with a regression baseline and post-change run, and a final quality certificate. See [skills/change-assurance/SKILL.md](./skills/change-assurance/SKILL.md).

### "I want to cancel or restart."

Just say "Stop" or "Start over" in chat. No problem—your audit log has the full history.

---

## Next Steps

After your first task:

- Read [ARCHITECTURE.md](./ARCHITECTURE.md) to understand the full workflow
- Read [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) for decision trees
- Read [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) for a worked example (normal flow, failed step, late change)
- Explore [INDEX.md](./INDEX.md) or [skills/](./skills/) for the canonical references

---

**Estimated time to first completed task: 30 minutes** ✨

## Quick Reference

| If you need to… | Start here |
|---|---|
| See failed-step handling and escalation | [feedback-loop skill](./skills/feedback-loop/SKILL.md) |
| Review or approve a plan safely | [approval-gate skill](./skills/approval-gate/SKILL.md) |
| Check context thresholds | [context-budget-tracking skill](./skills/context-budget-tracking/SKILL.md) |
| Decide step ordering and independence | [orchestration-guide skill](./skills/orchestration-guide/SKILL.md) |
| Review the work before integrating it | [independent-review skill](./skills/independent-review/SKILL.md) |
| Integrate a late fix, CR, or evolution | [change-assurance skill](./skills/change-assurance/SKILL.md) |
| See the integrated workflow example | [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) |
