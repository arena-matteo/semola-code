---
name: independent-review
description: Review the delivered work before it is integrated, by someone or something that did not write it, and record the outcome so that a command can check it. Use when planning or executing the review step of a MEDIUM or HIGH risk plan, or when a project asks for a review of every change.
---

# Independent Review

Checks written together with the work share its wrong assumptions: they pass because the same idea is in both. A review looks for what the checks do not foresee. It is an ordinary plan step: no new stage, role or schema field.

## When

The risk level comes from `skills/approval-gate/SKILL.md`.

| Risk of the plan | Review step |
| --- | --- |
| LOW | Optional |
| MEDIUM | By default. The Planner may leave it out only when the plan changes documentation alone, or for another reason written in `payload.summary`: the approver reads it before approving |
| HIGH | Always |

The project context file may ask for more (for example a review of every change), never for less on HIGH. The rule applies to plans written since method 2.1.0: a plan approved earlier stays valid as it is.

## Where in the plan

After the steps that do the work and after the human's own trial, if the plan has one; before the last full check and the integration (merge, release, hand-over).

- The step's `paths` are the paths of the work (corrections happen here) plus the review folder, `WORKFLOW_HANDOFFS/<slug>/review`.
- Its criterion is the command below, with `match` `{"exit_code": 0, "regex": "REVIEW: PASS"}`:

```text
python skills/independent-review/check_review.py check <slug>
```

The folder serves the whole life of the task: a second review step (after a replan, for example) adds rounds to it, for the new work only. Give another folder (`--dir review-2` in every command) only to start a review over.

**Change path** (`skills/change-assurance/SKILL.md`): declare the step with the role `change` (it may correct the work) and place it after the other `change` steps and before `verify` and `post`. Use the same folder and command as the task, and list the folder in `impact.expected_collateral` of the change record. If the delivered work was closed (see below), only the files of the change are reviewed. If the delivered plan had a review step, that step is reopened like every step that touches the affected paths; its criterion is the same command, so the `verify` step can cover it.

## Who reviews

A review tool, an agent in a fresh session, or a person. Whoever it is:

- did not write the work, and starts from the difference and the approved criteria, not from the author's explanation;
- looks for wrong results on concrete input, broken existing behavior, missing cases and checks that cannot fail;
- reports each finding with the place and an example that shows it, and corrects nothing.

The Executor does not invoke another agent: when the reviewer is one, the human launches it. If no independent reviewer is available, the step is BLOCKED, not PASS.

## Procedure

1. `python skills/independent-review/check_review.py start <slug>` writes `review.r1.json` with the files to review and their digests. The digests are those of the files as they are in the project folder: if the reviewer reads commits, commit the work first.
2. Review every listed file. Move to `excluded`, with a reason, only what cannot be read usefully (generated or binary files). Say in `compared` what was read and in `limits` what was not verified.
3. Write every finding with its own id (`start` prints the ids already in use; the same id always keeps the same summary) and a severity: `important` (wrong result, lost data, security, broken behavior or an unmet criterion) or `minor`. Leave its status `open`.
4. Reproduce each important finding before correcting it, when possible with a check that fails. Tell the human about the confirmed ones.
5. Correct, then run `start` again: the next round lists only the files whose content was not reviewed yet and the findings still open. Review the corrections and set each finding to `fixed` (with the `check` that proves it), `rejected` (with the `reason`) or `accepted`.
6. Repeat while a round brings important findings. After three rounds stop and let the human decide: corrections that keep bringing defects usually mean that the approach is wrong.
7. `check` gives the verdict; run it through `wf check` and write the report of the step.
8. After the last report of the task, with no step active, run `check_review.py close <slug>`: it repeats the check and, if it passes, writes `close.r<N>.json`. Commit it with the task. If a file changed in the meantime (a conflict solved during the integration, for example), it fails: add a round for what it lists.

Rounds and closings are never edited once the next one exists, nor removed. The example is in [review-record.example.json](./review-record.example.json).

## What has to be reviewed

The work is what the steps of the task changed: the `changed_paths` of every report, also of steps that failed, and what the active step has changed so far. It is the same with and without git. `--from-revision <N>` starts from a later plan revision, for a task whose first part was finished before this rule.

- Contents are compared, not commits: rewriting or squashing commits changes nothing, changing a file does.
- `WORKFLOW_HANDOFFS/`, the state of the guard hooks and `__pycache__` folders are never part of it.
- **Until the closing** every later change to a reviewed file makes `check` fail, whoever made it. **After it** other tasks may change the same files; only what new steps of this task change must be reviewed, with at least one new round (also when they change no file). Without a closing, a later change of the task asks again for every file that others changed since.

**Limits.** Not noticed: an edit made outside a step, a file committed before the report of its step, and a file outside the project folder. So edit only inside steps, and commit after the report. With the guard hooks enabled, the Executor's file tools may not edit the round that `start` created, as for report skeletons: complete it from the terminal, or let the human do it.

## Verdict

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `PASS` | 0 | Every file of the work reviewed with its present content; no important finding open |
| `PASS_WITH_RESERVATIONS` | 0 | As above, but a named human accepted an important finding (`accepted`, with `reason` and `accepted_by`), files not reviewed in their last form (`"reviewed": false`), a work made only of excluded files, or one that changed no project file, such as a deployment whose runbook was reviewed (all with `acceptance` `{accepted_by, statement}` in the round) |
| `FAIL` | 1 | No review, no work to review and nobody accepted it, a changed file missing from it, a file changed since, or an important finding not settled |
| `BLOCKED` | 2 | An incomplete or malformed record, or `close` while a step is active |

Only a human accepts: an agent never writes an acceptance that the human did not state. Report every reservation and note with the verdict.

The check proves that a review is recorded, complete and current. It does not prove that the review was good, nor who did it.

## Done when

`check` passes on the files that will be integrated, the human knows the important findings, and the round files are committed with the task.
