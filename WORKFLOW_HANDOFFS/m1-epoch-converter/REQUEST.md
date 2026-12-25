# REQUEST: m1-epoch-converter

## Owner (2026-12-21)

> aspettiamo la prova con T31, prepara il piano

T31 is also the trial of the independent review of method 2.1.0 (owner, 2026-12-18 and 2026-12-21): only after it does the owner decide on `main` and tag `v2.1.0` of agent-workflow.

Roadmap task (docs/ROADMAP.md, T31):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-epoch-converter
Intent: Bottom-panel 'Epoch' tool: s/ms/µs/ns ↔ human date with unit auto-detect, IANA time zone selector, live 'now', copy buttons; reverse conversion from date+zone.
Task class: substantial
Context: KB §l; EP-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-epoch-converter/.
Constraints: BigInt nanosecond arithmetic; no Temporal dependency; feature-detect Intl.supportedValuesOf. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-epoch-converter, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table tests incl. negative epochs, 19-digit ns, DST transitions in Europe/Rome and America/New_York.
Out of scope: Convert selection (m2-epoch-selection). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation, m0-workbench-layout
Narrowest verification: npm run test -- --run epoch (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

## Proposed by the Planner, decided by approving the plan

Not in the roadmap text: the accepted input forms and the detection ranges (THINK 3), the handling of a time that does not exist or exists twice (THINK 5), the zone kept only for the session (THINK 6), the command in the palette (THINK 8).

## Revision 2 (2026-12-25): R20 corrected here, not deferred

Told that the four defects of relative time (R3, R9, R13, R20) come from the same calculation, that counting calendar months corrects R20 in a prototype, and that a deferred R20 would block every promotion:

> si, prepara il piano r2 con la correzione di R20
