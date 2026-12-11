# Request (verbatim)

Owner, 2026-12-11, after A1 `arch-core-crate` was merged:

> procedi

The next task in the approved order (ADR-0002, docs/ROADMAP.md §Architecture refactor) is A2. Its task request, as written in the roadmap:

```text
Slug: arch-gateway
Intent: Every #[tauri::command] and event in a gateway module with no logic; dialog logic out of it; the TS types in src/lib/ipc generated from the Rust types (spike: ts-rs or specta, decided in the task's THINK); CI fails when the generated files are stale; a contract test calls every command with a fixture.
Task class: substantial
Constraints: The command names and payloads seen by the FE do not change; the generator's license goes in docs/DEPENDENCIES.md. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-gateway from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Contract test; stale-bindings check in CI; npm run verify; the baseline entry dialog → lib removed.
Out of scope: BE4FE crates (A3), FE contributions (A4).
Depends on: arch-core-crate
Narrowest verification: npm run verify
HIGH-risk triggers: new dependency; IPC contract
```
