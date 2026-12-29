# THINK: m1-epoch-converter, revision 3

Revisions 1 and 2 stay valid except where this one says otherwise. S1-S5, F1 and C1 are complete; S6 stopped before the merge.

## Request

SonarQube, which analyses the pull requests since 2026-12-23, failed PR #92 for one finding. Shown it, the owner answered "correggi ora". A completed step is not run again, and S6 may not touch the code, so the correction needs this revision.

## Evidence

- PR #92 on fecfb22: every job green on Ubuntu, Windows and macOS, `reviewed-files` included. SonarQube: gate `ERROR`, one bug, `typescript:S2871`: `zoneList` in `src/lib/epoch/epoch.ts` sorts the time zones without a compare function.
- The order is right today: the 418 names are plain ASCII, and the default order is that of the code units. With an explicit comparison by code unit the list is the same. `localeCompare`, which the message suggests, gives another order, and one that depends on the language.
- Tried on 2026-12-29, then taken back because it was outside a step: with the correction and a new test the 544 front-end tests, typecheck and eslint pass.

## Decisions

1. **F2.** An explicit comparison by code unit, and a test that the zones after UTC are in that order with the local one among them. The test passes also on the code before: the behavior does not change.
2. **V2.** Review round 13 on the two files that F2 changes.
3. **S6** also asks that SonarQube is green on the commit to merge.
4. **No further check by hand:** the list the owner tried in C1 stays the same.

The other findings of this rule are in delivered code: they belong to the task of the SonarQube corrections.

## Risk

MEDIUM, as before; one line of code. Rollback: revert of the squash commit.
