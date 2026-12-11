# THINK: arch-be4fe-crates (A3)

## Evidence (2026-12-11, `env/dev` f039e2b)

- BE4FE modules of the app crate (`src-tauri/src`): `dialog` (381 lines), `files` (655), `large` (665), `workspace` (795), `settings` (145), `log_access` (157), `retention` (391).
- Their dependencies outside `#[cfg(test)]` (`npm run check:layers`): each uses `semola_core` and external crates only, except `files → large`, the last Rust baseline entry. A1 and A2 already removed the other cross-calls (`dialog → files/lib/workspace`, `workspace → files`): they went through the core's `Scope`. So no trait or event is needed to wire modules today.
- Test-only cross-uses: `files` tests use `large::CHUNK_BYTES`, `large` tests use `files::decode` / `files::encode` (the same future crate); `dialog`'s `dialog_picked_paths_enter_the_scope` test calls `files::read_file` / `write_file` to show that a picked path is reachable.
- Tests that read app files: `dialog` and `log_access` tests read `capabilities/default.json` (`include_str!`, `CARGO_MANIFEST_DIR`) to check the web page gets no dialog or opener permission. The capabilities belong to the app.
- External crates per module: `dialog` uses `tauri` and `tauri-plugin-dialog`; `large`/`files` use `encoding_rs`; `workspace`, `settings` use `serde_json`; `log_access` uses `serde`; none uses another BE4FE module.
- The IPC types of these modules derive `ts_rs::TS` and (for the contract test) `serde::Deserialize` under `cfg_attr(test, …)`: in another crate, `cfg(test)` is off when the app's tests build it.

## Decisions

1. **Five crates** in `src-tauri/crates/`, members of the workspace, each depending on `semola-core` and external crates only, never on another BE4FE crate:
   - `semola-files` (`files` + `large`): the baseline entry `files → large` becomes a use inside one crate and is removed;
   - `semola-workspace` (`workspace`);
   - `semola-settings` (`settings`);
   - `semola-dialogs` (`dialog`, with `tauri` and `tauri-plugin-dialog`);
   - `semola-logs` (`log_access` + `retention`).
   The modules move with `git mv` and their tests. The gateway and `lib.rs` use them by crate name (`semola_files::…`).
2. **IPC derives** in the crates: `cfg_attr(feature = "bindings", derive(ts_rs::TS, serde::Deserialize))` with a feature `bindings = ["dep:ts-rs", "semola-core/bindings"]` in each crate; the app's dev-dependencies enable it. `ts-rs` stays out of release builds. The generated files in `src/lib/ipc/generated/` must not change: the `bindings` test proves it.
3. **Tests run per crate:** `cargo test -p <crate>` for each; the tests use the core's `Scope` and `test-support` `TempDir` (a "fake Session" is not needed: no BE4FE function takes the Session, only the parts it needs).
4. **Test-only cross-uses:** `files`/`large` tests stay together in `semola-files`. The `dialog` test that used `files::read_file` checks the same thing with `Scope::check` (a picked path is in scope, others are not), so `semola-dialogs` needs no other BE4FE crate, not even as a dev-dependency.
5. **Capability tests move to the app** (`gateway/dialogs.rs`, `gateway/logs.rs` tests): they read the app's `capabilities/default.json`.
6. **Layer check:** `layers.json` drops the moved modules from `rust.modules` and lists the five crates under `rust.crates` with layer `be4fe`; the check then also fails on any use of one BE4FE crate by another (same layer). `baseline.json` loses `rust files -> large`: no Rust entry is left.
7. **No behaviour change:** the generated bindings, the contract test, every existing test, the explorer end-to-end check and a real start compared with the build before (as in A1, A2) pass unchanged.

## Deviations

- The roadmap's "cross-calls replaced by traits the core defines and events it publishes, wired by the app at start": there are no cross-calls left (evidence), so no trait or event is added. ARCHITECTURE.md keeps the rule for the next modules (terminal, search).
- "each crate's tests run alone with a fake Session": the crates take `&Scope` and paths, not the Session; their tests run alone with the core's `Scope` and `TempDir` (decision 3).

## Risk

HIGH: more than 10 files; the file-system code (`files`, `large`, `workspace`) moves crate.

## Contingencies

- If a moved test needs an item that is private to its old module, the item becomes `pub` only inside its new crate (`pub(crate)`), never across crates.
- If the generated bindings change, the step stops (BLOCKED): a change of the IPC contract is not in this task.
