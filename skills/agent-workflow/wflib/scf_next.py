"""The decision table behind ``wf next``: who acts next, what to run and the exact text to hand over.

Rows (the latest artifacts decide; an unfinished skeleton goes back to the role that writes it):
no artifact -> Promptizer; brief -> Prompter; prompt -> Planner; plan draft -> Planner (unfinished) or the human
(approve); approved plan -> Executor (next step), the human (FAIL/BLOCKED step, outcomes R1-R6) or done.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from wflib import frontmatter
from wflib.common import STATE_DIR, load_json, read_text, rel_posix, resolve_within
from wflib.scf_common import SKILL_DIR, Artifact
from wflib.scf_task import Task

HUMAN = "HUMAN"
NOBODY = "none"

# Used when no agent file offers a ``handoffs`` entry (the copilot harness drops the buttons). They mirror the
# handoff prompts shipped in the agent files; installed copies are rendered like any other text file.
FALLBACK_HANDOFFS: Dict[Tuple[str, str], str] = {
    ("Promptizer", "Prompter"): (
        "Read skills/agent-workflow/SKILL.md, skills/prompter/SKILL.md and the exact brief JSON path, task ID, "
        "and revision named in the handoff summary. If absent or ambiguous, stop and request the JSON. Check the "
        "schema and indexed context, then draft one self-contained implementation prompt and a prompt-stage JSON "
        "envelope. Read the relevant project conventions and model-selection skill. Do not plan or implement."
    ),
    ("Prompter", "Planner"): (
        "Read skills/agent-workflow/SKILL.md, skills/agent-workflow/references/envelope.md and the exact prompt "
        "JSON path, task ID, and revision named in the handoff summary. Stop if missing or ambiguous. Review its "
        "implementation prompt and indexed context; produce a bounded plan-stage JSON envelope and human-readable "
        "plan. Create only authorized workflow artifacts, not implementation files. Surface blockers and wait for "
        "the user to approve the exact plan revision."
    ),
    ("Planner", "Executor"): (
        "Read skills/agent-workflow/SKILL.md, skills/agent-workflow/references/validation.md and the exact plan "
        "JSON path, task ID, revision, and step named in the handoff summary. Stop if missing or ambiguous. Run "
        "the preflight (wf step start, or validate_handoff.py with --check-files and --require-approved-plan), "
        "independently verify the human approval evidence, then execute only the next approved atomic step (or "
        "the steps of an approved LOW-risk batch) and its narrow check. Produce a report-stage JSON envelope "
        "with evidence. Stop after this step or on FAIL/BLOCKED; never start another role or step automatically."
    ),
}

FEEDBACK_OUTCOMES = (
    "R1 replan inside the step's scope and criteria",
    "R2 replan after you authorize a scope change in writing",
    "R3 stay BLOCKED on an external dependency",
    "R4 stay BLOCKED, root cause unknown (diagnose first)",
    "R5 stop and roll back (security, safety or compliance violation)",
    "R6 stop, no further attempts, close as FAIL",
)


# --------------------------------------------------------------------------- handoff texts

def agent_dirs(root: Path) -> List[Path]:
    """Folders searched for agent files: the project's, the installed layout's, then the one next to this skill."""
    candidates = [root / "agents", root / ".github" / "agents"]
    try:
        configured = load_json(root / STATE_DIR / "install.json")["layout"]["agents"]
        if isinstance(configured, str) and configured.strip():
            candidates.append(resolve_within(root, configured.strip()))
    except (OSError, ValueError, KeyError, TypeError):
        pass
    candidates.append(SKILL_DIR.parent.parent / "agents")
    unique: List[Path] = []
    seen = set()
    for candidate in candidates:
        key = str(candidate.resolve()).lower()
        if key not in seen:
            seen.add(key)
            unique.append(candidate)
    return unique


def _agent_files(directory: Path, name: str) -> List[Path]:
    """``<name>.agent.md`` first, then any ``*.agent.md`` whose front matter ``name`` matches."""
    if not directory.is_dir():
        return []
    direct = directory / ("%s.agent.md" % name.lower())
    files = [direct] if direct.is_file() else []
    for path in sorted(directory.glob("*.agent.md")):
        if path in files:
            continue
        try:
            front, _ = frontmatter.split(read_text(path))
        except OSError:
            continue
        if front is not None and (frontmatter.get_value(front, "name") or "").strip().lower() == name.lower():
            files.append(path)
    return files


def handoff_text(root: Path, source: str, target: str) -> Tuple[str, str]:
    """``(prompt, origin)`` of the handoff ``source`` -> ``target``.

    The prompt is the ``handoffs`` front matter of the agent file (``origin`` is its path); when no agent file
    offers it, the built-in text is used (``origin`` is ``built-in``).
    """
    for directory in agent_dirs(root):
        for path in _agent_files(directory, source):
            try:
                entries = frontmatter.get_handoffs(read_text(path))
            except OSError:
                continue
            for entry in entries:
                prompt = (entry.get("prompt") or "").strip()
                if prompt and (entry.get("agent") or "").strip().lower() == target.lower():
                    try:
                        return prompt, rel_posix(path, root)
                    except ValueError:
                        return prompt, path.as_posix()
    return FALLBACK_HANDOFFS[(source, target)], "built-in"


def artifact_line(slug: str, rel: str, doc: Optional[Dict[str, Any]], step: Optional[str] = None) -> str:
    """The handoff summary the prompts refer to: ``Artifact: <path> | task_id=... | handoff_id=... | revision=...``."""
    doc = doc or {}
    parts = [
        "Artifact: %s" % rel,
        "task_id=%s" % (doc.get("task_id") or slug),
        "handoff_id=%s" % (doc.get("handoff_id") or Path(rel).stem),
        "revision=%s" % doc.get("revision", "?"),
    ]
    if step:
        parts.append("step=%s" % step)
    return " | ".join(parts)


def certifier_command(root: Path) -> str:
    script = SKILL_DIR.parent / "change-assurance" / "certify_change.py"
    if not script.is_file():
        return "python skills/change-assurance/certify_change.py"
    try:
        shown = rel_posix(script, root)
    except ValueError:
        shown = script.as_posix()
    return "python " + ('"%s"' % shown if " " in shown else shown)


# --------------------------------------------------------------------------- actions

def _action(
    role: str,
    situation: str,
    summary: str,
    *,
    prompt: Optional[str] = None,
    artifact: Optional[str] = None,
    commands: Optional[Sequence[str]] = None,
    step: Optional[str] = None,
    source: Optional[str] = None,
) -> Dict[str, Any]:
    return {
        "role": role,
        "situation": situation,
        "summary": summary,
        "prompt": prompt,
        "artifact": artifact,
        "step": step,
        "commands": list(commands or []),
        "prompt_source": source,
    }


def _with_artifact(text: str, t: Task, artifact: Artifact, step: Optional[str] = None) -> str:
    return "%s\n\n%s" % (text, artifact_line(t.slug, t.rel_of(artifact), t.check(artifact).doc, step))


def _unfinished(t: Task, artifact: Artifact, role: str, stage: str, problem: str) -> Dict[str, Any]:
    rel = t.rel_of(artifact)
    text = (
        "Complete the %s draft %s of task %s (%s). Replace every <FILL...> placeholder (<FILL-...> in path fields) "
        "with verified content and keep the ids, the predecessor link and the approval block as they are. Read "
        "skills/agent-workflow/references/envelope.md for the envelope rules. Do not start the next stage."
        % (stage, rel, t.slug, problem)
    )
    return _action(
        role, "%s-unfinished" % stage,
        "The %s %s is not complete (%s). The %s finishes it before anything is handed on." % (stage, rel, problem, role),
        prompt=_with_artifact(text, t, artifact), artifact=rel, commands=["%s validate %s --check-files" % (t.wf, rel)],
    )


def _handoff(t: Task, source: str, target: str, artifact: Artifact, step: Optional[str] = None) -> Tuple[str, str]:
    text, origin = handoff_text(t.root, source, target)
    return _with_artifact(text, t, artifact, step), origin


# --------------------------------------------------------------------------- the rows

def _decide_brief(t: Task) -> Dict[str, Any]:
    artifact = t.brief
    assert artifact is not None
    rel = t.rel_of(artifact)
    problem = t.check(artifact).problem()
    if problem:
        return _unfinished(t, artifact, "Promptizer", "brief", problem)
    prompt, origin = _handoff(t, "Promptizer", "Prompter", artifact)
    return _action(
        "Prompter", "brief-ready",
        "The brief %s is ready. The Prompter turns it into the implementation prompt (prompt-stage envelope)." % rel,
        prompt=prompt, artifact=rel, source=origin, commands=["%s new prompt %s" % (t.wf, t.slug)],
    )


def _decide_prompt(t: Task) -> Dict[str, Any]:
    artifact = t.prompt
    assert artifact is not None
    rel = t.rel_of(artifact)
    problem = t.check(artifact).problem()
    if problem:
        return _unfinished(t, artifact, "Prompter", "prompt", problem)
    prompt, origin = _handoff(t, "Prompter", "Planner", artifact)
    return _action(
        "Planner", "prompt-ready",
        "The prompt %s is ready. The Planner turns it into the smallest verifiable plan (plan-stage envelope)." % rel,
        prompt=prompt, artifact=rel, source=origin, commands=["%s new plan %s" % (t.wf, t.slug)],
    )


def _decide_draft(t: Task) -> Dict[str, Any]:
    artifact = t.plan
    assert artifact is not None
    rel = t.rel_of(artifact)
    check = t.check(artifact)
    problem = check.problem()
    if problem:
        return _unfinished(t, artifact, "Planner", "plan", problem)
    if check.get("approval", "status") == "rejected":
        text = (
            "The human rejected plan revision %s of task %s. Produce the next plan revision (higher number, approval "
            "pending) that addresses the objections; keep completed steps untouched and the criterion IDs unchanged "
            "(skills/feedback-loop/SKILL.md)." % (check.get("revision"), t.slug)
        )
        return _action(
            "Planner", "plan-rejected",
            "Plan revision %s was rejected. The Planner writes the next revision (higher number, approval pending)."
            % check.get("revision"),
            prompt=_with_artifact(text, t, artifact), artifact=rel, commands=["%s new plan %s" % (t.wf, t.slug)],
        )
    unknowns = check.get("context", "blocking_unknowns") or []
    if unknowns:
        return _action(
            HUMAN, "plan-blocked",
            "The plan %s has blocking unknowns and cannot be approved: %s. Answer them, then ask the Planner for a "
            "new revision." % (rel, "; ".join(map(str, unknowns))),
            artifact=rel,
        )
    return _action(
        HUMAN, "plan-review",
        "The plan %s is complete and waits for your decision. Review exactly this revision (objective, steps, paths, "
        "checks, risk); `wf approve` shows the review and asks you to confirm. Only a human approves; agents never "
        "run it." % rel,
        artifact=rel, commands=["%s validate %s --check-files" % (t.wf, rel), "%s approve %s" % (t.wf, rel)],
    )


def _decide_execution(t: Task) -> Dict[str, Any]:
    artifact = t.plan
    assert artifact is not None
    rel = t.rel_of(artifact)
    check = t.check(artifact)
    reference, states = t.plan_state()
    if check.state == "invalid" or reference is None:
        reason = "; ".join(check.errors[:3]) or t.plan_error or "the plan has no readable steps"
        return _action(
            HUMAN, "plan-approval-invalid",
            "The approved plan %s is not executable (%s). Do not execute it. Restore the reviewed content, approve the "
            "draft again with `wf approve`, or ask the Planner for a new revision." % (rel, reason),
            artifact=rel, commands=["%s validate %s --check-files --require-approved-plan" % (t.wf, rel)],
        )
    if t.marker_error:
        return _action(
            HUMAN, "marker-corrupt",
            "The active-step marker is unreadable (%s). Inspect it, then remove it or run `wf step finish %s`."
            % (t.marker_error, t.slug),
            commands=["%s step finish %s" % (t.wf, t.slug)],
        )
    steps = reference.doc["payload"]["steps"]
    order = [item["id"] for item in steps]
    by_id = {item["id"]: item for item in steps}
    broken = [item for item in order if states[item].state == "invalid"]
    if broken:
        state = states[broken[0]]
        reason = "; ".join(state.errors[:3]) or "unreadable or unknown status"
        handoff, origin = _handoff(t, "Planner", "Executor", artifact, broken[0])
        resume = (
            "Resume step %s of task %s: the report %s does not validate (%s). Repair or complete it so that it validates "
            "with --check-files; the evidence stays honest (a FAIL or BLOCKED is never turned into PASS without proof)."
            % (broken[0], t.slug, state.report, reason)
        )
        return _action(
            "Executor", "report-invalid",
            "The report %s of step %s does not validate (%s). The Executor repairs or completes it: a skeleton keeps its "
            "<FILL...> placeholders until the real evidence is written." % (state.report, broken[0], reason),
            prompt="%s\n\n%s" % (resume, handoff), artifact=state.report, step=broken[0], source=origin,
            commands=["%s validate %s --check-files" % (t.wf, state.report)],
        )
    failing = [item for item in order if states[item].state in ("FAIL", "BLOCKED")]
    if failing:
        state = states[failing[0]]
        cycles = "" if state.cycles is None else ", correction cycles %d" % state.cycles
        return _action(
            HUMAN, "step-failed",
            "Step %s is %s (%s%s). You decide the outcome (skills/feedback-loop/SKILL.md): %s. Only R1 and R2 lead to a "
            "new plan revision (at most two per step); nothing continues until you decide."
            % (failing[0], state.state, state.report, cycles, "; ".join(FEEDBACK_OUTCOMES)),
            artifact=state.report, step=failing[0],
            commands=["%s new plan %s   # only for R1/R2: scaffolds the next plan revision" % (t.wf, t.slug)],
        )
    pending = [item for item in order if states[item].state != "PASS"]
    if not pending:
        return _decide_done(t, len(order))
    marked = t.marker["step_id"] if t.marker and t.marker.get("plan_path") == rel else None
    ready = [item for item in pending if all(states[dep].state == "PASS" for dep in by_id[item].get("depends_on", []))]
    chosen = marked if marked in pending else (ready or pending)[0]
    execution = reference.doc["payload"].get("execution")
    batch = list(execution.get("steps") or []) if isinstance(execution, dict) and execution.get("mode") == "batch" else []
    hint = ""
    if chosen in batch:
        rest = [item for item in batch[batch.index(chosen):] if item in pending]
        hint = (
            " The plan declares a LOW-risk batch: %s may run in one invocation, each step with its own preflight, "
            "check, validated report and `wf step finish`." % ", ".join(rest)
        )
    prompt, origin = _handoff(t, "Planner", "Executor", artifact, chosen)
    work = [
        "%s check %s %s" % (t.wf, rel, chosen),
        "%s report %s --plan %s --step %s --cycles 0" % (t.wf, t.slug, rel, chosen),
        "%s validate %s --check-files" % (t.wf, t.next_report_path(chosen)),
        "%s step finish %s" % (t.wf, t.slug),
    ]
    if marked == chosen:
        return _action(
            "Executor", "step-active",
            "Step %s is active since %s: finish its change, run the narrow check, write and validate the report, then "
            "run `wf step finish`.%s" % (chosen, t.marker["started_at"], hint),
            prompt=prompt, artifact=rel, step=chosen, commands=work, source=origin,
        )
    done = len(order) - len(pending)
    go_ahead = " Start it only after you reviewed the previous report and gave the go-ahead." if done else ""
    return _action(
        "Executor", "step-ready",
        "The plan %s is approved; %d of %d step(s) are done. The Executor runs step %s (%s) in a fresh invocation.%s%s"
        % (rel, done, len(order), chosen, by_id[chosen].get("action", ""), hint, go_ahead),
        prompt=prompt, artifact=rel, step=chosen, source=origin,
        commands=["%s step start %s %s" % (t.wf, rel, chosen)] + work,
    )


def _decide_done(t: Task, total: int) -> Dict[str, Any]:
    records = t.change_records()
    if records:
        latest = records[-1]
        certifier = certifier_command(t.root)
        if latest["certificate"] is None:
            prompt = (
                "Run the change-assurance certifier for the change record %s: first without --write (dry run), fix only "
                "the evidence problems that need no record change, then run it once with --write for the final result. "
                "Report the verdict and every gate detail. NOT_CERTIFIED or BLOCKED means the change is not done; never "
                "edit the record or the run files to obtain a better verdict (skills/change-assurance/SKILL.md, C6)."
                "\n\nChange record: %s | task_id=%s" % (latest["record"], latest["record"], t.slug)
            )
            return _action(
                "Executor", "certify",
                "All %d step(s) passed and the change record %s has no certificate yet. The Executor runs the certifier: a "
                "dry run first, then once with --write for the final result." % (total, latest["record"]),
                prompt=prompt, artifact=latest["record"],
                commands=["%s %s" % (certifier, latest["record"]), "%s %s --write" % (certifier, latest["record"])],
            )
        if latest["verdict"] == "NOT_CERTIFIED":
            return _action(
                HUMAN, "certificate-failed",
                "The certificate %s says NOT_CERTIFIED: the change is not done. The Planner issues a new revision with a "
                "new change record; the record and the plan are never patched in place." % latest["certificate"],
                artifact=latest["certificate"],
            )
        if latest["verdict"] == "CERTIFIED_WITH_RESERVATIONS":
            return _action(
                HUMAN, "certificate-reservations",
                "The certificate %s carries reservations. Review every waiver, known failure and removal; the work counts "
                "as done only after you explicitly accept them." % latest["certificate"],
                artifact=latest["certificate"],
            )
    return _action(NOBODY, "done", "Done: all %d step(s) have a valid PASS report. Nothing is waiting for an agent." % total)


def decide(t: Task) -> Dict[str, Any]:
    """The next action of the task: ``role``, ``summary``, ``prompt``, ``artifact``, ``commands`` (+ ``situation``,
    ``step``, ``prompt_source``)."""
    if t.plan is not None:
        return _decide_execution(t) if t.plan.approved else _decide_draft(t)
    if t.prompt is not None:
        return _decide_prompt(t)
    if t.brief is not None:
        return _decide_brief(t)
    return _action(
        "Promptizer", "start",
        "Task %s has no artifacts yet. The Promptizer starts it from the user's request and writes the brief." % t.slug,
        prompt=(
            "Task %s: classify the request below, gather only the minimum relevant context and write the task brief to "
            "%s/brief.r1.json (schema 2.0, start from skills/agent-workflow/templates/brief.template.json; every "
            "<FILL...> placeholder must be replaced). Do not write the implementation prompt, the plan or code.\n\n"
            "Request: <paste the user's request here>" % (t.slug, t.rel)
        ),
        commands=['%s new brief %s --objective "<one sentence>" --allow <path>' % (t.wf, t.slug)],
    )
