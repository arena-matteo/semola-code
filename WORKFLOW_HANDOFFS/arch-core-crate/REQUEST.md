# Original request: arch-core-crate

Source: Claude Code session, owner message of 2026-12-11 (verbatim): "procedi", after `arch-module-boundaries` was merged into `env/dev` (PR #34), as the start of refactor task A1 (GitHub issue #31).

Owner decisions that bind this task (2026-12-11, recorded in `WORKFLOW_HANDOFFS/arch-module-boundaries/REQUEST.md` and ADR-0002 in `docs/ARCHITECTURE.md`): layers FE → gateway → lib-BE4FE → core; BE4FE modules communicate only through the core; the Session holds the data dir, the scope (picked files and roots), the open workspace, the resolved settings, the log context and the startup arguments.

Task request, as written in `docs/ROADMAP.md` (block A1, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: arch-core-crate
Intent: Cargo workspace under src-tauri; crate semola-core with the Session (data dir, scope with picked files and roots, open workspace, resolved settings, log context, startup arguments) and the primitives (IpcError, canonical paths and the scope check, fsutil, encoding, redaction, logging and the content API, data-dir resolution); the app crate uses it; AppState becomes the Session plus module resources.
Task class: substantial
Context: ADR-0002 in docs/ARCHITECTURE.md (D15). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/arch-core-crate/.
Constraints: semola-core depends on no other workspace crate and has no Tauri dependency except where the log plugin needs it; Scope keeps its tests, including ../ and symlink escapes. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-core-crate from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: cargo test of semola-core; npm run verify; check:layers with the baseline entries workspace → files and part of dialog → lib removed.
Out of scope: Gateway split (A2), BE4FE crates (A3). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: arch-module-boundaries
Narrowest verification: npm run verify
HIGH-risk triggers: path-scope security (Scope moves crate)
```
