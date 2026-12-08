# Hooks Reference — optional guard (preview)

Instructions guide a model but do not guarantee compliance. Where the harness supports **agent hooks** (a preview feature of the Copilot harness: VS Code with the Copilot session target, GitHub Copilot CLI) this method ships an optional guard that turns the most important rules into checks made before a tool runs. It is **off by default**, **fail-open** (any internal error means "no opinion", logged to `.agent-workflow/hook.log`), and a guardrail, not a sandbox: it inspects file-editing tools and the `wf` commands an agent tries to run, not arbitrary shell redirections.

## What it enforces

| Rule | Applies to | Effect |
| --- | --- | --- |
| R1 human-only commands | every agent when the repository-level hook is installed | Denies shell commands that run `wf approve`, `wf adopt\|upgrade\|rollback\|uninstall --apply`, or `wf hooks install`: they change approvals or the method itself and must be run by the human in their own terminal |
| R2 authoring roles | Promptizer, Prompter, Planner (agent-scoped hook) | May only **create new** files under `WORKFLOW_HANDOFFS/<slug>/`; editing an existing file, writing elsewhere, or touching `.agent-workflow/` is denied (`HANDOFF.md` may be rewritten). This gives harnesses without a "create only" tool the immutability of drafts |
| R3 Executor | Executor (agent-scoped hook) | May modify only paths inside the `allowed_paths` of the active step (from `WORKFLOW_HANDOFFS/<slug>/.active-step.json`, written by `wf step start`) and create new files under its task folder (reports, evidence, change runs). Without an active step only the task-folder creation is allowed: run `wf step start` first. Existing artifacts are immutable |
| R4 stop guard | Executor | If a step is still active and has no report, the agent is asked once or twice (never more than twice per marker) to produce the report and run `wf step finish` before stopping |

Outside a workflow session the guard does nothing: no `--role`, no active marker, no opinion.

## Installing

- With the engine: `wf adopt ... --harness copilot --with-hooks` (or `wf upgrade`) writes `.github/hooks/agent-workflow.json` (R1 for every agent) and renders the agent files with agent-scoped hooks (R2/R3/R4).
- By hand: `wf hooks install [--target DIR] [--skills-dir DIR] [--apply]` writes only the repository-level file (dry-run by default; human only). `wf hooks status` shows what is installed. `wf render-agents --harness copilot --with-hooks` renders the agent files.
- The Local harness (`--harness local`, the shipped agent files) has no hooks: the same rules stay instructions there.

## Tuning and limits

- `WF_GUARD_MODE=enforce` (default), `warn` (log the decision, allow), `off`. Set it in the environment of the session when a rule blocks legitimate work, then report the case.
- The guard reads the hook payload in either of the two documented formats (camelCase CLI style or VS Code-compatible snake_case); the field names it relies on are listed in `skills/agent-workflow/hooks/workflow_guard.py`. Preview formats may change: re-run `wf selftest` after updating the tool.
- It cannot see what a script does after it starts, and it does not parse `>`/`Set-Content`/`sed -i` redirections. The validator, the preflight and the approval digest remain the authoritative checks.
- Hooks run with the user's rights on the user's machine. Review `hooks/workflow_guard.py` before enabling it; policy-level hooks of an organization, if any, run in addition.
