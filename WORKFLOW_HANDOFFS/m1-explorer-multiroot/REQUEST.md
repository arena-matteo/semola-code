# Original request: m1-explorer-multiroot

Source: Claude Code session, owner message of 2026-12-09 (verbatim): "avvia T20", after T19 was merged (PR #29).

Owner decisions taken before the plan (2026-12-09):

- Click on a file: "Come VS Code (Recommended)": a single click opens a preview tab (italic, replaced by the next preview); a double click or an edit keeps it open.
- What the tree shows: "Tutti, nessuna esclusione": every file and folder, hidden ones and `.git` / `node_modules` included; a setting can hide hidden files.
- The `.semola-workspace` file: "Cartelle + impostazioni (Recommended)": JSON like VS Code's `.code-workspace`, with `folders` (paths relative to the file) and `settings`, which becomes the workspace layer of the settings; commands Open Workspace… and Save Workspace As….
- Evidence beyond Rust and Vitest tests (including `../` and symlink escapes): "Anche script automatico": the owner's check in the app, and also a script that starts the app with a workspace from the command line and checks the log.

Task request, as written in `docs/ROADMAP.md` (block T20, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m1-explorer-multiroot
Intent: Explorer tree in the sidebar with multiple root folders (add/remove), lazy directory listing, open on click; save/load .semola-workspace files.
Task class: substantial
Context: KB §f (S40); FX-01. Runtime path scope enforced in Rust (§IPC contract). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-explorer-multiroot/.
Constraints: Rust list_dir returns entries sorted folders-first, case-insensitive; hidden files shown (setting). Roots registered into the backend allow-list; any path outside roots or the data dir is rejected. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-explorer-multiroot, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests for list_dir and scope enforcement (including ../ and symlink escape); e2e: add two roots, open file from each.
Out of scope: Create/rename/delete. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml scope && npm run test:e2e -- --spec explorer (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (workspace file); path-scope security
```
