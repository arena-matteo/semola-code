# Original request: m0-tauri-scaffold (verbatim)

Source: docs/ROADMAP.md task T01, which the owner told me to start in the Claude Code session of 2026-12-04 ("4: ok, fallo").

#### T01 `m0-tauri-scaffold` — Tauri 2 + Svelte + TypeScript scaffold

Risk: **HIGH-risk candidate — new dependencies (Tauri, Svelte, Vite, ESLint, Vitest, Rust crates)**. Features: UI-01 (host only). Expected plan size: 5 steps. Branch: `chore/m0-tauri-scaffold`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-tauri-scaffold
Intent: Create the runnable application skeleton: Tauri 2 shell (src-tauri/), Svelte + TypeScript front end (src/), and the developer toolchain (lint, format, typecheck, unit tests for TS and Rust).
Task class: substantial
Context: Stack per docs/STACK_DECISION.md (ADR-0001). Architecture and module layout per docs/ROADMAP.md §Architecture. Repo has no application code yet. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-tauri-scaffold/.
Constraints: Pin exact versions and commit lockfiles (package-lock.json, Cargo.lock). Record each new dependency with license in docs/DEPENDENCIES.md. Empty window titled 'Semola Code'. Strict CSP, no remote content. npm scripts: dev, build, lint, format:check, typecheck, test, verify. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-tauri-scaffold, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: `npm run verify` output (lint, format:check, typecheck, vitest, cargo fmt/clippy/test all green); screenshot or log of the window launching on the developer OS; docs/DEPENDENCIES.md listing every added package with license.
Out of scope: CI, packaging, any editor feature, portable data dir. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: none
Narrowest verification: npm run verify (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: new dependencies (Tauri, Svelte, Vite, ESLint, Vitest, Rust crates)
```
