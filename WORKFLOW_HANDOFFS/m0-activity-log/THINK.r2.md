# m0-activity-log: THINK r2 (plan revision before any step ran)

## Why a revision

Plan r1, step S1, said: "rename tracked evidence *.log to .txt". At S1 preflight (2026-12-05, no edit committed) I found that `WORKFLOW_HANDOFFS/m0-tauri-scaffold/evidence/launch.log` is cited by 27 m0-tauri-scaffold handoffs. Those handoffs are chained by SHA-256: `predecessor.sha256`, artifact digests, the plan hashes quoted in approval evidence, and the 22 hashes in `change/change-certificate.r3.json`.

The owner was offered three options:
- a fixed exemption;
- rename and leave the references stale;
- rename, fix the references and re-chain every hash.

The owner chose the third, then confirmed it after being told that it changes the hashes quoted in the approvals and in the certificate. Owner words, verbatim: "3 e approviamo il nuovo storico con il tutto ricalcolato. Se si puo` fare seguiamo questa strada".

## Feasibility (dry run, 2026-12-05, throwaway git worktree, deleted afterwards)

1. `git mv` of the 4 tracked evidence logs to `.txt`:
   - `m0-tauri-scaffold/evidence/launch.log`;
   - `m0-portable-data-dir/evidence/launch-{default,cli,env}.log`.
2. References to them were rewritten in m0-tauri-scaffold and m0-portable-data-dir files.
3. Every SHA-256 equal to the old digest of a changed file was replaced with the new digest, repeated to a fixpoint. 31 files changed.
4. Results:
   - `validate_handoff.py --check-files` on every handoff in WORKFLOW_HANDOFFS gave the same result as before: the same 14 pre-existing failures, all "Execution report requires an approved plan" on older tasks when a report is checked alone. The 24 new failures caused by step 2 alone disappear.
   - `certify_change.py change-record.r3.json` (m0-tauri-scaffold): output byte-identical to the one on the current repo, CERTIFIED_WITH_RESERVATIONS, G1–G8 unchanged.

## Decisions changed

- **Decision 8 (never committed), revised.**
  - S1 is now a step of its own, without new dependencies: `.gitignore` gets `*.log` and `logs/`, `check:no-logs` is added to `npm run verify`, the 4 evidence logs are renamed, and the hashes are re-chained by a committed script.
  - The script is `WORKFLOW_HANDOFFS/m0-activity-log/rehash/rehash.py`.
  - The old→new digest map goes to `rehash/rehash-map.json` and is explained in `rehash/REHASH.md`, together with the owner's approval and the commit that holds the originals (`main` 9f7b989).
  - `HANDOFF.md` of m0-tauri-scaffold gets a pointer to `REHASH.md` before the re-chain, so the pointer is covered by it.
  - Git history is not rewritten: the originals stay reachable in earlier commits.
  - Evidence of later tasks is saved as `.txt`.
- **Steps:** r1's S1 is split into S1 (above) and S2 (plugin). The plan therefore has 7 steps, and the "≤ 6 steps" constraint becomes "≤ 7".
- **AC7 (new):** after S1, the validation results on all handoffs and the m0-tauri-scaffold certificate verdict and gates equal those recorded before S1.
- All other decisions of THINK.md stand.

Contingencies: K1..K12 apply as written in change-assurance
