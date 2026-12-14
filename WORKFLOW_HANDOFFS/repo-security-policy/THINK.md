# THINK: repo-security-policy

## Evidence (2026-12-14, `env/dev` d04314d)

- No `SECURITY.md` at the root, in `.github/` or in `docs/` (`ls SECURITY.md .github/SECURITY.md docs/SECURITY.md`: none).
- Private vulnerability reporting is enabled (`gh api repos/arena-matteo/semola-code/private-vulnerability-reporting` → `enabled: true`).
- `CONTRIBUTING.md`, section "Public repository", lists the repository's protections (secret scanning, push protection, interaction limits) but no reporting channel.
- `.prettierignore` excludes `*.md`, and `npm run verify` checks no Markdown: the change cannot affect the build or the tests.
- CI runs `verify` on Linux only for pull requests that touch only records and documentation (`.github/workflows/ci.yml`, job `changes`); the required checks are `changes`, `actionlint`, `handoffs`, `msrv`, `verify (ubuntu-22.04)`.

## Decisions

1. Add `SECURITY.md` at the root: report privately through the Security tab ("Report a vulnerability"), never in a public issue; what to include; best-effort acknowledgement; fixes through the normal `fix/` flow and change assurance; supported versions (latest release and `main`); scope (the editor, its Tauri back end, the build and release scripts, the workflow tooling) and out of scope (third-party dependencies upstream, the user's own environment).
2. In `CONTRIBUTING.md`, section "Public repository", add one line that points to `SECURITY.md`.
3. Check: a single command that confirms both texts exist. Then PR into `env/dev`, required checks green, squash-merge.

## Risk

LOW: documentation only, no code, no behaviour, no data format. Rollback: revert the squash commit.
