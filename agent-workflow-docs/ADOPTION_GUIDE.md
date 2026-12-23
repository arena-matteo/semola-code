# Adopting the Method in an Existing Project

For a project that already exists and is partly built, of any kind (an application, a library, a service, infrastructure code, a data pipeline, a document or office package...), typically developed with an AI agent but without this method. The adoption **adds** the roles, skills and tooling around your project; it never edits your work. Everything is a dry-run until you pass `--apply`, everything it replaces is backed up, and `wf rollback` / `wf uninstall` undo it.

Run the commands of the template folder you downloaded, against your project:

```text
python <template>\skills\agent-workflow\wf.py <command> --target <your project>
```

## Is this the right command?

| Your project | Command |
| --- | --- |
| Never had the method | `wf adopt` ([ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md)) |
| Has any earlier version, also one before 1.5.0 or copied by hand | `wf upgrade` ([UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md)) |
| You do not know | `wf detect`: it only reads, and recommends one of the two |

The folders do not matter: an earlier version is found in `agents/`, `instructions/`, `skills/` at the root, under `.github/` or `.claude/`. If `wf adopt` finds one of them in folders it does not write to, see [An earlier copy in other folders](#an-earlier-copy-in-other-folders). For a version older than 1.5.x see the [clean restart](./UPGRADE_GUIDE.md#clean-restart-versions-older-than-15x): it removes the old method first, then adopts.

### An earlier copy in other folders

`wf adopt` never touches files in other folders, so it could leave two copies of the method. What it says depends on what it finds:

- **The skills of the method:** "an earlier install of the method was found". `--apply` refuses and changes nothing.
  It recognises them by name, whatever their text: where the main skill `agent-workflow` is a link to the adopted one, a skill of your project with a name of the method, for example `create-plan`, is enough for the refusal. **If the skills are yours, do not delete them:** the method is already installed in the folders where the link leads, so remove only the link (not what it leads to), run `wf adopt --apply` with the same options, for example `--harness copilot`, then put the link back. Your skills are not touched, and from then on use `wf upgrade`.
- **Only agents or instructions** (`executor.agent.md` or `create-prompt.instructions.md`, with at least another name of the method): a warning, because files of your project may have the same names. If they are yours, ignore it. If they are an earlier copy, settle it first, or undo the adoption with `wf rollback --apply`.

What to do with an earlier copy depends on what is there:

1. **A leftover**, files that no tool uses any more: delete them and run `wf adopt` again with the layout you want. First save what is yours: your own files, and the changes you made to files of the method. Nothing makes a backup of what you delete by hand.
2. **An install in use:** run `wf upgrade` and name everything. It is the same with one copy, with two (choose the one to keep), with one split over several folders, and with one where agents, instructions or skills are missing (name the folder where they should go: they are added):

   ```text
   wf upgrade --target <project> --agents-dir <folder> --instructions-dir <folder> --skills-dir <folder> --context-file <path>
   ```

   - `--context-file` is where `project-context.md` is now, which may not be next to the other folders.
   - Agents installed with `--harness copilot`: `wf upgrade` without `.agent-workflow/` takes them for `local` ones and has no option for it. If there is another copy, first save what is yours in it and delete it, then run `wf adopt` instead, with the same options and `--harness copilot`: in the folders of the copy it does not refuse, keeps the files that differ, writes the new ones next to them as `.new`, and later upgrades know the harness.
   - What you do not name is guessed: the first place found (the root, `.github/`, `.claude/`), also when it holds your own files or another copy.
   - An upgrade does not write through a link: name the real folder if it is inside the project, otherwise put the files in the place of the link.
   - Files that you changed are kept, and the new ones are written next to them as `.new`, when the version is recognised; otherwise they are replaced, with a backup.
   - After the upgrade the other copy, if there was one, is still there: save what is yours in it and delete it.

In both cases read the dry-run before `--apply`: it lists each file that it would write.

## What adoption does and does not do

| It does | It never does |
| --- | --- |
| Copies the agents, instructions and skills into the layout your AI tool loads (`github`: `.github/agents|instructions|skills`, or `template`: `agents/`, `instructions/`, `skills/` at the root) | Edit or delete project code, assets, configuration or tests |
| Creates `.agent-workflow/` (install state, backup, `adoption-report.md`, `discovery.json`; `upgrade-report.md` on an upgrade) | Overwrite a file it does not own: your own `.github/agents/executor.agent.md`, `copilot-instructions.md`, `AGENTS.md`, `CLAUDE.md`, MCP configuration stay untouched (the template version is written as `<name>.new`) |
| Detects the stack, test/build commands, generated folders and your existing AI instruction files, and writes a **draft** `project-context.md` (guesses are marked `<confirm>`) | Run your build or tests, unless you pass `--probe "<command>"` yourself |
| Optionally adds a pointer block to an instruction file you name with `--link-instructions` | Create `copilot-instructions.md` or `AGENTS.md`, or touch `WORKFLOW_HANDOFFS/` |

## Prerequisites

- Python 3.9 or newer for the `wf` tool; `pip install -r requirements.txt` (jsonschema) for validation and approvals. `wf doctor` checks both.
- A git repository is strongly recommended (clean working tree before you apply) but not required.
- On Windows add `WORKFLOW_HANDOFFS/** text eol=lf` to `.gitattributes`: handoff digests are computed over raw bytes and `autocrlf` would change them (`wf doctor` reminds you).

## Step by step

1. **Look first** (read-only):

   ```text
   wf detect --target <project>
   ```

   Shows an earlier installation if any, the stacks and commands found, your existing AI instruction files and the git state.

2. **Dry-run the adoption**:

   ```text
   wf adopt --target <project> --layout github --harness local --probe "<your test command>"
   ```

   Prints every file that would be added or left alone and any conflict; writes nothing. `--harness copilot` renders the agent files for the Copilot harness (see below). `--probe` runs the one command you give (for example your unit tests) only to report whether the suite is green today. Do not pass an expensive build command you do not want to run.

3. **Apply** when you agree with the plan:

   ```text
   wf adopt --target <project> --layout github --harness local --apply
   ```

4. **Complete `project-context.md`** (`.github/project-context.md` in the `github` layout, `project-context.md` in the `template` layout): confirm the detected build/test commands, list protected or generated paths (generated folders, caches, large binary assets, vendored code), name the approvers for HIGH-risk plans and the regression suite. The agents read this file before planning or editing.

5. **Check the installation**: `wf doctor` should report no problems. Run `wf selftest --quick` if you want to verify the tooling itself on your machine.

6. **Work in progress.** For a feature, a document revision, a migration or any other work that was already underway:

   ```text
   wf adopt-task <slug> --target <project> --base <git branch or commit the feature started from>
   ```

   This writes an evidence pack (`WORKFLOW_HANDOFFS/<slug>/context/as-is.json` and `as-is.md`: branch, commits since the base, changed files with digests, tests, commands; without git it records a snapshot of the most recently modified files instead). Start the Promptizer on the remaining work and tell it to use that pack: it indexes it as an artifact, so the brief is grounded in the real state and the plan covers only what is left. New work simply starts as a new task (`wf new brief <slug>` or the Promptizer).

7. **Changes to work that predates the method** follow the change path ([change-assurance](./skills/change-assurance/SKILL.md)): the baseline run records what passes today; failing checks are declared as `known_failures`, and paths without any check need a characterization check or a `coverage_waiver` (cases K1/K2). A project without automated tests (common for prototypes, scripts, documents or infrastructure) can still use the method: use `observation` criteria with a precise checklist, add `command` checks such as a build, a linter, a document or schema validator, or a scripted smoke test where you can, and expect `CERTIFIED_WITH_RESERVATIONS` until real regression checks exist.

8. **Independent review.** New plans of MEDIUM and HIGH risk include a review step ([independent-review](./skills/independent-review/SKILL.md)); say in `project-context.md` who reviews and whether your project wants more. Code written before the adoption is not reviewed by itself: plan a task for it if you want that.

## Existing AI setup

Your own instruction files keep working. The adoption report lists them; `--link-instructions .github/copilot-instructions.md` appends a small managed block (between `<!-- agent-workflow:begin -->` and `<!-- agent-workflow:end -->`) that points to `project-context.md`; `wf uninstall` removes it again. The workflow instructions are scoped to `WORKFLOW_HANDOFFS/**` or loaded on demand, so your normal chats are not affected.

## Harness profiles, models and hooks (optional)

- `--harness local` keeps the agent files exactly as shipped (buttons for the handoffs). `--harness copilot` renders them for the Copilot harness (tool aliases, no handoff buttons: use `wf next <slug>` for the text to paste). The Local harness is documented as deprecated, so check your tool.
- `--model "Planner=<id>,<fallback id>"` (repeatable) writes a preferred model into that agent's frontmatter; nothing is pinned by default. `--model-policy required` forbids other models for those agents.
- `--with-hooks` installs the optional guard hooks (preview feature; see [hooks reference](./skills/agent-workflow/references/hooks.md)).

## Layouts for other AI tools

`--layout github` (default) and `--layout template` are presets. For any other tool's conventions name the directories yourself: `--agents-dir <dir> --instructions-dir <dir> --skills-dir <dir> --context-file <file>` (for example `.claude/agents`, `.claude/skills`); a location you do not name comes from `--layout`. The choice is recorded in `.agent-workflow/install.json`, and upgrade, doctor, rollback and uninstall honour it. `wf detect` and `wf upgrade` accept the same options, so an earlier install in a custom folder can be found and upgraded.

## Project types, detection and your own markers

Detection is data-driven and deliberately neutral. The engine recognises mainstream ecosystems from their marker files (for example Node/TypeScript, Python, .NET, Java/Kotlin, Swift, Rust, Go, C/C++, Ruby, PHP, Dart/Flutter, Elixir, Scala, R, Julia, Docker, Terraform, Kubernetes/Helm, Ansible, documentation generators, notebooks, task runners), reports the generated or vendored folders it finds (also from your `.gitignore`), and suggests test/build commands with a confidence level (`<confirm>` marks guesses). When nothing is recognised (a folder of documents or spreadsheets, a custom toolchain) it still reports a file-kind census, the layout, test-looking folders and CI files, and the draft `project-context.md` says that no automated checks were detected so you define them (or use `observation` criteria).

To teach it your own kind of project, add `.agent-workflow/detectors.json`; no code change is needed:

```json
{"version": 1, "detectors": [
  {"id": "report-pack", "markers": ["*.docx", "templates/*.dotx"], "min_matches": 1,
   "protected_paths": ["build/", "dist/"],
   "checks": [{"id": "lint-docs", "command": "<your validation command>", "confidence": "low", "note": "what it checks"}]}
]}
```

A detector matches when at least `min_matches` of its `markers` (globs relative to the project root; case-insensitive; `**` spans folders; a trailing `/` matches folders only) match something. Optional `evidence` globs name the files shown as proof. `checks` and `protected_paths` end up in the draft `project-context.md` as suggestions: nothing from this file is ever executed, and its entries cannot read file contents. An entry with a built-in `id` replaces that built-in. A malformed file or entry is reported as a warning (in the plan, the report, `wf detect` and `wf doctor`) and ignored. Large binary or generated assets: keep them out of `allowed_paths`; plans should name the editable sources only.

## Undo

- `wf rollback --target <project>` (dry-run) / `--apply`: restores the state before the last operation byte for byte from `.agent-workflow/backup/`.
- `wf uninstall --target <project> --apply`: removes unmodified method files and managed blocks; files you changed are kept and reported; `WORKFLOW_HANDOFFS/`, `project-context.md`, the reports and the backups stay. The uninstall is itself backed up, so `wf rollback --apply` undoes it. Delete `.agent-workflow/` by hand when you no longer need the backups.
