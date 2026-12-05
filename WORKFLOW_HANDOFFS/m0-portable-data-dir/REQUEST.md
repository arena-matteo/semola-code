# Original request: m0-portable-data-dir

Source: Claude Code session, owner message of 2026-12-05 (verbatim): "approvo e avvio T2", answering the offer to start roadmap task T02.

Task request, as written in `docs/ROADMAP.md` (block T02, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-portable-data-dir
Intent: Resolve the portable data directory and read/write settings.json from it; expose get_data_dir/read_settings/write_settings IPC commands.
Task class: substantial
Context: Resolution order defined in docs/ROADMAP.md §Portable settings layout. KB §a decisions 1-2. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-portable-data-dir/.
Constraints: Never write to the OS user profile unless the fallback is used, and then show a warning. Atomic writes (temp file + rename). Unit tests for every resolution branch using temp dirs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-portable-data-dir, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust unit tests for resolution order (--data-dir, SEMOLA_DATA_DIR, exe-adjacent data/, macOS beside-.app dir, read-only fallback); settings round-trip test.
Out of scope: Settings layering and UI (m1-settings-layering), session files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-tauri-scaffold
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml data_dir (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: file-system writes
```
