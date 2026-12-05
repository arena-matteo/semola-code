# m0-tauri-scaffold: THINK (decision record)

## Evidence (collected 2026-12-04)

| Item | Value | How it was obtained |
| --- | --- | --- |
| Local toolchain | node v22.23.1, npm 10.9.8, rustc/cargo 1.100.0; Fedora 45 with webkit2gtk4.1-devel, gtk3-devel, openssl-devel, librsvg2-devel, libappindicator-gtk3-devel installed; Wayland session | `node -v`, `rustc -V`, `rpm -q …` |
| Tauri crates | `tauri` 2.13.0 (needs rust 1.92+), `tauri-build` 2.8.0, both Apache-2.0 OR MIT. crates.io "latest" is **3.0.0-alpha.6**: not used | `cargo info tauri@2`, `cargo search` |
| Tauri JS | `@tauri-apps/cli` 2.13.0, `@tauri-apps/api` 2.13.0 (Apache-2.0 OR MIT) | `npm view` |
| UI | svelte 5.60.2, vite 8.4.1, @sveltejs/vite-plugin-svelte 7.3.3 (peers: vite ^8, svelte ^5.46.4) | `npm view` |
| TypeScript | Latest is 7.0.2, but typescript-eslint 8.74.0 requires `<6.1.0` and svelte-check 4.7.9 requires `^5 or ^6`. **Pin 6.0.3** | `npm view … peerDependencies` |
| Lint/format/test | eslint 10.16.0, typescript-eslint 8.74.0, eslint-plugin-svelte 3.24.1, prettier 3.10.2, prettier-plugin-svelte 4.2.0, svelte-check 4.7.9, vitest 5.1.2 (vite ^8 OK), jsdom 31.0.1, @testing-library/svelte 5.4.2. All MIT except TypeScript (Apache-2.0) | `npm view` |

## Options

1. `npm create tauri-app` (svelte-ts template). Fast, but interactive. It adds `tauri-plugin-opener` and demo code we would then remove, and the template contents aren't pinned.
2. **Author the files by hand with exact pinned versions.** Deterministic and minimal: only what ADR-0001 needs.

Chosen: option 2.

## Approach and constraints

- `package.json` uses exact versions (`--save-exact`). Both `package-lock.json` and `src-tauri/Cargo.lock` are committed.
- Crates are pinned in `Cargo.toml` (`tauri = "=2.13.0"`, `tauri-build = "=2.8.0"`).
- `tauri.conf.json`:
  - `productName` "Semola Code"; one window titled "Semola Code".
  - Strict CSP `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:`. `unsafe-inline` for styles is needed by Svelte scoped styles injected at runtime in dev (UNVERIFIED; drop it if the build works without).
  - No remote URLs; capabilities `core:default` only.
  - `bundle.active: false`: packaging belongs to `m0-portable-packaging`.
- Identifier: `io.github.arena-matteo.semola-code`.
- A Rust `setup` hook prints `semola: ready` once the window exists. The S6 launch smoke check greps for it.
- No Tauri plugins in this task.

## Blast radius

New files only: about 20 files at the root, in `src/` and in `src-tauri/`. `README.md` and `CHANGELOG.md` are edited. Nothing outside the repository is written, except the npm and cargo caches in the home directory.

## Risk (skills/approval-gate)

**HIGH**: more than 10 files. Also MEDIUM triggers: new dependencies, build configuration.

Rollback: delete branch `chore/m0-tauri-scaffold` (nothing is merged before the PR). Locally, `git clean -fdX` removes the ignored `node_modules/`, `dist/` and `src-tauri/target/`.

## Open questions

None blocking.
