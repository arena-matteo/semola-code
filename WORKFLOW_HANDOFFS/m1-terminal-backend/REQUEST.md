# REQUEST: m1-terminal-backend

## Owner (2026-12-14)

> avvia prossimo task

Next roadmap task (docs/ROADMAP.md, T27):

```text
Slug: m1-terminal-backend
Intent: portable-pty session manager in Rust: spawn default shell per OS (§Architecture), write, resize, kill; stream output over a Tauri channel with watermark flow control.
Task class: substantial
Context: KB §e (S34, S35, S36); TM-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-terminal-backend/.
Constraints: Windows requires 10 1809+ (ConPTY). Login shell on macOS/Linux. Sessions killed on window close. No shell command strings from the front end other than profile path/args. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-terminal-backend, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust integration test spawning `echo` via the default shell on each CI OS; flow-control unit test.
Out of scope: UI. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-ci-pipeline
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml pty (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: terminal/PTY and process spawning; new dependencies (portable-pty)
```

## Owner's earlier decisions that apply

- Logging (2026-12-05, D13): terminal input and output are logged, locally only, never uploaded; no passwords, usernames or session tokens ("no, password username e token di sessione no. Il resto pero` si"). The core already has `TerminalLog` (`<data>/logs/terminal/<launch>-<terminal>.log`) with the password-prompt filter and redaction.
- Architecture (ADR-0002): the PTY is a new BE4FE crate (`pty`, named in docs/ARCHITECTURE.md as a later module); a new crate in `docs/architecture/layers.json` needs the owner's approval in a plan.

## Owner's request after the CI of PR #78 (2026-12-15): CR-001

On macOS a killed shell was still alive after 60 s: the app sends only a hang-up, which a program may ignore. Asked whether to plan a forced end, the owner answered "si, ma cosa comporterebbe in fase di utilizzo app?" and, between ending only the shell and ending also the programs it started, "ok, solo la shell, prepara il piano dopo il merge".

## CR-002 (2026-12-16): a killed terminal can block on macOS

Found by the CI of PR #80, not by the owner. Told of the hang, of what is certain and what is only likely, and asked about merging PR #80 first and planning this change before the one on the terminal panel's resize:

> confermo

The macOS CI of PR #81 showed that the 1 s limit of closing the app is too short. Proposed: 3 s, only a limit, in a revision 5 of the plan:

> approvo
