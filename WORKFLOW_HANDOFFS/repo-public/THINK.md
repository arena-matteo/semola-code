# THINK: repo-public

## Evidence (collected 2026-12-11, `env/dev` c8dd488, every branch fetched)

- Visibility `private`; the only collaborator is the owner (`arena-matteo`); forking allowed, issues on, wiki off; default workflow token read-only; `LICENSE` (MIT) present.
- **History audit** (all commits of all branches):
  - identities: only `48468119+arena-matteo@users.noreply.github.com` (author and committer) and GitHub's `noreply@github.com` as committer of web merges; no other email in any file of any revision;
  - secret-like strings: only the fake fixtures of the redaction tests (`AKIAIOSFODNN7EXAMPLE`, `ghp_…` / `github_pat_…` / `xoxb-…` samples);
  - paths: test fixtures (`/home/u/…`, `/home/semola/x`…) and, in old evidence before `redact-home-paths`, the real workspace path `/home/semola/Documents/workspace/…`; the account name `semola` is also the git author name, so it reveals nothing new;
  - log files: four M0 evidence `.log` files in old commits (startup lines, data dir, Vite and WebKit messages), no environment dump, no file content; not in the current tree.
- README says the repository is private and its Actions minutes are billed (quota used up until 2027-01-01); CONTRIBUTING says GitHub Free cannot protect branches of a private repository.
- On a public repository, GitHub Free offers branch protection, secret scanning with push protection, interaction limits, and free minutes on standard runners.

## Decisions

1. **Visibility public** (owner): everyone can see, clone and download the code.
2. **Nobody else can change it** (owner, "per il momento"):
   - push: only collaborators can push, and the owner is the only one; nobody is added;
   - interaction limit **collaborators only** for six months (GitHub's longest), renewable: people who are not collaborators cannot open issues or pull requests or comment;
   - forks: a public repository can always be forked; a fork changes nothing here;
   - Actions on pull requests from forks need approval for every outside contributor.
3. **Branch protection** on `main` and `env/dev`, now available: changes only through a pull request (no required approvals, the owner works alone), no force push, no deletion; administrators are not enforced, so the owner can still do the fast-forward of `env/dev` after a promotion (CONTRIBUTING); `.githooks/pre-push` stays as the local guard. Required status checks are left for later, once CI runs green again.
4. **Secret scanning and push protection** on. The fake tokens of the redaction tests may raise alerts: they are closed as "used in tests".
5. **Identity unchanged** (owner): commits, merges and pushes keep the no-reply address; the pre-push hook keeps refusing any other.
6. **Docs:** README (public repository; CI minutes free on standard runners, the quota exception no longer needed once CI runs; merge rule), CONTRIBUTING (protection on GitHub plus the hook; read-only for others), CHANGELOG.
7. **Order:** this task runs before `arch-core-crate`; that plan does not change.

## Deviations

- Forks cannot be turned off on a public repository; they do not change this repository.
- Interaction limits last at most six months; renewing them is a reminder in issue #31.

## Risk

Approval-gate level **HIGH**: publishing the code and its whole history cannot be undone (clones, forks and caches stay), and repository security settings change.

Rollback: visibility back to private (copies already made stay); protection, interaction limits and scanning can be turned off.

## Contingencies

- If a setting is refused by the API, it is done by hand in the GitHub settings page, or recorded as not applied, and the owner is told.
- If secret scanning push protection blocks a push of a test fixture, the fixture is changed so that it no longer looks like a real token.
