# Agent Workflow — Navigation Index

## Start here

| Situation | Go to |
| --- | --- |
| I want to know what this is for and how to use it, end to end | [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) |
| I want to run my first task | [QUICKSTART.md](./QUICKSTART.md) (5 min) |
| My project already exists (even partly built without the method) | [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md) |
| My project uses an older version of the method | [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md) |
| I want to see the three paths end to end (normal, failed step, late change) | [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) |
| The Planner is confused / I need a decision | [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) (Decisions 1-12) |
| A step failed | [feedback-loop](./skills/feedback-loop/SKILL.md) (outcomes R1-R6) |
| Testing delivered work revealed a fix / CR / evolution | [change-assurance](./skills/change-assurance/SKILL.md) |
| I want the design reference | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| What changed between versions | [CHANGELOG.md](./CHANGELOG.md) |

## Documents

| File | Purpose |
| --- | --- |
| [README.md](./README.md) | Overview, roles, contracts, tooling, structure |
| [QUICKSTART.md](./QUICKSTART.md) | First task, step by step |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Design, roles, communication contract, state, failure and change paths |
| [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) | Decision trees |
| [INTEGRATED_FLOW_EXAMPLE.md](./INTEGRATED_FLOW_EXAMPLE.md) | Neutral end-to-end example with commands |
| [ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md), [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md) | Bring the method into a project, move an older installation to the current version |
| [CHANGELOG.md](./CHANGELOG.md) | Release history |
| [project-context.example.md](./project-context.example.md) | Model of the short global context file |

## Core files by role

| Role | Agent | Read |
| --- | --- | --- |
| Promptizer | [agents/promptizer.agent.md](./agents/promptizer.agent.md) | [agent-workflow](./skills/agent-workflow/SKILL.md) + [envelope reference](./skills/agent-workflow/references/envelope.md), `templates/brief.template.json`, [ask-questions](./skills/ask-questions/SKILL.md), [model-selection](./skills/model-selection/SKILL.md) |
| Prompter | [agents/prompter.agent.md](./agents/prompter.agent.md) | [prompter](./skills/prompter/SKILL.md), [envelope reference](./skills/agent-workflow/references/envelope.md), `templates/prompt.template.json`, [create-prompt instruction](./instructions/create-prompt.instructions.md) |
| Planner | [agents/planner.agent.md](./agents/planner.agent.md) | [create-plan](./skills/create-plan/SKILL.md), [approval-gate](./skills/approval-gate/SKILL.md), [orchestration-guide](./skills/orchestration-guide/SKILL.md), [envelope reference](./skills/agent-workflow/references/envelope.md), `templates/plan.template.json` |
| Executor | [agents/executor.agent.md](./agents/executor.agent.md) | [validation reference](./skills/agent-workflow/references/validation.md), [validate-output](./skills/validate-output/SKILL.md), [tooling reference](./skills/agent-workflow/references/tooling.md) |
| MCP Agent (optional) | [agents/mcp-agent.agent.md](./agents/mcp-agent.agent.md) | [mcp-integration instruction](./instructions/mcp-integration.instructions.md) |
| Reviewer (tool, agent or person) | | [independent-review](./skills/independent-review/SKILL.md) |
| Any (late change) | | [change-assurance](./skills/change-assurance/SKILL.md) |

## Skills (alphabetical)

| Skill | Purpose |
| --- | --- |
| [acceptance-criteria-checks](./skills/acceptance-criteria-checks/SKILL.md) | Turn vague criteria into executable checks (`kind`, `match`) |
| [adoption-upgrade](./skills/adoption-upgrade/SKILL.md) | Procedure for adopting the method in a project and upgrading an older installation |
| [agent-workflow](./skills/agent-workflow/SKILL.md) | Core protocol; references: [envelope](./skills/agent-workflow/references/envelope.md), [validation](./skills/agent-workflow/references/validation.md), [tooling](./skills/agent-workflow/references/tooling.md), [hooks](./skills/agent-workflow/references/hooks.md) |
| [approval-gate](./skills/approval-gate/SKILL.md) | Computed risk level, required approval evidence |
| [ask-questions](./skills/ask-questions/SKILL.md) | One focused blocking question |
| [audit-logging](./skills/audit-logging/SKILL.md) | Optional append-only event log |
| [change-assurance](./skills/change-assurance/SKILL.md) | Late fix/CR/evolution: impact, replan, safety net, quality certificate |
| [context-budget-tracking](./skills/context-budget-tracking/SKILL.md) | The single context threshold table (50% handoff, 60% stop) |
| [context-efficiency](./skills/context-efficiency/SKILL.md) | Techniques to reduce context |
| [create-plan](./skills/create-plan/SKILL.md) | Decompose into atomic steps |
| [feedback-loop](./skills/feedback-loop/SKILL.md) | Failed step: 5 cycles, outcomes R1-R6, human-approved replan |
| [independent-review](./skills/independent-review/SKILL.md) | Review of MEDIUM and HIGH risk work before integration, with a checked record |
| [model-selection](./skills/model-selection/SKILL.md) | Lightweight / Versatile / Powerful / Auto, per-role model preference |
| [multi-agent-scalability](./skills/multi-agent-scalability/SKILL.md) | Opt-in parallel sub-agents |
| [orchestration-guide](./skills/orchestration-guide/SKILL.md) | Step ordering, independence, LOW-risk batch |
| [prompter](./skills/prompter/SKILL.md) | Prompter system instructions |
| [task-patterns](./skills/task-patterns/SKILL.md) | Reusable plan templates |
| [usage-analysis](./skills/usage-analysis/SKILL.md) | Measure waste from artifacts, test one change at a time |
| [validate-output](./skills/validate-output/SKILL.md) | Check evidence against criteria before reporting |

## Tooling

`python skills/agent-workflow/wf.py --help` lists every command; the table with who runs what is in the [tooling reference](./skills/agent-workflow/references/tooling.md). Other scripts: `validate_handoff.py` (same as `wf validate`), `certify_change.py` (change certificate), `check_review.py` (independent review), `workflow_state.py` and `audit_log.py` (optional manual logs).

```text
wf validate <file> [--check-files] [--require-approved-plan] [--strict]    exit 0 valid | 1 invalid | 2 blocked
python skills/change-assurance/certify_change.py <change-record.rN.json> [--root DIR] [--task-dir DIR] [--write]   exit 0 certified | 1 not certified | 2 blocked
python skills/independent-review/check_review.py start|check|close <slug> [--dir DIR] [--root DIR]   exit 0 passed | 1 failed | 2 blocked
python skills/independent-review/check_review.py pending [<slug>]   exit 0 none | 1 deferred or unsettled findings to fix before a promotion | 2 blocked: do not promote either
wf selftest [--quick]                                                       unit tests + documentation checks
```

## Key concepts

- **Task classes:** question (answer directly), small change (1 file, 1 step), substantial (3+ files, 5+ steps, Think/Plan artifacts).
- **Check kinds:** `command` (deterministic command with an expected result, optionally a machine-checkable `match`) or `observation` (manual checklist, last resort).
- **Step status:** `PASS`, `FAIL`, `BLOCKED`; failed or blocked steps follow the feedback loop.
- **Context thresholds:** below 50% proceed; 50-59% finish the deliverable, write `HANDOFF.md`, stop; 60% or more stop and resume in a fresh session.
- **Golden rule:** every transition is manual; approval is human, bound to the exact plan revision (and, in 2.0, to its content).

## Troubleshooting

| Problem | Solution |
| --- | --- |
| "I don't know what to do next" | `wf next <slug>`, then [OPERATIONS_GUIDE.md](./OPERATIONS_GUIDE.md) |
| "What is the right check command?" | [acceptance-criteria-checks](./skills/acceptance-criteria-checks/SKILL.md) |
| "The task uses too much context" | [context-efficiency](./skills/context-efficiency/SKILL.md) |
| "I need to roll back my changes" | The rollback in the plan's `decision_record`; outcomes R5/R6 of [feedback-loop](./skills/feedback-loop/SKILL.md) |
| "I want to run steps in parallel" | [orchestration-guide](./skills/orchestration-guide/SKILL.md) (independence, LOW-risk batch); simultaneous sub-agents only via the opt-in [multi-agent-scalability](./skills/multi-agent-scalability/SKILL.md) |
| "The validator says BLOCKED" | Python or jsonschema is missing: `wf doctor`, then `pip install -r requirements.txt` (with authorization) |
| "The upgrade left `.new` files" | [UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md), section 4 |
| "Adoption or upgrade went wrong" | `wf rollback --target <project> --apply` |
