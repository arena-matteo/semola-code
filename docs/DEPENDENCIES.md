# Dependencies

Every direct dependency of Semola Code, with the exact version in use and its license. Versions come from `package-lock.json` and `src-tauri/Cargo.lock` (both committed); licenses come from each package's own manifest (`node_modules/<name>/package.json`, `cargo metadata`).

Rules (project-context.md, ROADMAP §Quality gates):

- Front-end packages are pinned to exact versions in `package.json`.
- Crates are resolved exactly by the committed `Cargo.lock`. `tauri` and `tauri-build` are also pinned with `=` in `Cargo.toml`.
- Adding a dependency is a HIGH-risk trigger: the task's plan names it, the owner approves it, and the task adds a row here with its license.

Last updated: 2026-12-05 by `m0-tauri-scaffold`.

## Toolchain

| Tool | Minimum | Why |
| --- | --- | --- |
| Node.js | 22.22.2 | `jsdom` 31 requires `^22.22.2`; `vitest` 5 requires `^22.12.0` (`engines` in `package.json`) |
| npm | the one shipped with Node | lockfile v3 |
| Rust | 1.94 | `rust-version` in `src-tauri/Cargo.toml`; `tauri-plugin-dialog` 2.9.0 requires 1.94 |

## Front end: runtime

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT | JS bindings to the Tauri core (IPC, window) |
| `@tauri-apps/plugin-log` | 2.10.2 | MIT OR Apache-2.0 | JS side of the activity log (`log:default` capability) |

## Front end: development

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@tauri-apps/cli` | 2.13.0 | Apache-2.0 OR MIT | `tauri dev`, `tauri build`, `tauri icon` |
| `svelte` | 5.60.2 | MIT | UI framework (compiled into the bundle) |
| `@sveltejs/vite-plugin-svelte` | 7.3.3 | MIT | Svelte support in Vite |
| `vite` | 8.4.1 | MIT | Dev server and bundler |
| `typescript` | 6.0.3 | Apache-2.0 | Type checking (7.x is not yet supported by typescript-eslint and svelte-check) |
| `svelte-check` | 4.7.9 | MIT | Type checking of `.svelte` files |
| `eslint` | 10.16.0 | MIT | Linter |
| `@eslint/js` | 10.0.1 | MIT | ESLint recommended rules |
| `typescript-eslint` | 8.74.0 | MIT | ESLint rules and parser for TypeScript |
| `eslint-plugin-svelte` | 3.24.1 | MIT | ESLint rules for Svelte |
| `svelte-eslint-parser` | 1.13.0 | MIT | ESLint parser for Svelte |
| `globals` | 17.15.0 | MIT | Browser and Node global names for ESLint |
| `prettier` | 3.10.2 | MIT | Formatter |
| `prettier-plugin-svelte` | 4.2.0 | MIT | Prettier support for Svelte |
| `vitest` | 5.1.2 | MIT | Unit tests |
| `jsdom` | 31.0.1 | MIT | Simulated DOM for unit tests |

## Rust (`src-tauri`)

| Crate | Version | Kind | License | Purpose |
| --- | --- | --- | --- | --- |
| `tauri` | 2.13.0 | normal | Apache-2.0 OR MIT | Application shell, windows, IPC |
| `serde` | 1.0.229 | normal | MIT OR Apache-2.0 | (De)serialization for IPC payloads |
| `serde_json` | 1.0.154 | normal | MIT OR Apache-2.0 | JSON for IPC and config; used by the config test |
| `tauri-plugin-log` | 2.10.2 | normal | Apache-2.0 OR MIT | Activity log: file target in `<data>/logs/`, size rotation, JS bridge |
| `log` | 0.4.35 | normal | MIT OR Apache-2.0 | Logging facade used by the app's own events |
| `regex` | 1.13.2 | normal | MIT OR Apache-2.0 | Redaction of secrets in log lines; linear-time matching on any input |
| `sha2` | 0.11.3 | normal | MIT OR Apache-2.0 | SHA-256 of content above the 1 MB log cap |
| `tauri-plugin-dialog` | 2.9.0 | normal | Apache-2.0 OR MIT | Native Open/Save and question dialogs, opened from Rust only (the web view has no dialog permission) |
| `tauri-build` | 2.8.0 | build | Apache-2.0 OR MIT | Build script: context, capabilities, icons |

Transitive dependencies are not listed, except those added by `tauri-plugin-dialog`: `rfd` 0.18.0 (MIT; native dialogs, GTK 3 back end on Linux), `tauri-plugin-fs` 2.8.0 (Apache-2.0 OR MIT; only its `FilePath` type is used, the fs plugin is not registered and has no permission) and `objc2-uniform-type-identifiers` 0.3.2 (Zlib OR Apache-2.0 OR MIT; macOS only). All licenses above are permissive and compatible with the project's MIT license.
