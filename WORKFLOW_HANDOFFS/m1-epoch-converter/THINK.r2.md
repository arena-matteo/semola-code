# THINK: m1-epoch-converter, revision 2

Revision 1 stays valid except where this one says otherwise. S1-S4 are complete; S5, the review, stopped at round 10 with R20 open, and S6 was not started.

## Request

The task was paused on 2026-12-21 so that method 2.2.0 could bring the `deferred` status, and R20 was to be deferred to an issue. On 2026-12-25 the owner, shown the evidence below, chose to correct it in this task instead ("si, prepara il piano r2 con la correzione di R20").

## Evidence

- **R20:** from 1 January to 1 March the tab says "1 month ago": 59 days are less than two mean months of 30.436875 days.
- `relative()` measures months and years with mean lengths. R3, R9, R13 and R20 all came from that function, and three of them were patched one at a time (a threshold, a tolerance). Rule 1 of the review asks for another approach when corrections keep bringing defects.
- **Prototype** in a scratch copy, counting whole months on the calendar: 115 of 117 tests pass, the six new ones included (1 January to 1 March, end of month, 29 February, one year less a second, 26 years, a month that crosses summer time in Rome). Two assertions of this task's own tests, written for R3 and R13, expect the old amounts:

| From 14 November 2023 | Today | With the calendar |
| --- | --- | --- |
| 30 days later, 14 December 2023 | in 30 days | in 1 month |
| 365 days later, 13 November 2024 (leap year) | in 1 year | in 11 months |

- The months must be counted in the zone shown. In UTC, midnight of 15 March to midnight of 15 April in Rome is one hour short of a month.
- The branch joins the present `env/dev` and PR #91 without a conflict (tried on 2026-12-25). In `CHANGELOG.md`, `README.md` and `docs/ROADMAP.md` git joins two versions that no review has read together: the job `reviewed-files` (PR #90) refuses them without a new round. This is its trial on a real task.
- After the owner's check of S4 the review changed the choice of the unit and of the zone (a quick pick of the app). The owner has not tried them in that form.

## Decisions

1. **Relative time counts on the calendar.** Below a day, seconds, minutes and hours as today. From one day on, the whole calendar months between the two wall times in the chosen zone: 12 or more give years, one or more give months, none gives days. A day that the last month does not have counts as its last day (31 January to 28 February is one month). Amounts stay truncated and never use calendar words (R9). This replaces the mean lengths and both tolerances.
   - It is the `approach_change` of the next review round, for R3, R9, R13 and R20, approved by the owner with this plan, because it changes texts that the owner has seen.
2. **Tests.** The cases of the prototype, future and past, the limits of `Date`, and the two assertions of the table updated. The new cases run first on the present code, where R20's must fail (`evidence/F1.before.txt`). No other test changes.
3. **Order of what is left.** `env/dev` is merged into the branch first, after PR #91 is in it, between steps. Then the correction (F1), the review (S5), the owner's short check (C1), pull request and merge (S6). The review comes before the owner's check, as the project now asks; corrections asked for by the owner get a further round.
4. **Review.** Rounds go on in `review/` from 11. They read what changed since round 10, with the three joined files. As this folder has rounds of the first record version, the origin of R20 is written by hand: `pre-existing`.
5. **`docs/ROADMAP.md`** also gets the check by hand before a merge in its git flow: finding F13 of `reviewed-files-check`, left for this task.
6. **Checks stricter than in revision 1.** AC5 looks at the exit code only, because the text "REVIEW: PASS" also begins the verdict with reservations. AC6 also asks that the files to merge are the reviewed ones, and that the green run is of the present commit.

## Owner's check (C1)

In the debug build, with values prepared for the day of the check: a date one calendar month ago and one two months ago; the same with another zone; the choice of the unit; the choice of the zone with its search; light and dark theme.

On the owner's Mac the app runs in the sandboxed workspace: if it does not start there, the Executor says so and the check waits for the Linux computer.

## Out of scope

As in revision 1. Also: the slow regular expressions and the other findings of SonarQube (their own task), and making `reviewed-files` a required check on GitHub (a setting of the owner, after this trial).

## Risk

MEDIUM, as in revision 1. The correction touches one function and its call. Local checks on the Mac run the Rust tests one at a time (`RUST_TEST_THREADS=1`), for a known defect of macOS. Rollback: revert of the squash commit.
