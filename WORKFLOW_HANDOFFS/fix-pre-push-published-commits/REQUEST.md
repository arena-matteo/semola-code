# Original request: fix-pre-push-published-commits

Source: Claude Code session, owner message of 2026-12-05.

Presented to the owner (`WORKFLOW_HANDOFFS/m0-tauri-scaffold/HANDOFF.md`, step 0, written 2026-12-04):

> First, fix the `pre-push` hook (new small task, protected path `.githooks/`, needs owner approval). When a remote branch already exists, the hook checks `remote..local`. That range includes commits already published on `origin/main`, such as GitHub's squash commits, whose committer is `GitHub <noreply@github.com>`, so the hook refuses the push. Fix: also exclude everything reachable from remote-tracking refs (`--not --remotes`) in both cases.

Owner reply (verbatim): "1: I approve the fix. 2: I approve the plan r2. 3: continue as you say"

Classification: handled as the separate small task that was presented and approved, not as a change-assurance cycle on `repo-bootstrap`. The before/after evidence (the same 4 scenarios run with the old and the new hook) plays the role of the baseline and post runs.
