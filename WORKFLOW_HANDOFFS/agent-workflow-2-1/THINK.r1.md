# THINK: agent-workflow-2-1, revision 1

## Request

Owner, 2026-12-17: upgrade the method to 2.1.0, with the independent review by default, and Semola Code right after it; try it here before it goes to `main` of agent-workflow.

## Evidence

- The method 2.1.0 is in `env/dev` of agent-workflow (PR #5, commit 4ee57f7).
- `wf upgrade` as a dry run on this project: 4 files added, 10 replaced, 88 unchanged, no conflict, 709 task records untouched. The same upgrade on a copy passed the selftest, and `wf rollback` restored every file.
- Schemas, validator, approvals and certifier are byte-identical: earlier plans and certificates stay valid.

## Decisions

1. Use `wf upgrade`, run with `--apply` by the owner: installing a method is a human action. No installed file is edited by hand.
2. This project keeps its stricter rule: a review on every task, fix or change pull request, whatever the risk. From 2.1.0 the review is recorded with `check_review.py` when the plan has a review step, which new plans have.
3. `project-context.md` gets the "Independent review" line of the method's example, with this project's rule, and the new version number; rule 7 of `CONTRIBUTING.md` names the record. Earlier plans are not changed.
4. The work is reviewed with its own rule: step S3, recorded in `review/`. The method's files were already reviewed in agent-workflow: here the review checks that they equal the template and reads what this project adds.
5. No promotion to `main`: the owner decides after the trial on a roadmap task.

## Risk

HIGH: more than 10 files, and the protected paths `agents/` and `skills/`. The app does not change. Rollback: `wf rollback --apply` before the commit, revert of the squash commit afterwards.
