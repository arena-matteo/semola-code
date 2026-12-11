# Request (verbatim)

Owner, 2026-12-11, after A2 `arch-gateway` was merged:

> procedi

The next task in the approved order (ADR-0002, docs/ROADMAP.md §Architecture refactor) is A3. Its task request, as written in the roadmap:

```text
Slug: arch-be4fe-crates
Intent: Crates files (with large files), workspace, settings, dialogs, logs, each depending only on semola-core; their cross-calls replaced by traits the core defines and events it publishes, wired by the app at start.
Task class: substantial
Constraints: A BE4FE crate never depends on another; each crate's tests run alone with a fake Session. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-be4fe-crates from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: cargo test per crate; npm run verify; check:layers with every Rust baseline entry removed.
Out of scope: FE contributions (A4).
Depends on: arch-gateway
Narrowest verification: npm run verify
HIGH-risk triggers: more than 10 files
```
