# THINK: reviewed-files-check, revision 1

## Request

Owner, 2026-12-23: a check in the CI that the files a pull request merges are the files that the review read, before T31 resumes. Every changed file, except the task records, must have the digest recorded by the last review round that read it; the check fails for a file changed after the closing and for a file in no round. In the same task, the eight minor findings G29-G36 of `agent-workflow-2-2-1`. Why: https://github.com/arena-matteo/agent-workflow/issues/20. It is tried here first, then on T31; if it works it goes to agent-workflow with its own tests.

## Evidence

- `check_review.py` compares digests only for work that is not closed, and reads the project folder, not a commit (its SKILL, Limits).
- A throwaway prototype, which reused the functions of `check_review.py`, was run in a scratch clone on real history:

| Case | Files outside the records | Result |
| --- | --- | --- |
| PR #88 (method 2.1.0) | 19 | all as reviewed |
| PR #89 (method 2.2.1) | 33 | 1 in no round: `.agent-workflow/review.json`, written by the owner between two steps |
| T31 branch alone | 36 | all as reviewed |
| T31 merged with the present `env/dev` | 36 | 3 differ from the review: `CHANGELOG.md`, `README.md`, `docs/ROADMAP.md`, joined by git without a conflict |

- The last two rows show that comparing the head commit of the branch is not enough: T31 would pass, and a content that nobody reviewed would be merged.
- For a pull request, `actions/checkout` checks out the merge commit that GitHub prepares; its first parent is the tip of the target branch.
- The jobs of a run can be read with `gh run view`. The token in use cannot read or change the protection settings of the branches.

## Decisions

1. **Script** `scripts/ci/check_reviewed_files.py BASE`, standard library only. It compares BASE with the checked-out commit. Without arguments it prints its usage and exits 2.
   - It imports the digest, the reading of the rounds and the list of what is a task record from `skills/independent-review/check_review.py`: one definition of each, and no change to the protected path.
   - It uses the review folders in which the change adds or modifies a round, without those declared replaced in `review-folders.json`. Rounds of other tasks do not count.
   - A file passes when the last round that names it, in one of those folders, has its digest (`null` for a deleted file) and does not say `"reviewed": false`. A renamed file counts as one deleted and one added.
   - A file `excluded` by the review passes and is printed with its reason, for the person who reads the output.
   - Exit 0: all as reviewed, or only task records changed. Exit 1: it lists each file as "changed after its last review" or "in no review round", with its present digest and what to do (a new round that names it). Exit 2, nothing can be judged: BASE is not an ancestor of the commit (update the branch first), uncommitted files (the marker of the active step aside), a round that cannot be read.
2. **What is compared is the result of the merge**, not only the head of the branch. This is stricter than the request, because of the T31 case; for a file that only the pull request changed the two are the same. The job passes the first parent of the merge commit as BASE.
3. **A job of its own**, `reviewed-files`, only for pull requests into `env/dev`. Promotions have no review of their own and keep `check_review.py pending`. It stays apart from `handoffs`, so that before the review it can be red without hiding the result of the others.
4. **It must be seen failing on GitHub** before it is trusted: a draft pull request is opened before the review, when every file is in no round.
5. **Texts.** The rule by hand in `CONTRIBUTING.md` becomes the principle, the check and its limits. The findings:

| Finding | File | Change |
| --- | --- | --- |
| G29 | `README.md` | `[skip ci]` never on the last commit of a pull request nor in a squash message |
| G30 | `SECURITY.md` | the branch of a fix is public at once; promotion and its gate before the release |
| G31 | `CONTRIBUTING.md` | the required checks among the protections |
| G32 | `CONTRIBUTING.md` | `pending` leaves out the open minor findings |
| G33 | `CONTRIBUTING.md` | the exceptions: task records, files excluded with a reason |
| G34 | `README.md` | the required checks do not stop the owner, who is an administrator |
| G35 | `CONTRIBUTING.md` | edits made outside a step: now noticed by the check |
| G36 | `project-context.md` | a security fix to delivered work goes in its own task |

   The owner put them in this task, so they do not take the change-assurance path. The closed review of `agent-workflow-2-2-1` is not edited: this table is the link.

## Limits that stay

- If `env/dev` moves after the run, the run is out of date. Running the script by hand right before the merge shows it (exit 2).
- It does not judge the findings (that is `check` and `pending`), nor whether the review was good.
- A change of the file mode alone is not noticed, nor a later change to an `excluded` file, because the review keeps no digest of it.
- It stops the owner only as a working rule. Making it a required check on GitHub is a setting for the owner to change, suggested after the trial on T31.

## Out of scope

`skills/` and agent-workflow; T31 (its plan r2 needs `env/dev` merged into the branch and a round on the three files above); the settings of GitHub; the promotion to `main`.

## Risk

MEDIUM: 8 files, configuration of the CI. The app does not change. The job reads only, with no secrets. A wrong refusal blocks a merge, never the app. Rollback: revert of the squash commit; no data or setting is left behind.
