# Upgrade report

- Operation: upgrade (agent-workflow 2.0.0, from 1.5.2)
- Layout: template (agents `agents`, instructions `instructions`, skills `skills`, context `project-context.md`)
- Harness: local
- Earlier install detected: 1.5.2 (32 pristine, 0 modified, 0 missing of 32 known files)
- Generated: 2026-12-08T13:08:40Z
- Backup: `.agent-workflow/backup/20261208T130840Z/` (undo with `wf rollback --apply`)

## Result

Summary: add 66, block-update 1, noop 3, remove-obsolete 1, replace 28

- Added: 66
- Conflicts: 0
- Replaced or updated: 29
- Kept: 0
- Removed: 1
- Already up to date: 3

## Added (66)

- `skills/adoption-upgrade/SKILL.md` (skill): new file
- `skills/agent-workflow/handoff.example.v2.json` (skill): new file
- `skills/agent-workflow/handoff.schema.v2.json` (skill): new file
- `skills/agent-workflow/harness/profiles.json` (skill): new file
- `skills/agent-workflow/hooks/hooks.example.json` (skill): new file
- `skills/agent-workflow/hooks/workflow_guard.py` (skill): new file
- `skills/agent-workflow/references/envelope.md` (skill): new file
- `skills/agent-workflow/references/hooks.md` (skill): new file
- `skills/agent-workflow/references/tooling.md` (skill): new file
- `skills/agent-workflow/references/validation.md` (skill): new file
- `skills/agent-workflow/templates/brief.template.json` (skill): new file
- `skills/agent-workflow/templates/plan.template.json` (skill): new file
- `skills/agent-workflow/templates/prompt.template.json` (skill): new file
- `skills/agent-workflow/templates/report.template.json` (skill): new file
- `skills/agent-workflow/tests/test_audit_log.py` (skill): new file
- `skills/agent-workflow/tests/test_common.py` (skill): new file
- `skills/agent-workflow/tests/test_discovery.py` (skill): new file
- `skills/agent-workflow/tests/test_guard.py` (skill): new file
- `skills/agent-workflow/tests/test_install.py` (skill): new file
- `skills/agent-workflow/tests/test_layout.py` (skill): new file
- `skills/agent-workflow/tests/test_legacy_parity.py` (skill): new file
- `skills/agent-workflow/tests/test_render_agents.py` (skill): new file
- `skills/agent-workflow/tests/test_runner.py` (skill): new file
- `skills/agent-workflow/tests/test_scaffold.py` (skill): new file
- `skills/agent-workflow/tests/test_status.py` (skill): new file
- `skills/agent-workflow/tests/test_validate_handoff.py` (skill): new file
- `skills/agent-workflow/tests/test_wf_cli.py` (skill): new file
- `skills/agent-workflow/tests/test_workflow_state.py` (skill): new file
- `skills/agent-workflow/wf.py` (skill): new file
- `skills/agent-workflow/wflib/__init__.py` (skill): new file
- `skills/agent-workflow/wflib/cmd_core.py` (skill): new file
- `skills/agent-workflow/wflib/common.py` (skill): new file
- `skills/agent-workflow/wflib/digest.py` (skill): new file
- `skills/agent-workflow/wflib/discovery.py` (skill): new file
- `skills/agent-workflow/wflib/frontmatter.py` (skill): new file
- `skills/agent-workflow/wflib/hooks_cmd.py` (skill): new file
- `skills/agent-workflow/wflib/inst_apply.py` (skill): new file
- `skills/agent-workflow/wflib/inst_blocks.py` (skill): new file
- `skills/agent-workflow/wflib/inst_detect.py` (skill): new file
- `skills/agent-workflow/wflib/inst_doctor.py` (skill): new file
- `skills/agent-workflow/wflib/inst_fs.py` (skill): new file
- `skills/agent-workflow/wflib/inst_match.py` (skill): new file
- `skills/agent-workflow/wflib/inst_model.py` (skill): new file
- `skills/agent-workflow/wflib/inst_plan.py` (skill): new file
- `skills/agent-workflow/wflib/inst_registry.py` (skill): new file
- `skills/agent-workflow/wflib/inst_report.py` (skill): new file
- `skills/agent-workflow/wflib/inst_scan.py` (skill): new file
- `skills/agent-workflow/wflib/inst_state.py` (skill): new file
- `skills/agent-workflow/wflib/inst_task.py` (skill): new file
- `skills/agent-workflow/wflib/install.py` (skill): new file
- `skills/agent-workflow/wflib/layout.py` (skill): new file
- `skills/agent-workflow/wflib/manifest.py` (skill): new file
- `skills/agent-workflow/wflib/render_agents.py` (skill): new file
- `skills/agent-workflow/wflib/runner.py` (skill): new file
- `skills/agent-workflow/wflib/scaffold.py` (skill): new file
- `skills/agent-workflow/wflib/scf_baseline.py` (skill): new file
- `skills/agent-workflow/wflib/scf_build.py` (skill): new file
- `skills/agent-workflow/wflib/scf_check.py` (skill): new file
- `skills/agent-workflow/wflib/scf_common.py` (skill): new file
- `skills/agent-workflow/wflib/scf_next.py` (skill): new file
- `skills/agent-workflow/wflib/scf_steps.py` (skill): new file
- `skills/agent-workflow/wflib/scf_suite.py` (skill): new file
- `skills/agent-workflow/wflib/scf_task.py` (skill): new file
- `skills/agent-workflow/wflib/selftest.py` (skill): new file
- `skills/agent-workflow/wflib/status.py` (skill): new file
- `skills/prompter/SKILL.md` (skill): new file

## Replaced or updated (29)

- `agents/executor.agent.md` (agent): pristine legacy 1.5.2; the template changed
- `agents/mcp-agent.agent.md` (agent): pristine legacy 1.5.2; the template changed
- `agents/planner.agent.md` (agent): pristine legacy 1.5.2; the template changed
- `agents/prompter.agent.md` (agent): pristine legacy 1.5.2; the template changed
- `agents/promptizer.agent.md` (agent): pristine legacy 1.5.2; the template changed
- `instructions/create-prompt.instructions.md` (instruction): pristine legacy 1.5.2; the template changed
- `instructions/mcp-integration.instructions.md` (instruction): pristine legacy 1.5.2; the template changed
- `skills/acceptance-criteria-checks/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/agent-workflow/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/agent-workflow/validate_handoff.py` (skill): pristine legacy 1.5.2; the template changed
- `skills/agent-workflow/workflow_state.py` (skill): pristine legacy 1.5.2; the template changed
- `skills/approval-gate/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/ask-questions/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/audit-logging/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/audit-logging/audit_log.py` (skill): pristine legacy 1.5.2; the template changed
- `skills/change-assurance/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/change-assurance/certify_change.py` (skill): pristine legacy 1.5.2; the template changed
- `skills/change-assurance/test_certify_change.py` (skill): pristine legacy 1.5.2; the template changed
- `skills/context-budget-tracking/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/context-efficiency/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/create-plan/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/feedback-loop/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/model-selection/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/multi-agent-scalability/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/orchestration-guide/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/task-patterns/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/usage-analysis/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `skills/validate-output/SKILL.md` (skill): pristine legacy 1.5.2; the template changed
- `.gitignore` (block): ignore .agent-workflow/backup/ (managed block)

## Removed (1)

- `skills/promptizer/prompter-system-instructions.md` (skill): obsolete since 2.0.0: renamed to skills/prompter (it holds the Prompter instructions)

## In-flight artifacts

in-flight artifacts untouched: 185 files (185 valid, 0 legacy/invalid)

## Next steps

1. Run `wf doctor` and your project's own checks.
2. Commit the updated files and `.agent-workflow/install.json`; `wf rollback` restores the previous state from `.agent-workflow/backup/`.
