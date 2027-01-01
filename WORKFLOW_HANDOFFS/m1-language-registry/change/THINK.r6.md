# m1-language-registry: change CR-001, revision 6: the baseline that was not written

Kind: fix. Baseline: `plan.r5.approved.json` (revision 5) and its PASS reports. `THINK.r5.md` stays valid in full, apart from what follows.

## Trigger

V1-BASE was closed without its file. `wf check` runs the command of the criterion, and the one of REG1 is the command of the last step: the suite ran on the code of before and passed, but it was written as `post.r5.json`. `baseline.r5.json` does not exist. The report of V1-BASE says PASS, and a step with such a report is not run again. No file of the app has been changed.

## Decisions

1. V1-BASE stays in the record as it is. V2 to V8, never done, are replaced by W1 to W8: the same work in the same order, with a new baseline first.
2. **The new baseline has its own criterion** (REG2), whose command is the one of the baseline: the same mistake cannot happen again in this plan. The file `post.r5.json` written by mistake is removed by W1; W7 writes the true one.
3. `env/dev`, with m1-text-conversions merged, is merged into the branch before W1, so the baseline is of the code the change goes into.
4. **Two more expressions are corrected.** Looking for worse lines, as revision 5 asked, one was found: `INI_KEY` (`line-builders.ts:218`) on a key followed by many spaces and a line with the separator U+2028 takes 17 ms with 300 spaces, 123 ms with 600, 936 ms with 1,200: the cube of the length. `TOML_KEY` has a milder form of it (99 ms with 8,000).
   - Old and new forms give the same result on 960,800 generated lines each. **The only difference wanted:** an INI or TOML line that holds such a separator, ignored by the outline today, is now shown.

## Impact (C2)

As in revision 5. **Reopened:** S1 to S5, re-verified by W6-VERIFY. V1-BASE is not reopened: it touched only `change/runs`.

## Risk

MEDIUM, as in revision 5. Rollback: revert of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
