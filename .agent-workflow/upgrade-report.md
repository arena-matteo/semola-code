# Upgrade report

- Operation: upgrade (agent-workflow 2.2.1, from 2.1.0)
- Layout: template (agents `agents`, instructions `instructions`, skills `skills`, context `project-context.md`)
- Harness: local
- Generated: 2026-12-23T08:11:11Z
- Backup: `.agent-workflow/backup/20261223T081111Z/` (undo with `wf rollback --apply`)

## Result

Summary: noop 88, replace 14

- Added: 0
- Conflicts: 0
- Replaced or updated: 14
- Kept: 0
- Removed: 0
- Already up to date: 88

## Replaced or updated (14)

- `agents/executor.agent.md` (agent): pristine the last install (2.1.0); the template changed
- `agents/planner.agent.md` (agent): pristine the last install (2.1.0); the template changed
- `skills/adoption-upgrade/SKILL.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/SKILL.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/references/validation.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/tests/test_check_review.py` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/tests/test_install.py` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/wflib/inst_plan.py` (skill): pristine the last install (2.1.0); the template changed
- `skills/agent-workflow/wflib/install.py` (skill): pristine the last install (2.1.0); the template changed
- `skills/approval-gate/SKILL.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/create-plan/SKILL.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/independent-review/SKILL.md` (skill): pristine the last install (2.1.0); the template changed
- `skills/independent-review/check_review.py` (skill): pristine the last install (2.1.0); the template changed
- `skills/independent-review/review-record.example.json` (skill): pristine the last install (2.1.0); the template changed

## In-flight artifacts

in-flight artifacts untouched: 717 files (717 valid, 0 legacy/invalid)

## Next steps

1. Run `wf doctor` and your project's own checks.
2. Commit the updated files and `.agent-workflow/install.json`; `wf rollback` restores the previous state from `.agent-workflow/backup/`.
