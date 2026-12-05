# m0-tauri-scaffold: PLAN r1 (review view of `plan.r1.json`, which is authoritative)

**Risk: HIGH.**
- HIGH trigger: more than 10 files.
- MEDIUM triggers: new dependencies, build configuration.
- Rollback: delete the branch; see THINK.md.

**Branch:** `chore/m0-tauri-scaffold`, one commit per step.

| Step | Action | Check | Depends on |
| --- | --- | --- | --- |
| S1 | Svelte + TS + Vite front end, exact versions, `package-lock.json` | `npm ci && npm run build` → `dist/index.html` | — |
| S2 | `src-tauri/`: tauri =2.13.0, strict CSP, window "Semola Code", `semola: ready` log, icons, `Cargo.lock` | `cargo build --manifest-path src-tauri/Cargo.toml` | S1 |
| S3 | ESLint, Prettier, svelte-check, plus scripts | `npm run lint && npm run format:check && npm run typecheck` | S1 |
| S4 | Vitest (jsdom) + first TS test, first Rust test | `npm run test -- --run && cargo test …` | S2, S3 |
| S5 | `verify` script (+ cargo fmt/clippy), `docs/DEPENDENCIES.md`, README, CHANGELOG | `npm run verify` | S4 |
| S6 | Launch smoke, log saved to `evidence/launch.log` | `grep 'semola: ready'` + owner sees the window | S5 |

**Acceptance criteria:**
- AC1: the front end builds.
- AC2: the backend compiles.
- AC3: lint, format check and typecheck pass.
- AC4: TS and Rust tests pass.
- AC5: `verify` is green and `DEPENDENCIES.md` is complete.
- AC6: the window launches.

**Notable pins** (evidence in THINK.md):
- TypeScript 6.0.3, not 7.x, because of the typescript-eslint and svelte-check peer ranges.
- Tauri 2.13.0, not the 3.0 alpha.
