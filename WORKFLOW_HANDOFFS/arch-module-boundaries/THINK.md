# THINK: arch-module-boundaries

## Evidence (collected 2026-12-11, `env/dev` 464b268)

- **Rust** (`src-tauri/src`, one crate, 15 modules, 6870 lines): `lib.rs` (929 lines) holds `AppState` (data dir, log config, scope, close guard, log file, large-file sessions, startup files and workspace) and 22 of the 28 `#[tauri::command]`s; `dialog.rs` holds the other 6 next to dialog logic. `Scope` and `canonical` live in `files.rs`; `workspace.rs` and `dialog.rs` import them.
- **Rust module uses** (`crate::x` outside `#[cfg(test)]`, prototype check): `dialog -> files, workspace, lib (AppState)`, `files -> large`, `workspace -> files`; everything else points at `data_dir`, `ipc_error`, `fsutil`, `encoding`, `content`, `logging`, `redact`.
- **Front end** (`src`): `src/app` (5239 lines; `Workbench.svelte` 1378 lines, 51 imports) is the shell; `src/lib/{editor,explorer,workspace,statusbar}` are features; `src/lib/{commands,settings,i18n,ipc}`, `log.ts`, `app-info.ts` are shared platform code. Only `src/lib/ipc` calls `invoke`, except `src/lib/log.ts`, which uses `@tauri-apps/api/core` and `@tauri-apps/plugin-log`. `editor` imports `workspace` (feature to feature).
- **Prototype check** (scratchpad, not committed): 60 module edges, 7 breaking the layers below: `dialog -> files`, `dialog -> workspace`, `dialog -> lib`, `files -> large`, `workspace -> files`, `lib/editor -> lib/workspace`, `lib/log.ts -> @tauri-apps/*`.
- **Docs:** `docs/ROADMAP.md` §Architecture/Module boundaries lists a planned layout that no longer matches the code (`paths.rs`, `fs_cmds.rs`, `watch.rs`); no architecture document. ADR-0001 is `docs/STACK_DECISION.md`.
- **Tooling:** `npm run verify` chains Node, npm and cargo checks on the three CI operating systems; Node 22 is available everywhere, Python is not guaranteed on Windows in `verify`. ESLint has no import-boundary rule; no new dependency is needed for a check that reads imports.
- **Shared files** every feature touches: `src/lib/commands/catalog.ts`, `keymap.json`, `src/lib/settings/schema.json`, `src/lib/i18n/locales/{en,it}.json`.

## Decisions

1. **Layers** (owner): **FE → gateway → lib-BE4FE → core**, dependencies only downwards, one layer at a time.
   - **FE** (webview): *shell* (`src/app`, `App.svelte`, `main.ts`: the host), *features* (`lib/editor`, `lib/explorer`, `lib/workspace`, `lib/statusbar`, later terminal, search…), *platform* (`lib/ipc` client, `lib/commands` registry, `lib/settings` store, `lib/i18n`, `log`, `app-info`). Shell → features, platform; feature → platform only (never another feature); platform → platform. Only `lib/ipc` imports the Tauri back-end packages.
   - **Gateway** (owner: "il modulo che comunica con il FE"): the Rust `#[tauri::command]`s and events only: validate input, call BE4FE, map errors to `IpcError`, log. No logic. Its TS client is generated from the Rust types.
   - **lib-BE4FE**: one module (later one crate) per back-end capability: `files` (with large files), `workspace`, `settings`, `dialogs`, `logs`; they hold the logic and **never call each other** (owner: "comunicano solo attraverso i core dei vari moduli"): they share core state and call interfaces (traits) that the core defines and a module implements; the app wires implementations at start.
   - **Core**: the shared **Session** (owner: as proposed): data dir, scope (picked files, roots), open workspace, resolved settings, log context, startup arguments; plus common primitives: `IpcError`, path canonicalisation, file-system helpers, encoding, redaction, logging and the content API. It publishes session changes as events for the FE. Editor buffers stay in the FE.
2. **Documents:** `docs/ARCHITECTURE.md` holds ADR-0002 (context, decision, consequences) and the reference: layer diagram, module map (today → target), rules, Session contents, communication through the core, IPC contract, test levels, ownership. ROADMAP §Module boundaries is replaced by a pointer; decision D15 is added; `project-context.md` makes the rules binding for agents.
3. **Enforcement now, with a shrinking baseline:** `docs/architecture/layers.json` (module → layer, allowed directions) and `docs/architecture/baseline.json` (today's 7 violations, each with the refactor task that removes it). `scripts/arch/check-layers.mjs` (Node, standard library) reads `crate::` uses outside `#[cfg(test)]` and FE imports outside `*.test.ts`; it fails on a violation not in the baseline, and on a baseline entry that no longer occurs (so the baseline only shrinks). `npm run check:layers` joins `npm run verify`, so it runs locally and in CI on every OS; its unit tests run with `node --test`.
4. **Refactor plan** (ROADMAP, new section "Architecture refactor", one task each, branched from `env/dev`, before T21):
   - **A1 `arch-core-crate`:** Cargo workspace; crate `semola-core` with `Session` and the primitives; `Scope`/`canonical` move out of `files`.
   - **A2 `arch-gateway`:** every command and event in a gateway module; dialog logic out of it; TS types generated from Rust (tool chosen by a spike in the task, candidates `ts-rs`, `specta`), a CI check that the generated files are current; a contract test that calls every command.
   - **A3 `arch-be4fe-crates`:** crates `files`, `workspace`, `settings`, `dialogs`, `logs`; the cross-calls replaced by core traits and events; baseline Rust entries gone.
   - **A4 `arch-fe-contributions`:** each feature registers its contributions (commands, keys, settings, texts, views) with the shell; catalog, keymap, schema and locales split per module; `editor -> workspace` and `log.ts` fixed; the baseline empty.
   - Then the xdg-portal task, in the `dialogs` module.
5. **Test levels** (in ARCHITECTURE.md): unit inside a module (core, each BE4FE crate with a fake Session, each FE module with a fake IPC client); contract at the gateway; integration and non-regression (mounted workbench, end-to-end scripts on the real app) on pull requests into `env/dev` and before promotion to `main`.
6. **Ownership:** each module has an owner listed in ARCHITECTURE.md; core, gateway contract and `layers.json` need the owner's approval. A `CODEOWNERS` file comes when a second person joins (reviews are requested, not enforced, on GitHub Free).

## Deviations

- The FE sub-layers (shell, features, platform) refine the owner's single "FE" box, so that FE teams can also work in their own modules; the owner's four layers are unchanged.
- Enforcement starts with a baseline of 7 known violations instead of zero: the refactor tasks remove them, and the check stops any new one today.

## Risk

Approval-gate level **MEDIUM**: binding rules for every later task, and a new check in `npm run verify` (all CI jobs). No application code changes.

Rollback: `git revert` of the task's squash commit.

## Contingencies

- If the check reports a false positive (an import form the parser misreads), the parser is fixed in this task; a baseline entry is never used to hide a parser error.
- If `node --test` is unavailable on a CI runner, the unit tests run through Vitest by adding `scripts/arch` to its include list.
