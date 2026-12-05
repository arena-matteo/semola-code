# Re-chain of m0-tauri-scaffold records (m0-activity-log S1)

## What was done (2026-12-05)

- **Renamed** with `git mv`, content unchanged:
  - `WORKFLOW_HANDOFFS/m0-tauri-scaffold/evidence/launch.log` → `launch.txt`;
  - `WORKFLOW_HANDOFFS/m0-portable-data-dir/evidence/launch-{default,cli,env}.log` → `.txt`.

  From m0-activity-log on, `*.log` and `logs/` are git-ignored and `npm run check:no-logs` (part of `npm run verify`) fails if git tracks any of them. These were the only tracked logs.
- **References** to those names were rewritten in the m0-tauri-scaffold records and in `m0-portable-data-dir/report.S5.r1.json`.
- **Every SHA-256** equal to the committed digest of a file whose content changed was replaced by its new digest, repeated to a fixpoint. This covers:
  - predecessor digests;
  - artifact digests;
  - the plan digests quoted in approval evidence;
  - the hashes in `change/change-certificate.r3.json`.

  31 files changed. `rehash-map.json` lists every old → new digest.
- A pointer to this file was added to `m0-tauri-scaffold/HANDOFF.md` before the run, so it is covered too.

Tool: `rehash.py` in this folder, run once from the repository root.

## Approval

The owner chose this option, out of a fixed exemption, renaming with stale references, or renaming with a re-chain. The owner was told it changes the digests quoted in the approvals and in the certificate.

Owner words, verbatim: "3 e approviamo il nuovo storico con il tutto ricalcolato. Se si puo` fare seguiamo questa strada".

Plan: `../plan.r2.approved.json` (statement "approvo"). Decision record: `../THINK.r2.md`.

So the approvals recorded in the m0-tauri-scaffold records now quote digests of the re-chained documents. The owner approved this re-chained history on 2026-12-05. The content the owner originally approved differs from it only in the four file names and the digests.

## Originals

Git history was not rewritten. The records as originally approved are in commit `9f7b989` (main, PR #8) and earlier, for example:

    git show 9f7b989:WORKFLOW_HANDOFFS/m0-tauri-scaffold/plan.r3.approved.json

## Checks (acceptance criterion AC7)

- **Validation:** `validate_handoff.py --check-files` on all 112 handoff JSON files (certificates and run files excluded) gives the same result before and after: 94 PASS, and the same 18 pre-existing FAIL. The FAILs are older reports checked alone ("Execution report requires an approved plan").
- **Certificate:** `certify_change.py WORKFLOW_HANDOFFS/m0-tauri-scaffold/change/change-record.r3.json` gives byte-identical output before and after: CERTIFIED_WITH_RESERVATIONS, G1–G8 unchanged.
- **Leftovers:** no record cites an old digest any more, and no record outside this folder and `../THINK.r2.md` names a `launch*.log` file.
