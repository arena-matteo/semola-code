# Original request: redact-home-paths

Source: Claude Code session, 2026-12-08. While executing T12 (`m1-settings-ui`) S1, the agent found that a `wf check` evidence file held the repository's absolute path, which contains the local account name, and then found the same kind of path in records already on `main`. Owner decisions (answers to the agent's questions, verbatim labels):

1. For the T12 evidence (branch only): "New commit, no rewrite".
2. For the records on `main` (the agent-workflow 2.0 upgrade records and an old pre-push test script): "Redact with a new commit (Recommended)".
3. After the agent reported that redacting the upgrade records breaks their hash chain: "Redact and re-chain everything" (replace the path in all upgrade records and recompute every hash and reference, noting the original hashes; the approval then covers text the owner did not see in that exact form).

Not in scope by decision: `src-tauri/src/content.rs` uses `/home/<account>/x` on purpose in a redaction test (T03).
