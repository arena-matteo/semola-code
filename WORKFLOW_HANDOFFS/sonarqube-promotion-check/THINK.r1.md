# THINK: sonarqube-promotion-check, revision 1

## Request

Owner, 2026-12-23: for projects that build an application, a check on the SonarQube side every time a new version is about to reach `main`; Semola Code first. The general rule is in the owner's setup notes and in [ai-dev-lessons](https://github.com/arena-matteo/ai-dev-lessons/blob/main/git-branching-ci.md): the analysis is of the exact commit to promote, its quality gate has passed, and every open bug or vulnerability is fixed or has a written reason.

## Evidence (2026-12-23)

- SonarQube Cloud analyses `arena-matteo_semola-code` by itself: `env/dev`, its main branch there, and each pull request. The project is public, and the queries below need no credentials.
- The first analysis of `env/dev` (3c4df00): 40 vulnerabilities, 12 bugs, 0 security hotspots. **The quality gate is `NONE`, "not computed"**. The one of PR #91 is `OK`, with no new problem.
- The 52 by folder: `scripts` 26, `skills` 9, `src` 8, `.github` 6, `src-tauri` 2, `WORKFLOW_HANDOFFS` 1.
- **A naive check would pass for the wrong reason.** `issues/search` answers "0 issues" with HTTP 200 for a project that does not exist. `project_analyses/search` answers 404 for a wrong project or branch, and gives the commit of the last analysis.
- A throwaway prototype on the real data:

| Case | Result |
| --- | --- |
| `env/dev`, its analysed commit | exit 1: gate `NONE`, 52 open (read in 3 pages) |
| an older commit | exit 2: the last analysis is of another commit |
| a wrong project, a wrong branch | exit 2: 404 |
| a reason for all 52 | exit 1: the gate is still `NONE` |

- In a promotion the head of the pull request is the tip of `env/dev`, so its analysis is the one of the branch.
- Some findings are real. Regular expressions of the app on lines of 50,000 characters made on purpose take from 1.5 to 3 seconds.

## Decisions

1. **Script** `scripts/ci/check_sonarqube.py COMMIT [--wait SECONDS]`, standard library only, no token. It reads `env/dev` of the project named in the reasons file.
   - Exit 0: the last analysis is of COMMIT, the gate is `OK`, and every open bug, vulnerability and hotspot to review has a reason.
   - Exit 1: it is of COMMIT, but the gate is not `OK` (`NONE` included) or something open has no reason. It lists each one with rule, file, line and key.
   - Exit 2, nothing can be judged: another commit was analysed (after waiting up to `--wait`), no answer, an answer in an unexpected form, fewer findings read than announced, a reasons file that cannot be read.
   - The analysis is looked at again at the end: if a new one came meanwhile, exit 2.
2. **Reasons in the repository**, `scripts/ci/sonarqube_reasons.json`, not in SonarQube: they pass through a pull request and its review, and stay if the service is left. Each reason has a text, who decided, the date, and the exact keys of the findings it covers, with rule and file. No patterns: a new finding is never covered by an old reason. A key that is no longer open is printed as a note.
   - A reason says why it is **not a defect here**. A real defect gets no reason: it stays open and blocks the promotion until it is fixed. A security problem is never excused (rule 7 of `CONTRIBUTING.md`).
3. **Two moments, one script.** A CI job `sonarqube`, only on pull requests into `main`, which waits up to 10 minutes for the analysis; and by hand right before the merge of a promotion, next to `check_review.py pending`. Pull requests into `env/dev` get no new job: SonarQube already comments on them.
4. **It must be seen failing on GitHub:** a draft pull request from this branch into `main`, titled as a trial, closed after the run and never merged. The job must be red because `env/dev`'s analysis is of another commit.
5. **First pass on the 52 findings.** Each is read in the code and put in one of two groups: not a defect here (a reason) or to be fixed (stays open). The owner answers on the whole list before it is recorded.
   - **No fix in this task:** corrections to delivered code follow change-assurance, in their own task. So at the end the check is expected to be red on `env/dev`, with exactly the findings to fix; that task turns it green.
6. **Texts:** `CONTRIBUTING.md` (promotion), `README.md` (jobs, merge rule), `project-context.md`, `CHANGELOG.md`.

## Limits that stay

- The analysis judges what SonarQube knows; it replaces neither the review nor the tests. Code smells are not blocking; the slow regular expressions among them go in the task of the fixes.
- If SonarQube Cloud is down, a promotion waits (exit 2).
- Like the other checks, it stops the owner only as a working rule until it is a required check on GitHub, a setting of the owner.

## To be seen during the work

- **U1.** Whether the gate of `env/dev` is computed from the second analysis on (the first one after PR #91 is merged). If it stays `NONE`, the owner must choose the "new code" period in SonarQube; the check stays red until then, and the Executor says so.
- **U2.** Whether a commit with `[skip ci]` is analysed. If not, the check answers exit 2 and the next commit solves it.

## Order

After PR #91 is merged: both change `CHANGELOG.md`, and its merge gives U1 its answer. `env/dev` is merged into this branch before S1.

## Alternatives not chosen

- The gate alone: it looks at new code only, and today it says nothing.
- Marking the findings in the SonarQube site: outside the review and the history of the project, and it needs the owner's login or a token.
- Excluding `scripts/`, `skills/` or `WORKFLOW_HANDOFFS/` from the analysis: also hides future problems.
- The scanner inside our CI: a token to keep, and it cannot run together with the automatic analysis.

## Risk

MEDIUM: 8 files, configuration of the CI, a call to an outside service that sends only the public name of the project. The app does not change. A wrong refusal delays a promotion, never the app. Rollback: revert of the squash commit; nothing is left behind.
