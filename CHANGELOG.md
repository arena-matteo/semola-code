# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Knowledge base, feature specification and stack decision (`docs/`).
- Agent-workflow template, project context, git hooks and repository conventions.
- Roadmap (`docs/ROADMAP.md`), including text conversions (TX-01…TX-09) and the activity log (DG-01, DG-02).
- Application scaffold: Tauri 2.13 shell with a strict CSP, Svelte 5 + TypeScript front end built by Vite, desktop, Android and iOS icon sets.
- Quality gates: ESLint, Prettier, svelte-check, Vitest and Rust unit tests, `cargo fmt` and `clippy`, all chained by `npm run verify`.
- `docs/DEPENDENCIES.md`: every direct dependency with version and license.
- Portable data directory: chosen from `--data-dir`, `SEMOLA_DATA_DIR`, the directory beside the executable (AppImage and macOS aware), or the OS config dir with a not-portable warning. `settings.json` is read and written atomically through the `get_app_info`, `read_settings` and `write_settings` commands, and the window shows the directory in use.

### Fixed

- `pre-push` hook no longer rejects commits that are already published on the remote.
- Agent-workflow certifier (template 1.5.1 and 1.5.2): reads the Contingencies statement from the decision record, and recognises steps completed under earlier plan revisions.
