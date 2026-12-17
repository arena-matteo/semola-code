# THINK: m1-file-icons, revision 2

## Evidence (2026-12-17, during S2)

- The new setting `explorer.colorNames` makes the settings 21. `src/app/settings-view.test.ts` expects 20 in five tests; it was not in the paths of revision 1. With S2 and a trial of S3 in a separate copy, it is the only test file that fails.
- In Solarized Style Light the side bar's own text reaches only 4.36:1 on a selected row.

## Decisions

S1 stays as done; decisions 1-11 of `THINK.md` stay. Changed or added:

12. `src/app/settings-view.test.ts` is added to the paths of S2, S5 and S6: only the counts and the list of the settings change.
13. Decision 4, how a color is made readable: it moves toward black (light themes) or white (dark themes), not toward the side bar's text, so that it reaches 4.5:1 in every bundled theme and keeps its hue. Done in S1.

## Risk

MEDIUM, as in revision 1.
