---
name: adoption-upgrade
description: Adopt the agent-workflow method in an existing, partially implemented project, or upgrade a project that uses an earlier version of the method. Use when the user wants to bring the method into a project, continue a project built with an older version, or resolve upgrade conflicts.
---

# Adoption and Upgrade

Both operations are done by the `wf` command line, which is **dry-run by default**. `--apply`, `rollback` and `uninstall` change the method files themselves and are **human-only**: agents may run the read-only commands (`wf detect`, `wf adopt` / `wf upgrade` without `--apply`, `wf doctor`, `wf adopt-task`) and help interpret the report, but never apply. Both work for any kind of project (software of any stack, infrastructure, data, documents...): detection is a neutral, extensible registry and never assumes a domain. Full option list: `wf <command> -h`; human guides: `ADOPTION_GUIDE.md`, `UPGRADE_GUIDE.md`.

Which one: a project that never had the method is adopted; a project with any earlier version, also one before 1.5.0 or copied by hand, is upgraded. `wf detect` recommends one of the two. If `wf adopt` reports an earlier install in other folders, do not apply it: it would add a second copy.

## 1. Adopt the method in an existing project (brownfield)

Run the commands of the template you want to install (`python <template>/skills/agent-workflow/wf.py ...`).

1. `wf detect --target <project>`: what is already there (earlier install, AI instruction files, detected stacks, tests, git state).
2. `wf adopt --target <project> [--layout github|template] [--harness local|copilot] [--with-hooks] [--probe "<test command>"]`: dry-run. Shows every file that would be added, any collision, and writes nothing. Prefer layout `github` (`.github/agents|instructions|skills`, where AI tools look); `template` keeps `agents/`, `instructions/`, `skills/` at the root.
3. Review the plan, then repeat with `--apply`. The engine adds the agents, instructions and skills, `.agent-workflow/` (state, backup, `adoption-report.md` or `upgrade-report.md`, `discovery.json`) and a **draft** `project-context.md`. It never edits project code, an existing `project-context.md`, `WORKFLOW_HANDOFFS/`, or a file it does not own (a foreign file at one of its paths stays untouched and the template version is written as `<name>.new`). For another AI tool's folder conventions use `--agents-dir/--instructions-dir/--skills-dir/--context-file`; your own project markers go in `.agent-workflow/detectors.json`.
4. Complete `project-context.md` with the human: confirm the detected test/build commands (`<confirm>` marks guesses), protected or generated paths (generated or vendored folders, caches, large binary assets), approvers for HIGH-risk plans, the regression suite.
5. `wf doctor` must report no problems.
6. Work that was already in progress: `wf adopt-task <slug> --base <git ref>` writes an evidence pack (`WORKFLOW_HANDOFFS/<slug>/context/as-is.json` and `as-is.md`: branch, commits since the base, changed files with digests, tests, commands). The Promptizer indexes it as an artifact so the remaining work is planned from the real state; the task itself then follows the normal chain. New work simply starts as a new task.
7. Changes to code that predates the method follow the change path (`skills/change-assurance/SKILL.md`): run the regression suite for the baseline, declare red checks as `known_failures`, and use `coverage_waivers` or pin tests where no check exists (K1/K2).

Coexistence: existing `.github/copilot-instructions.md`, `AGENTS.md`, `CLAUDE.md`, MCP configuration, prompts or agents are listed in the adoption report and never overwritten. `--link-instructions FILE` adds a managed pointer block to an existing file (removed again by `uninstall`). Add `WORKFLOW_HANDOFFS/** text eol=lf` to `.gitattributes` on Windows so artifact digests survive `autocrlf` (`wf doctor` hints at it).

## 2. Upgrade a project that already uses the method

1. `wf detect --target <project>` identifies the layout and the version: exact when `.agent-workflow/install.json` exists or the files match the hashes of 1.5.2, 2.0.0 or 2.1.0, otherwise an approximate label for older versions. Customized files are listed.
2. Run the **new** template's command: `python <new template>/skills/agent-workflow/wf.py upgrade --target <project>`. The dry-run classifies every file: add, replace (pristine old copy), keep (customized, template unchanged), conflict, legacy-replace (unknown old content, backed up), obsolete (e.g. `skills/promptizer/`, `skills/context-budget-tracking-v2/`).
3. Repeat with `--apply` (human). Everything replaced or removed is saved under `.agent-workflow/backup/<timestamp>/` with a journal; `install.json` and `base.zip` are rewritten last.
4. Conflicts (you changed the file and the template changed too): your file stays and the new version is written as `<name>.new`. Merge by hand (an agent can propose the merge from the diff), then delete the `.new` file; or rerun with `--on-conflict replace` (backup kept) or `merge` (git merge-file when a base copy exists). `wf doctor` lists leftovers.
5. In-flight work is never touched: `WORKFLOW_HANDOFFS/**` stays byte-identical. Schema 1.0 artifacts remain valid (their approvals are not content-bound, so a NOTE is printed when they gate execution). New artifacts use schema 2.0; `wf migrate` turns an unapproved 1.0 draft into a 2.0 revision. Artifacts of very old versions that no schema validates are reported as legacy read-only history.
6. Verify: `wf doctor`, the project's own checks, then continue with `wf status <slug>` and `wf next <slug>`.
7. Rollback: `wf rollback --target <project> --apply` restores the state before the last operation byte for byte.

## 3. Clean restart for versions older than 1.5.x

Recommended when `wf detect` reports a version older than 1.5.x (its customized files would be `legacy-replace`). Steps in [UPGRADE_GUIDE.md](../../UPGRADE_GUIDE.md#clean-restart-versions-older-than-15x): a Prompter prompt with the state of the planning, a commit, the removal of the old method files only (`WORKFLOW_HANDOFFS/` and the project context stay), `wf adopt`, then the Planner from that prompt. The agent may write the prompt and list the files to remove from `wf detect`; the human removes them (or confirms that exact list) and runs `--apply`.

## Rules for agents

- Never run `--apply`, `rollback`, `uninstall`, `hooks install` or `wf approve`; present the dry-run report and let the human decide.
- Do not edit `.agent-workflow/` by hand. Do not delete `<name>.new` files before the human has merged them.
- Treat the adoption report as evidence, not as approval: detected commands and protected paths are guesses until the human confirms them in `project-context.md`.
