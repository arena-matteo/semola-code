# Upgrading a Project to Method 2.2

For a project of any kind that already uses the method in this template, at any earlier version (1.0.0 to 2.1.0), for example a code package or a document set you were building with an older copy. The upgrade moves the method files to the version of the template, keeps your customizations and your in-flight work, and lets you continue the project with the new rules.

| Your project | Command |
| --- | --- |
| Never had the method | `wf adopt` ([ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md)) |
| Has any earlier version, also one before 1.5.0 or copied by hand | `wf upgrade` ([UPGRADE_GUIDE.md](./UPGRADE_GUIDE.md)) |
| Has a version older than 1.5.x | `wf upgrade`, or better the [clean restart](#clean-restart-versions-older-than-15x) |
| You do not know | `wf detect`: it only reads, and recommends one of the two |

Always run the command of the **new** template (the folder you downloaded), against the project:

```text
python <new template>\skills\agent-workflow\wf.py <command> --target <your project>
```

## 1. Know where you are

```text
wf detect --target <project>
```

It reports the layout it found (`agents/`, `instructions/`, `skills/` at the root, or under `.github/`), the version (exact when `.agent-workflow/install.json` exists or the files match the published hashes of 1.5.2, 2.0.0 or 2.1.0; otherwise an approximate label such as `~1.3.x`), the files you modified, obsolete files and a read-only scan of `WORKFLOW_HANDOFFS/`.

## 2. Before you start

- Commit or back up the project (the upgrade also keeps its own backup, but a commit is the best safety net).
- Note the tasks in flight. Nothing in `WORKFLOW_HANDOFFS/` is modified, but it is good to know where you are (`wf status`).
- Make sure Python 3.9+ and `pip install -r requirements.txt` are available (`wf doctor`).

## 3. Dry-run, review, apply

```text
wf upgrade --target <project>                 # dry-run: classifies every file
wf upgrade --target <project> --apply         # human only; backup first
```

| Result per file | Meaning |
| --- | --- |
| `add` | New in 2.0 (references, templates, hooks, tests, `adoption-upgrade` skill, `skills/prompter`...) |
| `replace` | Your copy is an untouched older version: replaced |
| `legacy-replace` | Old content that matches no known version (older than 1.5.2, or unknown): replaced after a backup; the report shows what differed |
| `keep` | You customized it and the template did not change: your version stays |
| `conflict` | You customized it **and** the template changed: your file stays, the new version is written as `<name>.new` |
| `remove-obsolete` / `keep-obsolete` | Files that no longer exist in 2.0 (`skills/promptizer/`, `skills/context-budget-tracking-v2/`, the legacy v1.1 schema): removed after a backup, or kept when you modified them |

Everything replaced or removed is saved under `.agent-workflow/backup/<timestamp>/` with a journal. `install.json` and `base.zip` are written last; the second upgrade then knows exactly which files you changed.

## 4. Resolve conflicts

For every `<name>.new`: compare it with your file (any diff tool, or ask your agent to propose a merge from the diff), keep your customizations, adopt the new rules, delete the `.new` file. Alternatives: `--on-conflict replace` takes the new version for all conflicts (backup kept), `--on-conflict merge` uses `git merge-file` where a base copy exists and leaves real conflicts as `.new`. `wf doctor` lists leftovers.

## 5. What continues to work, what changes

| Topic | Before (1.x) | 2.0 |
| --- | --- | --- |
| Existing artifacts | schema 1.0 | **Untouched and still valid.** Mixed 1.0/2.0 tasks work; new artifacts are 2.0 |
| Approval | Planner writes the approved snapshot after your statement | You run `wf approve <plan draft>`; the snapshot carries a digest of the approved content (edits after approval are detected). Legacy 1.0 approvals still pass, with a note |
| Reports | no retry data | `correction_cycles`, `evidence_ref` (from `wf check`) |
| Skill loading | one 15 KB skill read by every role | core skill + `references/` by role, templates instead of the schema |
| Always-on instructions | two files attached to every request | scoped to `WORKFLOW_HANDOFFS/**` or on demand |
| Handoffs | buttons only (Local harness) | buttons kept; `wf next <slug>` prints the text for any tool |
| Progress | manual state/audit scripts | `wf status` from the artifacts (scripts remain, fixed) |
| Low-risk plans | one session per step | optional approved batch |
| Tooling | validator + certifier | `wf` CLI (new, approve, step, check, report, run-suite, replan, status, next, adopt, upgrade...) |

In-flight tasks: keep going with the artifacts you have. An unapproved schema-1.0 draft can be turned into a 2.0 revision with `wf migrate <draft>`; approved plans stay as they are. Artifacts of very old versions that no schema validates are reported as read-only history.

## Clean restart (versions older than 1.5.x)

For versions older than 1.5.x the upgrade cannot tell your customized files from the originals (their files are not shipped): it replaces them after a backup (`legacy-replace`), and you carry your customizations over by hand. For these versions a clean restart is recommended; `wf upgrade` stays possible, and it is the only path from 1.5.x on.

1. **Prompt of the planning so far.** Ask the Prompter (`skills/prompter`, formerly promptizer) for one self-contained prompt with the state of the project: goals, decisions taken, tasks done and open, and the project rules that lived in the old method files. Save it in the project (for example `WORKFLOW_HANDOFFS/restart/prompt.md`).
2. **Commit** the project. This commit is the way back: the deletion below is undone with git, not with `wf rollback`.
3. **Delete the old method only**: the three folders of the method that `wf detect --target <project> --json` names in `legacy.categories` (agents, instructions, skills; they may be in different places, for example `.github/agents` and `skills`). Move out first any file of yours that lives in them. Keep `WORKFLOW_HANDOFFS/` (read-only history), the project context file and every other file. Run `wf detect` again: it must report no earlier install; if it still finds one, a folder of the method is left.
4. **Adopt** the latest version: `wf adopt --target <project> --layout <layout>`, review the dry-run, then `--apply`. (It refuses when point 3 left the skills of the method in another of the usual folders (the root, `.github/` or `.claude/`), and only warns for agents or instructions: read the warnings. Without a layout it adopts in the place of what it finds, so name it, for example `--layout github`. Other files left behind and folders with other names are yours to check, and in the folders it writes to it keeps your old files and adds the new ones as `.new`.)
5. **Continue**: complete `project-context.md` from the old one, then start the Planner from the prompt of point 1.

## 6. Version notes

- **From 2.1.0**: the rules of the review rounds. A finding records its origin (caused by a correction or pre-existing); from round 3 a defect caused by a correction asks for a different approach; from round 6 the human may defer a pre-existing defect to an issue, and `check_review.py pending` must end with exit code 0 before a promotion: it lists deferred and unsettled findings, also of tasks reviewed with 2.1.0. If a review was started over in another folder, declare the old one in `review-folders.json`; rename copies of rounds kept elsewhere (`skills/independent-review/SKILL.md`). Rounds of 2.1.0 stay valid. New plans use the exit code of `check_review.py check <slug>` as the review criterion; plans approved earlier keep theirs. `wf adopt --apply` now refuses when it finds the skills of an earlier install in other folders, and warns for agents and instructions; what to do then, and what to name in `wf upgrade`, is in the adoption guide ([ADOPTION_GUIDE.md](./ADOPTION_GUIDE.md#an-earlier-copy-in-other-folders)). Add the deferred-findings part of the "Independent review" line of `project-context.example.md` to your `project-context.md`. A 2.1.0 copied by hand is recognised.
- **From 2.0.0**: one new skill (`independent-review`) and a rule for new plans of MEDIUM and HIGH risk; schemas, approvals, reports and certificates are the same. Plans already approved, with or without a review, continue unchanged. Add the line "Independent review" of `project-context.example.md` to your `project-context.md` (the upgrade never edits that file), above all if your project already has a stricter rule. A 2.0.0 copied by hand, without `.agent-workflow/install.json`, is recognised: its customized files become conflicts (`.new`) and are not replaced.
- **From any 1.x**: the notes below, then the ones above.
- **From 1.5.x**: no layout or schema surprises; files are recognised exactly. Review the `skills/promptizer/` to `skills/prompter/` rename and the narrowed `applyTo` of the two instruction files.
- **From 1.4.x / 1.3.x**: as above; additionally `skills/multi-agent-scalability` (1.5.0 re-added it as opt-in) is created if missing.
- **From 1.2.x or older**: the removed v1.2 features (`context-budget-tracking-v2`, schema `v1.1`, the summary files) are listed as obsolete; their parallel/auto-replan behaviour is gone since 1.4.0 and replaced by the deterministic rules in `feedback-loop` and `orchestration-guide`. Artifacts using `context_usage` or other pre-1.4 fields do not validate against any current schema: keep them as history and start new revisions from the 2.0 templates.
- The version labels for anything before 1.5.2 are heuristic (the files of those releases are not shipped); they never decide a destructive action on their own: unknown content is always backed up before it is replaced.

## 7. After the upgrade

1. `wf doctor` reports no problems; run your project's own checks.
2. Review `.agent-workflow/upgrade-report.md` (what was added, replaced, kept, removed).
3. Continue: `wf status <slug>`, `wf next <slug>`.
4. Something wrong? `wf rollback --target <project> --apply` restores the previous state byte for byte.
