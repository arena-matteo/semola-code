# m1-language-registry: change CR-001, revision 5: the points SonarQube is right about

Kind: fix. Baseline: `plan.r4.approved.json` (revision 4) and its PASS reports.

## Trigger

On 2026-12-31 every open bug and vulnerability that SonarQube reports on `env/dev` was read in the code: 51. For 42 the owner decided a written reason; 9 are to be corrected before the promotion to `main` (owner: no second exception to the rule). The approved plan of `sonarqube-promotion-check` leaves the corrections to this task, with the slow regular expressions among the minor points.

One task for all: the main defect is in the language detection, delivered here. The other files belong to m1-outline-json-xml, m1-terminal-panel, m1-themes and the CI; they enter the scope with the owner's approval of this plan.

## Evidence (2027-01-01)

**The 9 points**

| Where | Point |
| --- | --- |
| `src/lib/languages/detect.ts:134` | the first line `#!/usr/bin/env` followed by a very long word with many `=` |
| `src/lib/terminal/highlight.ts:68` | an expression whose alternatives are not grouped; the result is right today |
| `src/lib/languages/learning.ts:271` | `reduce` without an initial value; the list is never empty there |
| `ci.yml:97`, `ci.yml:211`, `release.yml:94` | `npm ci` lets packages run their own scripts |
| `ci.yml:186`, `ci.yml:260`, `release.yml:61` | `pip install` may run a package's setup script |

**The slow expressions**, measured with Node on one line made to be the worst case. Time grows with the square of the length:

| Expression | 1,000 | 2,000 | 4,000 characters |
| --- | --- | --- | --- |
| `detect.ts:134` | 2.2 ms | 7.8 ms | 31.1 ms |
| `line-builders.ts:88`, TOML table | 1.8 | 7.1 | 28.0 |
| `line-builders.ts:89`, TOML array of tables | 2.1 | 7.8 | 31.1 |
| `line-builders.ts:193`, comment after a value | 1.1 | 3.9 | 15.6 |
| `line-builders.ts`, `continues` (not reported, same kind) | 1.6 | 6.3 | 24.9 |
| `tree-builders.ts:331`, Markdown heading | 1.1 | 4.0 | 15.6 |
| `theme.ts:17`, name of a theme | 2.2 | 7.6 | 30.3 |

At 50,000 characters that is several seconds with the window blocked. The first six read the text of any file that is opened.

**Reported but left as they are**

- `line-builders.ts:91`, `214`, `218`: no growth measured on the lines tried. The review looks for a worse line; if one is found they are corrected here.
- `user-themes.ts:22`, `palettes.ts:44` and `46`: the step before leaves one `-` at a time, so there is no long run to read.
- `tree.ts:78`, `file.ts:8`, `root.ts:6`, `workspace.ts:88`: they read paths, whose length the system limits.
- `check-layers.mjs`, `rubyregex.py`, `workflow_guard.py`: development tools that read our own files; the last is in a protected folder.
- The style points (`parseInt`, a default parameter, a method that always returns the same value).

None of these blocks a promotion: they are code smells.

**Packages:** the only one with an install script is `fsevents`, optional, for macOS, used while developing. `psutil` and `jsonschema` are published as wheels for the systems of the CI.

## Decisions

1. **Same results, time in proportion to the length.** The detection reads the words after `env` one at a time. The outline and the theme name use expressions that cannot go back over the same spaces, or a plain loop.
2. **Tests first.** For each of the seven, a line of 100,000 characters must be read in less than a second: on today's code these tests fail (`evidence/V2.before.txt`). For each, old and new forms are also compared on many generated short lines, and give the same result; the comparison is in the evidence, and its telling cases become tests.
3. `highlight.ts`: the alternatives are grouped, with the same matches. `learning.ts`: the initial value is the first choice, which is what `reduce` takes today.
4. **CI and release:** `npm ci --ignore-scripts` in three places, `pip install --only-binary :all:` in three places. `release.yml` runs on the pull request of the promotion, because that one changes it: it is seen working there, before `main`.
5. **CHANGELOG:** one entry under Fixed.
6. **Independent review** of the changed files, recorded in `review/`, from revision 5 on.
7. **After the merge** the analysis of `env/dev` must no longer list the 9 points. It is looked at before the promotion, with `check_sonarqube.py`.

No check by hand from the owner: nothing changes on the screen; the proof is in the tests and the CI.

## Alternatives not chosen

- A reason in place of a correction for the detection: it is a real defect, and a real defect gets no reason.
- A limit on the length of the lines read: a second rule to explain, and the cause would stay.
- One task for each delivered feature: five plans and five pull requests for a few lines each.

## Impact (C2)

- **affected_paths:** `src/lib/languages`, `src/lib/outline`, `src/lib/terminal`, `src/app/commands`, `.github/workflows`, `CHANGELOG.md`.
- **expected_collateral:** `evidence`, `review` and `REQUEST.md` of this task.
- **Reopened:** S1 to S5, whose paths include an affected path; re-verified by V6-VERIFY.
- **Invariants:** detected languages, outline, theme names and terminal colors as today; no change to the back end, the IPC contract, dependencies, `layers.json`, settings or texts.

## Risk

MEDIUM: small changes in several features, and the way the CI installs its packages. Rollback: revert of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
