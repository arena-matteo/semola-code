# Upgrade report

- Operation: upgrade (agent-workflow 2.1.0, from 2.0.0)
- Layout: template (agents `agents`, instructions `instructions`, skills `skills`, context `project-context.md`)
- Harness: local
- Generated: 2026-12-18T10:52:13Z
- Backup: `.agent-workflow/backup/20261218T105213Z/` (undo with `wf rollback --apply`)

## Result

Summary: add 4, noop 88, replace 10

- Added: 4
- Conflicts: 0
- Replaced or updated: 10
- Kept: 0
- Removed: 0
- Already up to date: 88

## Added (4)

- `skills/agent-workflow/tests/test_check_review.py` (skill): new file
- `skills/independent-review/SKILL.md` (skill): new file
- `skills/independent-review/check_review.py` (skill): new file
- `skills/independent-review/review-record.example.json` (skill): new file

## Replaced or updated (10)

- `agents/executor.agent.md` (agent): pristine the last install (2.0.0); the template changed
- `agents/planner.agent.md` (agent): pristine the last install (2.0.0); the template changed
- `skills/adoption-upgrade/SKILL.md` (skill): pristine the last install (2.0.0); the template changed
- `skills/agent-workflow/SKILL.md` (skill): pristine the last install (2.0.0); the template changed
- `skills/agent-workflow/references/validation.md` (skill): pristine the last install (2.0.0); the template changed
- `skills/agent-workflow/tests/test_install.py` (skill): pristine the last install (2.0.0); the template changed
- `skills/agent-workflow/wflib/inst_plan.py` (skill): pristine the last install (2.0.0); the template changed
- `skills/approval-gate/SKILL.md` (skill): pristine the last install (2.0.0); the template changed
- `skills/change-assurance/SKILL.md` (skill): pristine the last install (2.0.0); the template changed
- `skills/create-plan/SKILL.md` (skill): pristine the last install (2.0.0); the template changed

## In-flight artifacts

in-flight artifacts untouched: 711 files (711 valid, 0 legacy/invalid)

## Next steps

1. Run `wf doctor` and your project's own checks.
2. Commit the updated files and `.agent-workflow/install.json`; `wf rollback` restores the previous state from `.agent-workflow/backup/`.
