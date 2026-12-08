# Tooling Reference — the `wf` command line

`python skills/agent-workflow/wf.py <command>` (alias it as `wf` in your shell). Standard library only, Python >=3.9; `validate` additionally needs `jsonschema` (see `requirements.txt`). `wf <command> -h` prints the exact options. Exit codes: 0 ok, 1 findings or failed verification, 2 blocked or usage error. In an installed project the path is the one of your layout, e.g. `.github/skills/agent-workflow/wf.py`.

## Who runs what

| Command | Purpose | Run by |
| --- | --- | --- |
| `wf new <brief\|prompt\|plan\|report> <slug>` | Envelope skeleton: IDs, timestamp, predecessor link with real digest, approval pending; semantic fields stay `<FILL...>` | human or Executor |
| `wf validate <file> [--check-files] [--require-approved-plan] [--strict]` | Validate a handoff (same as `validate_handoff.py`) | human or Executor |
| `wf approve <plan draft>` | Show the plan, ask for confirmation, write the content-bound approved snapshot | **human only** (own terminal) |
| `wf migrate <draft>` | Convert an unapproved schema-1.0 draft into a new 2.0 revision | human |
| `wf step start\|finish\|status` | Preflight + baseline snapshot + active-step marker; computes `changed_paths` on finish | Executor |
| `wf check <plan> <step-id>` | Run the step's `command` criteria exactly as approved; store evidence | Executor |
| `wf report <slug> --plan <plan> --step <id>` | Report skeleton with plan digest, `changed_paths`, evidence refs; never invents PASS | Executor |
| `wf run-suite ... --junit\|--trx FILE` | Convert JUnit/TRX results into a change-assurance run file (no execution) | Executor |
| `wf replan <old plan> <new plan>` | Skeleton of the change record `replan` section from the real plan diff | Planner (via human) / Executor |
| `wf status [slug]`, `wf next <slug>` | State derived from the artifacts (without a slug: the list of tasks; `--json` for scripts); who does what next and the exact handoff text for tools without handoff buttons | anyone |
| `wf detect`, `wf adopt`, `wf upgrade`, `wf rollback`, `wf uninstall`, `wf adopt-task`, `wf doctor` | Adopt the method in an existing project, upgrade a previous version, evidence pack for in-flight work, health check (`skills/adoption-upgrade/SKILL.md`) | **human** (`--apply` is human only) |
| `wf manifest`, `wf selftest`, `wf version` | Maintenance of the template itself | maintainer |
| `wf hooks ...`, `wf render-agents ...` | Optional guard hooks and agent files per harness (`hooks.md`) | human |

Agents must never run `wf approve`, `wf adopt/upgrade/rollback/uninstall --apply` or `wf hooks install`: they change approvals or the method itself. With the optional hooks installed these commands are denied to agents; without hooks it is an instruction.

## Typical flows

```text
# human: start a task and prepare the chain (authoring agents fill the placeholders)
wf new brief report-export --objective "Add an export function"
wf next report-export                      # who does what next + copy-paste handoff text

# human: approve exactly what was reviewed (2.0)
wf approve WORKFLOW_HANDOFFS/report-export/plan.r1.json

# Executor: one step
wf step start WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json step-1
wf check      WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json step-1
wf report report-export --plan WORKFLOW_HANDOFFS/report-export/plan.r1.approved.json --step step-1 --cycles 0
wf validate   WORKFLOW_HANDOFFS/report-export/report.step-1.r1.json --check-files
wf step finish report-export
```

## Data the tools rely on

- Active-step marker `WORKFLOW_HANDOFFS/<slug>/.active-step.json`: plan path and digest, step id, `allowed_paths`, start time, baseline hashes. Read by `wf step finish`, `wf report` and the optional guard hook. `wf step start` warns when a newer approved plan supersedes the one you pass; `--force` replaces the marker of another step or a corrupt one. Changes are measured with git when available (staged ones included), otherwise only the paths of the step are watched. `.agent-workflow/hook-state.json` (counters of the stop guard) is bookkeeping and never counted as a changed path.
- Evidence files `WORKFLOW_HANDOFFS/<slug>/evidence/<step>.<criterion>.r<N>.json`, referenced from reports through `evidence_ref {path, sha256}` (checked by `--check-files`).
- `.agent-workflow/` (installed projects): `install.json` (version, layout, installed files and hashes), `base.zip`, `backup/<timestamp>/`, `discovery.json`, `adoption-report.md` and `upgrade-report.md` (written when an `--apply` changes something), and the optional `detectors.json` with your own project markers.
