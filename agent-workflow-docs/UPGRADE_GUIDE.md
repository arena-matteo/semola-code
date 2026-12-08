# Upgrading a Project to Method 2.0

For a project of any kind that already uses the method in this template, at the current version or any earlier one (1.0.0 to 1.5.2), for example a code package or a document set you were building with an older copy. The upgrade moves the method files to 2.0, keeps your customizations and your in-flight work, and lets you continue the project with the new rules.

Always run the command of the **new** template (the folder you downloaded), against the project:

```text
python <new template>\skills\agent-workflow\wf.py <command> --target <your project>
```

## 1. Know where you are

```text
wf detect --target <project>
```

It reports the layout it found (`agents/`, `instructions/`, `skills/` at the root, or under `.github/`), the version (exact when `.agent-workflow/install.json` exists or the files match the published hashes of 1.5.2; otherwise an approximate label such as `~1.3.x`), the files you modified, obsolete files and a read-only scan of `WORKFLOW_HANDOFFS/`.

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

## 6. Version notes

- **From 1.5.x**: no layout or schema surprises; files are recognised exactly. Review the `skills/promptizer/` to `skills/prompter/` rename and the narrowed `applyTo` of the two instruction files.
- **From 1.4.x / 1.3.x**: as above; additionally `skills/multi-agent-scalability` (1.5.0 re-added it as opt-in) is created if missing.
- **From 1.2.x or older**: the removed v1.2 features (`context-budget-tracking-v2`, schema `v1.1`, the summary files) are listed as obsolete; their parallel/auto-replan behaviour is gone since 1.4.0 and replaced by the deterministic rules in `feedback-loop` and `orchestration-guide`. Artifacts using `context_usage` or other pre-1.4 fields do not validate against any current schema: keep them as history and start new revisions from the 2.0 templates.
- The version labels for anything before 1.5.2 are heuristic (the files of those releases are not shipped); they never decide a destructive action on their own: unknown content is always backed up before it is replaced.

## 7. After the upgrade

1. `wf doctor` reports no problems; run your project's own checks.
2. Review `.agent-workflow/upgrade-report.md` (what was added, replaced, kept, removed).
3. Continue: `wf status <slug>`, `wf next <slug>`.
4. Something wrong? `wf rollback --target <project> --apply` restores the previous state byte for byte.
