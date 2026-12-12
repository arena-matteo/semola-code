# roadmap: THINK r4, evolution EV-003 (explorer icons, git, GitHub/GitLab, Claude)

**Kind:** `evolution`.

**Trigger:** owner messages of 2026-12-12 (verbatim).

First, the question: "ho una domanda. E` prevista una palette di colori anche per cartelle e file nel navigatore del workspace a sinistra dell'APP?"

Then, after the answer that nothing of the kind is planned and three questions (icons, colors or both; when; git status too):

"1 : entrambe; 2 : quando lo ritieni opportuno; 3 : si (in futuro mi piacerebbe introdurre la possibilita` di accedere attraverso semola-code a claude, cosi da poter chattare o tramite claude code implementare cose da terminale dell'app, e al mio account github/gitlab cosi da poter navigare progetti e lo storico dei commit sui vari branches con possibilita di visualizzazione grafica del tutto in una apposita sezione. Questo ci starebbe molto bene con il punto 3 'Se includere anche lo stato git') Grazie"

Then, to the proposal below (icons in M1 after m1-themes, git status in M2, history, accounts and Claude in a new milestone M4, a Claude Code terminal profile in M2): "si, procedi".

**Observed vs expected.**
- Observed: the explorer shows names only; no feature or task gives files and folders icons or colors; FEATURES "Won't (this release)" lists "Git integration UI"; nothing covers git, GitHub/GitLab accounts or Claude.
- Expected: the owner's features in FEATURES and in ROADMAP tasks, at a time decided here (the owner: "quando lo ritieni opportuno").
- Also observed (pre-existing, `env/dev` 7696e6c): `check_roadmap.py` fails with "arch-core-crate: dependency arch-module-boundaries is not an earlier slug": since D15 the architecture tasks depend on `arch-module-boundaries`, a task done directly (its audit trail exists) that has no TASK REQUEST block. The check only accepts earlier blocks.

## Evidence

- `src/lib/explorer/Explorer.svelte`: a row is a twisty and the name; the only icons are the header buttons.
- The language registry (m1-language-registry) gives every file a language id by name, extension and `#!`; m1-syntax-highlighting puts colors in theme tokens (`--wb-syntax-*`); m1-themes (T26) will own the palettes.
- FEATURES: 69 features (Must 40, Should 19, Could 10), milestones M0–M3; "Won't (this release)": extension marketplace, "Git integration UI, debugger, remote development", bundled language servers, SAML.
- ROADMAP: 67 TASK REQUEST blocks; M3 Later (T59–T62); T50 `m2-terminal-profiles` (TM-02); T35 and T58 release tasks list their milestone's tasks as dependencies.
- External facts for the new tasks (git libraries for Rust, the OS credential stores, the GitHub and GitLab APIs and their sign-in flows, the Claude API, file-icon sets and their licenses) are **not yet retrieved**: E2-KB retrieves them into a new KB topic, with sources; the decisions below that depend on them are marked so and become constraints of the tasks, not settled choices.

## Proposed decisions

1. **FX-06 File and folder icons and colors** (owner: both). Explorer rows and tabs show an icon per file type, from the language registry (language, then special file names such as `Dockerfile`, `package.json`), and per folder kind (`src`, `test`, `docs`, `.git`, `node_modules`…, open and closed), with colors from the active theme (new theme tokens beside the syntax ones). Original or permissively licensed icons only (license recorded; which set is decided in the task from E2's evidence). Should, M1, task `m1-file-icons` after `m1-themes`, a dependency of `m1-mvp-release`.
2. **SC-01 Git status** (owner: yes). For files inside a git repository: modified, added, untracked, deleted, ignored, conflict, shown as a color and a letter (M, A, U, D…) on explorer rows, folders that contain changes and tabs; the current branch in the status bar; refreshed with file watching. Local repository only, no account; read-only (no commit, push or checkout from the app in this feature). Should, M2, task `m2-git-status` (HIGH-risk candidate: new dependency, a git library or the `git` executable, decided in the task from E2).
3. **New milestone M4 Integrations**: after M2's v1.0, because these connect the editor to the network and to accounts, and they are larger than M3's optional extras.
   - **SC-02 Git history view** (Could, L): an activity-bar section with branches, the commit list and a graph of branches and merges, a commit's details and changed files (diff with the comparator of M2); local repository first. Task `m4-git-history`.
   - **SC-03 GitHub and GitLab accounts** (Could, L): sign in to GitHub and GitLab (also self-hosted GitLab), list the user's projects, browse branches and commit history in the same section, open a project by cloning it into a chosen folder. Tasks `m4-git-accounts` (sign-in, tokens) and `m4-remote-history` (projects, branches, history).
   - **AI-01 Claude in the app** (Could, L): a panel to chat with Claude, with the current selection or file as context on request. Task `m4-claude-chat`.
   - **Credentials rule (new D16 and Architecture subsection):** tokens and API keys are kept only in the OS credential store (Windows Credential Manager, macOS Keychain, Linux Secret Service), never in `settings.json`, never in the log (consistent with DG-01: no passwords, usernames or session tokens) and never sent anywhere but their own service; signing out deletes them. Each of these tasks is a HIGH-risk candidate (credentials, network access, new dependencies).
4. **AI-02 Claude Code in the terminal** (Could, S): once TM-01 exists, `claude` already runs in the integrated terminal; M2's `m2-terminal-profiles` adds a ready "Claude Code" profile when the `claude` command is found. A constraint in T50, no new task.
5. **FEATURES:** the rows above; requested-feature rows "File and folder icons and colors", "Source control (git status, history, GitHub/GitLab)", "Claude integration"; milestone lists with M4; "Git integration UI" leaves the Won't list (debugger and remote development stay); counts. Priorities: requested features are Must by default, but the owner left the timing to the agent, so these are Should (FX-06, SC-01) and Could (SC-02, SC-03, AI-01, AI-02), noted in the counts paragraph.
6. **ROADMAP:** blocks T64 `m1-file-icons` (before T35, added to its dependencies), T65 `m2-git-status` (before T58, added to its dependencies), section "M4 — Integrations" with goal, demo, acceptance and blocks T66 `m4-git-history`, T67 `m4-git-accounts`, T68 `m4-remote-history`, T69 `m4-claude-chat`; T50 constraint; milestone table (M1 27, M2 25, M4 4); D16; Architecture subsection "Credentials"; HIGH-risk rows.
7. **The check:** `check_roadmap.py` accepts a dependency that is an earlier block **or** a task already done outside the backlog, recognised by an approved plan in `WORKFLOW_HANDOFFS/<slug>/` (`plan.r*.approved.json`), so `arch-module-boundaries` passes and a typo still fails.

## Impact (C2)

- **affected_paths:** `docs/KNOWLEDGE_BASE.md`, `docs/FEATURES.md`, `docs/ROADMAP.md`, `WORKFLOW_HANDOFFS/kb-feature-spec/checks`, `WORKFLOW_HANDOFFS/roadmap/checks`.
- **Reopened:** the earlier steps whose paths include affected paths (S1–S3, C3–C6, D2–D5), re-verified by E6-VERIFY.
- **Invariants:**
  - existing feature IDs and task slugs unchanged; every existing Must still covered;
  - no source code;
  - KB topics a–o unchanged except the Sources table;
  - existing task blocks unchanged except T35 and T58 dependencies and the T50 constraint.
- **Baseline note:** the frozen baseline records `roadmap-check FAIL` (the pre-existing defect above); E5-CHECK fixes it and the post run must show it PASS. It is listed as a known failure of the baseline, not as a regression.

## Insertion (C3)

`new_milestone`: every r3 step is complete. The E-steps are appended after them.

## Risk

Approval-gate level **MEDIUM**: docs and one check script; no code, no dependency. The HIGH risks belong to the future tasks and are listed for them. Rollback: `git revert` of the EV-003 squash commit.

Contingencies: K1..K12 apply as written in change-assurance
