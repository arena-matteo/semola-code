# THINK: agent-workflow-2-2-1, revision 1

## Request

Owner, 2026-12-23: go on with point 2 of the roadmap: Semola Code to agent-workflow 2.2.1, with rule 7, the promotion gate and the documentation that names the version or describes the review and the promotion.

## Evidence

- The template is agent-workflow at tag v2.2.1 (d94c0fa). This project has 2.1.0.
- `wf upgrade` as a dry run here: 14 files replaced, 88 unchanged, no conflict, 715 task records untouched.
- The same upgrade applied to a copy: selftest OK (886 tests, 48 skipped), doctor 0 problems, the certifier's 27 tests pass, `check_review.py pending` prints none, and the closed review of `agent-workflow-2-1` still passes, also with reservations forbidden. The rollback was only shown there, not applied.
- `agent-workflow-docs/` is still the documentation of 2.0.0: `wf upgrade` does not manage it, and the upgrade to 2.1.0 left it behind. Its files equal old versions of the template, without local changes.
- No review record of this branch has an accepted or deferred finding.

## Decisions

1. The owner runs `wf upgrade --apply`: installing a method is a human action. No installed file is edited by hand.
2. `.agent-workflow/review.json` with `{"forbid_reservations": true}`: the project already says that an important finding is never settled as accepted; from 2.2.0 a command can enforce it. It also refuses files accepted without a review of their last form. The owner writes it, between S1 and S2, with no step active, as the method asks.
3. `agent-workflow-docs/` becomes a plain copy of the documents of tag v2.2.1, with the new `docs/USER_GUIDE.md`, which its README and INDEX link to.
4. Project texts. `project-context.md`: version, history, reviewer, rules 1 and 2 of the rounds, deferred findings to the GitHub issues of this repository, the gate, reservations forbidden by the setting. `CONTRIBUTING.md`: rule 7 (the review goes before the owner's own check, as the method now asks) and the gate before a promotion. `README.md` and `docs/ROADMAP.md`: the gate where they describe the promotion. `CHANGELOG.md`: the entry on the method.
5. The work is reviewed with its own rule: step S3. The installed and copied files were reviewed in agent-workflow: here the review checks that they equal the tag and reads what this project writes.
6. Out of scope: T31 and its finding R20, the pty tests on macOS, the promotion to `main`.

## Risk

HIGH: more than 10 files, and the protected paths `agents/` and `skills/`. The app does not change. The branch of T31 also changes `README.md`, `CHANGELOG.md` and `docs/ROADMAP.md`: a conflict there is possible when it resumes. Rollback: `wf rollback --apply` before the commit, revert of the squash commit afterwards.
