# m0-ci-pipeline: THINK (decision record)

## Evidence (collected 2026-12-06)

| Item | Value | Source |
| --- | --- | --- |
| Repository | private, default branch `main`; owner account on GitHub Free | `gh repo view`, `gh api user` |
| Actions minutes | Free plan: 2000 min/month for private repos; multipliers Linux 1x, Windows 2x, macOS 10x | GitHub billing documentation; owner informed |
| `actions/checkout` | v7.0.1 = `3d3c42e5aac5ba805825da76410c181273ba90b1` | `gh api repos/actions/checkout/releases/latest` |
| `actions/setup-node` | v7.2.0 = `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` | same |
| `actions/setup-python` | v7.1.0 = `6d4fd22b20465ccc0f7354476588e8df7c9ca0e0` | same |
| `Swatinem/rust-cache` | v2.9.3 = `d1527c8f67ef9af357290475d4af4b0fab8f12e0` | same |
| `dtolnay/rust-toolchain` | branch `1.100.0` = `d5e4d57b030548f435d0befec15ff413a2c60eff`, branch `1.94.0` = `46ce8032f0e3e2d70554c4eb1961fc1ca5fde79f` (the branch name selects the toolchain) | `gh api repos/dtolnay/rust-toolchain/commits/<branch>` |
| actionlint | 1.7.12, image `docker.io/rhysd/actionlint@sha256:9d36088643581e728c969f35141f88139fec77280b2be23c1f66f8e40e1025e7` | `podman pull`; local podman available |
| Local toolchain | rustc 1.100.0, Node 22.23.1; project `rust-version` 1.94, `engines.node` `^22.22.2` | `rustc --version`, `node --version` |
| Line endings | `.gitattributes` has `* text=auto eol=lf`, so Windows checkouts keep LF and Prettier stays green | `.gitattributes` |
| Handoff validation | `validate_handoff.py` needs `jsonschema` (4.26.0 in `.venv`). Run on every JSON under `WORKFLOW_HANDOFFS/`, older records fail: reports from tasks before the 1.5.x certifier fixes ("Execution report requires an approved plan"), and change-assurance records, which are not handoffs and have their own certifier | local run 2026-12-06 |
| Hooks | `.githooks/pre-push` only checks no-reply emails; `npm run verify` has so far been run by hand before each push | `.githooks/pre-push` |

## Decisions

1. **One workflow**, `.github/workflows/ci.yml`:
   - triggers `pull_request` (to `main`), `push` (to `main`) and `workflow_dispatch`;
   - `permissions: contents: read` and no secrets;
   - `concurrency` per ref, cancelling superseded PR runs;
   - a `timeout-minutes` on every job.
2. **Matrix, per the owner's choice.** Job `verify` runs on `ubuntu-22.04`, `windows-latest` and `macos-latest` for pull requests and manual runs, and on `ubuntu-22.04` only for pushes to `main` (one `fromJSON` expression).
   - Job names are stable (`verify (<os>)`, `msrv`, `handoffs`, `actionlint`), so they can become required checks later.
   - Linux builds on Ubuntu 22.04 for the AppImage GLIBC floor (KB S4).
3. **`verify` steps.** Every action is pinned to a commit SHA, with the version in a comment.
   - `actions/checkout`, `actions/setup-node` (Node 22.23.1, npm cache), `dtolnay/rust-toolchain@1.100.0` (rustfmt, clippy; same as the local toolchain, so lints match), `Swatinem/rust-cache` (workspace `src-tauri`).
   - On Linux, the Tauri 2 system packages: `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev patchelf`.
   - Then `npm ci`, `npm run verify` and a debug build `npm run tauri build -- --debug --no-bundle`.
4. **`msrv`** (Linux): `cargo check --locked --all-targets` with `dtolnay/rust-toolchain@1.94.0`. It proves the declared `rust-version` still builds.
5. **`handoffs`** (Linux): `actions/setup-python` (3.13) and `pip install jsonschema==4.26.0`.
   - `scripts/ci/validate_changed_handoffs.py <base> <head>` validates the handoff JSON files (objects with `handoff_id` and `stage`) added or modified between base and head, with `--check-files`, plus `skills/agent-workflow/handoff.example.json`.
   - Base: the PR base for pull requests, `github.event.before` for pushes (the parent when that is all zeros), the parent commit for manual runs.
   - Older failing records are untouched (see Evidence). Change-assurance records are skipped and named in the output.
   - The script has its own `unittest` tests, run by the same job.
6. **`actionlint`** (Linux): the pinned actionlint image runs on `.github/workflows/`. The same image runs locally through podman in S1.
7. **Required checks.** On GitHub Free, branch protection and rulesets are not available for private repositories, so the checks cannot be enforced by GitHub. The rule becomes procedural: a PR is merged only after its CI run is green. The README states this.
8. **Portability fixes.** S2 opens the PR and iterates until all jobs are green. A failure that reveals a real platform bug (Windows paths, macOS behaviour) is fixed in `src`, `src-tauri/src`, `package.json` or `scripts/ci` within S2. Each fix is its own Conventional Commit, listed in the S2 report with the failing log line.

## Deviation

The ROADMAP asks for all three OS on every push to `main`. By the owner's decision, pushes to `main` run Linux only; PRs and manual runs keep all three.

## Risk

Approval-gate candidate **HIGH**: CI configuration (build matrix).

Mitigations:
- read-only token and no secrets;
- third-party actions pinned by SHA and the actionlint image by digest;
- no deployment or release step;
- the minutes cost was decided by the owner.

**Rollback:** delete `.github/workflows/ci.yml` (`git revert`). No product code changes unless S2 finds a portability bug, and each such fix is a separate revertible commit.

Contingencies: K1..K12 apply as written in change-assurance
