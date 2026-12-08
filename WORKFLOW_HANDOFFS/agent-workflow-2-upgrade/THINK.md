# agent-workflow-2-upgrade: THINK (decision record)

## Classification

Between a change request and an evolution (owner's words): it changes the development method, not delivered product behaviour, so it is a substantial task with its own plan rather than a change-assurance record against a product task. It is planned and approved under the installed method (1.5.2); method 2.0 applies from the first artifact written after the merge.

## Evidence (collected 2026-12-08 on a scratch clone of `main` 09a8c99; the repository was not touched)

| Check | Result |
| --- | --- |
| `wf detect` (template 2.0.0) | installed 1.5.2, template layout, 32 of 32 known files pristine, 0 modified; 186 in-flight artifacts untouched and valid; recommendation `upgrade` |
| `wf upgrade` dry-run | replace 28, add 66 (+ upgrade report), remove-obsolete 1 (`skills/promptizer/`, renamed `skills/prompter/`), `.gitignore` managed block (`.agent-workflow/backup/`), state `.agent-workflow/install.json` + `base.zip` (420 KB); 0 conflicts; nothing written |
| `wf upgrade --apply` on the clone | as the dry-run; backup under `.agent-workflow/backup/` |
| Old vs new validator on every tracked handoff (202 files, `--check-files`, plus `--require-approved-plan` for approvals) | identical exit code for every file |
| `skills/agent-workflow/tests` (686 tests), `test_certify_change.py`, `scripts/ci` tests | all pass (20 skipped: they need the template's `history/` archive, not installed) |
| `wf doctor` | 0 problems, 1 warning: no explicit `WORKFLOW_HANDOFFS/** text eol=lf` rule (already covered by `* text=auto eol=lf`) |
| `wf status m1-settings-layering` | plan r1 approved (legacy 1.0 approval, valid, note "not bound to the plan content"), S1 and S2 PASS, S3 and S4 pending |
| `npx prettier --check .` | **fails** on `.agent-workflow/install.json` (would break `npm run verify`) |
| `npx eslint .`, `.githooks/pre-push` | pass |
| Account name or home paths in `install.json`, `upgrade-report.md`, `base.zip` | none |
| `agent-workflow-docs/` | 8 files identical to 1.5.2; not managed by `wf upgrade` |

## Decisions

1. **The owner runs the upgrade** (`wf upgrade --apply` is human-only in 2.0) with the template's own command, from this session with the `!` prefix. The agent then reviews the result against the trial and commits it.
2. **Fix found in the trial:** `.agent-workflow/` goes into `.prettierignore` (machine-written state, like `WORKFLOW_HANDOFFS/`).
3. **`.gitattributes`:** add `WORKFLOW_HANDOFFS/** text eol=lf` so approved-plan digests stay stable on every checkout (silences the doctor warning; no change for files already LF).
4. **`agent-workflow-docs/`** (owner: "copiala tu"): replaced by the 2.0 top-level documents, adding `ADOPTION_GUIDE.md`, `UPGRADE_GUIDE.md` and `VERSION`.
5. **Approver identity** (owner decision, changed at approval of plan r1, hence plan r2): `semola`. Every `wf approve` passes `--approver semola` explicitly (not left to the default, so it does not depend on the machine's git `user.name`). The owner's earlier rule that the account name stays out of evidence (screenshots, paths) is narrowed by this decision for the approver field only. `project-context.md` records the exact command, the statement and source-ref conventions, and that `wf approve` and `wf ... --apply` are run by the owner.
6. **CI:** the `handoffs` job also runs the method's own tests (`skills/agent-workflow/tests`, `test_certify_change.py`), about 15 s, so a later edit of the tooling cannot break it unseen.
7. **Not adopted now:** the optional guard hooks (a Copilot preview feature) and other harness profiles (the `local` profile keeps the agent files as shipped); the LOW-risk batch is available but used only when a plan asks for it and the owner approves it.
8. **T11** keeps its schema-1.0 artifacts and approval (valid under 2.0); after the merge, `main` is merged into `feat/m1-settings-layering` with a normal merge commit (no history rewrite) and S3 continues with the 2.0 tooling (`wf step`, `wf check`, `wf report`).

## Risk

Approval-gate level **HIGH**, triggers:
- **protected paths** `agents/`, `instructions/`, `skills/` change (owner approval required by project rules);
- **more than 10 files** (about 97 method files, docs, config, CI);
- **CI workflow change** (`.github/workflows/ci.yml`, `handoffs` job).

Mitigations: the trial above; the upgrade keeps a backup and journal and `wf rollback --apply` restores the previous state byte for byte before the commit; the parity check of every handoff is repeated on the real repository and saved as evidence; product code is untouched.

**Rollback:** before the commit, `wf rollback --apply`; after the merge, `git revert` of the squash commit (the method files return to 1.5.2; artifacts written meanwhile in schema 2.0 would then need the 2.0 validator, so a revert is done before writing any).

Contingencies: K1..K12 apply as written in change-assurance
