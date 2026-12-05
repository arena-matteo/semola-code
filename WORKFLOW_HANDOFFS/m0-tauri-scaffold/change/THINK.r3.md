# m0-tauri-scaffold: THINK r3, change CR-002 (fix), also resolving CR-001

**Kind:** `fix`.

## Triggers

1. **CR-002 (defect).** During S5, Vite warned that `vitest.config.ts` (written in S4) uses a feature unsupported by `configLoader: 'native'`, which is planned to become the default in a future major version of Vite: `import "./vite.config" without a file extension (vitest.config.ts:2:24). Add the file extension`.
2. **CR-001 not certified.** The dry run of `certify_change.py` on `change/change-record.r2.json` (saved verbatim in `change/cr-001-dry-run.r2.md`) gave `NOT_CERTIFIED`. G1–G7 PASS; G8 FAIL: "S6: changed WORKFLOW_HANDOFFS/m0-tauri-scaffold/evidence, outside the analyzed impact". The r2 record omitted `evidence/` from `expected_collateral`, a planning error. The work itself is complete. K5 requires a new revision with a new record; a record indexed by an approved plan is never patched.

## Owner decision (2026-12-05)

Options presented:
1. One revision r3: the CR-002 fix, with `evidence/` declared, resolving CR-001 per K5, and a declared K11 deviation. Expected verdict `CERTIFIED_WITH_RESERVATIONS`, closed by the owner's explicit acceptance.
2. A negative certificate for CR-001 closed in writing, then a clean CR-002 cycle.

Owner reply (verbatim): "1 approvo".

## Plan r3

Steps E1–E6 are appended after S6. C6-CERT (r2) is removed: it is superseded by E6-CERT, which certifies this record. The r2 steps keep their PASS reports and are carried as completed.

| Step | Role | Action |
| --- | --- | --- |
| E1-PIN | pin | Add the check `unit-tests` (`npm run test -- --run`) to `change/checks/run_suite.sh`; it must pass on unchanged code |
| E2-BASE | baseline | Run the suite; write `change/runs/baseline.r3.json` |
| E3-CHANGE | change | `vitest.config.ts`: import `./vite.config.ts` with its extension; narrow check: Vitest passes and prints no `configLoader: 'native'` warning |
| E4-VERIFY | verify | Re-verify reopened S4 (AC4): `npm run test -- --run && cargo test` |
| E5-POST | post | Same suite; write `change/runs/post.r3.json` |
| E6-CERT | certify | `certify_change.py` on `change/change-record.r3.json` |

- **Impact:** affected `vitest.config.ts`. Expected collateral: `WORKFLOW_HANDOFFS/m0-tauri-scaffold/evidence` (S6's evidence, the CR-001 omission). Reopened: S4, the only completed step whose paths include `vitest.config.ts`.
- **Invariants:** the Vitest tests and their results are unchanged; `vite.config.ts` is unchanged; desktop icons stay byte-identical.
- **Risk:** LOW (1 config line + audit files). **Rollback:** `git revert` of the E3-CHANGE commit.

Contingencies: K1..K12 with deviations: K11 — CR-002 starts before CR-001 is certified; CR-001's only finding (G8, `evidence/` missing from expected_collateral) is resolved inside this revision as required by K5, and C6-CERT is superseded by E6-CERT.
