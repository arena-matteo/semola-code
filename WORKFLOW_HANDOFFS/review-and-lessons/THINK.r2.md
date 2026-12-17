# THINK: review-and-lessons, revision 2

## Evidence (2026-12-17)

The review of PR #85 (`evidence/S2.review.txt`) found that the new rule is only in `CONTRIBUTING.md`. The agents read `project-context.md`, which holds the binding rules and does not mention the review. `project-context.md` is not a protected path, but it is outside the paths of revision 1.

## Decisions

S1 stays as done. Decisions 1-4 of `THINK.md` stay. Added:

5. In `project-context.md`, "Repository Conventions", Git list, before "Details", add:

```
  - Every task, fix or change PR gets a code review before the merge (`/code-review` or an equivalent
    independent review): confirmed serious findings are reported to the owner and fixed first. Every plan
    has this step. Promotions are excluded (rule 7 of `CONTRIBUTING.md`).
```

The order of the review (after the owner's check, before the certificate and the final CI) stays only in `CONTRIBUTING.md`, so that the detail has one source.

## Risk

LOW, as in revision 1.
