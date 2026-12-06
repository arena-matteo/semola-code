# m0-portable-packaging: THINK (decision record)

## Evidence (collected 2026-12-06)

| Item | Value | Source |
| --- | --- | --- |
| Versions | `0.0.0` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`; no tags, no releases | files, `git tag`, `gh release list` |
| Bundling | `bundle.active` is `false`. `tauri build` (tauri-cli 2.13.0) accepts `--config <file>` (merged over `tauri.conf.json`), `--bundles <list>` and `--target universal-apple-darwin` | `npx tauri build --help` |
| Portable data dir | `data/` beside the executable (Windows, Linux tar.gz), beside the `.AppImage` file, `semola-code-data/` beside `Semola Code.app` on macOS | `src-tauri/src/data_dir.rs` header, README |
| Launch signal | every launch writes an `app.start` event to `<data>/logs/` | `src-tauri/src/lib.rs` |
| Artifact actions | `actions/upload-artifact` v7.0.2 = `cf430e030ddbb5b0abf93d22962f4752f3646cd9`, `actions/download-artifact` v8.0.2 = `9000827ccba6bdab643e8b6fd33ac0654aef8333`; other actions as pinned in `ci.yml` | `gh api repos/<repo>/releases/latest` |
| Windows VM | `/dev/kvm` usable, 8 CPUs, 15 GB RAM, 1.1 TB free; `swtpm`, `edk2-ovmf` (Secure Boot firmware), `qemu-kvm`, `libvirt-daemon-kvm`, `gnome-boxes` 50 installed; no Windows image on disk | `rpm -q`, `free`, `df` |
| Owner machines | Linux only (this PC). No Windows PC, no Mac | REQUEST.md |
| Actions minutes | Free plan: 2000 min/month for private repos; Linux 1x, Windows 2x, macOS 10x. T06 used about 220 | m0-ci-pipeline evidence |

## Decisions

1. **Release configuration.** `src-tauri/tauri.release.conf.json` turns bundling on for release builds only (`bundle.active: true`, the icon set, AppImage). Debug builds and `npm run verify` stay unchanged.
2. **Layouts**, assembled by `scripts/release/package.py` (standard library only, with `unittest` tests in `scripts/release/`). Asset names carry the version and the platform:
   - `semola-code-<v>-windows-x64.zip`: `Semola Code/semola-code.exe` and an empty `Semola Code/data/` with a short `README.txt` (the portable data dir);
   - `semola-code-<v>-macos-universal.zip`: `Semola Code.app` (universal arm64 + x64 binary, one artifact for both Macs) and `semola-code-data/`, zipped with `ditto` to keep the bundle intact;
   - `semola-code-<v>-linux-x86_64.AppImage`, built on Ubuntu 22.04 for the GLIBC floor (R8);
   - `semola-code-<v>-linux-x86_64.tar.gz`: `semola-code/semola-code` and `semola-code/data/`;
   - `SHA256SUMS.txt` for all of them.
3. **Workflow `.github/workflows/release.yml`.**
   - Triggers: `push` of tags `v*`, and `pull_request` when the release files change (`.github/workflows/release.yml`, `scripts/release/**`, `src-tauri/tauri.release.conf.json`). A pull request builds, smoke-tests and uploads workflow artifacts only. `workflow_dispatch` cannot start a workflow that is not yet on `main`.
   - Build jobs `package (linux)`, `package (windows)`, `package (macos)`: same pinned actions and toolchain as `ci.yml`. On pull requests macOS builds `aarch64-apple-darwin` only, to halve the most expensive job; tags build `universal-apple-darwin`.
   - **Launch smoke** in every build job (`scripts/release/smoke.py`): start the packaged binary with a temporary `--data-dir`, wait until `app.start` appears in its log (60 s at most), stop it. Linux runs it under `xvfb-run`. This is the only launch check macOS gets (no Mac, see Deviation).
   - Job `release`, tags only, `permissions: contents: write` for this job alone: fails unless the tag equals `v` + the version in `tauri.conf.json`; downloads the build artifacts, writes `SHA256SUMS.txt`, and runs `gh release create <tag> --draft --prerelease --verify-tag` with the assets. Nothing is published: publishing is an owner action on GitHub.
   - Read-only permissions everywhere else, no secrets beyond the job's `GITHUB_TOKEN`, no signing.
4. **Cheaper record-only pull requests.** A `changes` job in `ci.yml` (plain `git diff`, no third-party action) reports whether the PR touches anything outside `WORKFLOW_HANDOFFS/`, `docs/` and `*.md`. If it does not, `verify` runs on Linux only. This keeps "merge only after a green run" affordable for the S6 record PR and for later ones.
5. **Windows spike (S3)**, in a clean Windows 11 VM in GNOME Boxes, by owner decision.
   - The owner downloads the Windows 11 ISO from Microsoft's download page (no account and no activation needed for a test VM). Boxes creates the VM with TPM and Secure Boot.
   - The bare zip from the S2 run reaches the VM over a temporary HTTP server on the host, bound to the VM network only, stopped right after.
   - Checks: unzip, start `semola-code.exe` with no installer and no admin rights, note SmartScreen, the window, `data/` filled beside the exe, open and save a file, close. The WebView2 runtime version is read from the registry (`reg query`).
   - Result in `evidence/windows-spike.txt` and a screenshot of the VM window, then a dated "Status update" for R1 in `docs/STACK_DECISION.md`.
6. **WebView2 fixed-runtime zip.** Windows 11 ships WebView2, so if the bare exe works in the clean VM the fixed-runtime zip (≈180 MB) is not shipped in `v0.1.0-alpha.1`; the Status update records it as the fallback for machines without WebView2. If the bare exe fails, the Executor stops and the Planner revises the plan (the fixed-runtime variant becomes a step).
7. **Manual check on Linux (S4)**: the owner starts the AppImage and the tar.gz binary from the S2 artifacts on this PC, with a short checklist (window, data dir beside the file, open and save). Windows is covered by S3; macOS by the CI launch smoke only.
8. **Version** `0.1.0-alpha.1` in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json` (S5), with README "Portable builds" (downloads, layouts, data folder, unsigned-app warnings: SmartScreen, macOS quarantine `xattr`, AppImage FUSE) and CHANGELOG.
9. **Tag (S6).** Annotated tag `v0.1.0-alpha.1` on the merged `main` commit, local no-reply identity, pushed once. The release run must produce a draft pre-release with the five assets; the sums are re-checked after download. The S6 report reaches `main` through a record-only PR (decision 4).

## Deviations

- **macOS is not launched by a person.** The owner has no Mac; the `.app` is launched only by the CI smoke on the macOS runner (arm64 build on PRs, universal on the tag). Gatekeeper and quarantine on a downloaded copy stay untested; the README documents the `xattr` command (R7).
- **One macOS artifact** (universal) instead of separate arm64 and x64 zips: same coverage, one download, and the ROADMAP counts 4-5 artifacts.
- **Fixed-runtime WebView2 zip** depends on the spike (decision 6), as the ROADMAP allows.

## Risk

Approval-gate candidate **HIGH**: cross-platform packaging; release step.

Mitigations:
- the release is a draft pre-release; nothing is published or announced;
- write permission only in the tag-only `release` job, which checks tag against version;
- actions pinned by SHA, no signing keys or extra secrets;
- every artifact is launched at least once (VM, owner on Linux, CI smoke);
- Actions cost estimated at about 110 billed minutes per PR run of `release.yml` (macOS dominates) and about 190 for the tag run. T07 should stay near 500-650 minutes in total with the CI runs, within the monthly 2000.

**Rollback:** `git revert` of the squash commit; delete the draft release and the tag (`gh release delete`, `git push --delete origin v0.1.0-alpha.1`) only with the owner's confirmation. The VM and the ISO stay on the owner's PC and can be deleted from GNOME Boxes.

Contingencies: K1..K12 apply as written in change-assurance
