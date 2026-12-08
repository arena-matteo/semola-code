"""``wf status`` and ``wf next``: where a task stands and who acts next, derived from its artifacts only.

Nothing is stored or changed: the stage, approvals, step progress, retries and the next action are recomputed from
``WORKFLOW_HANDOFFS/<slug>/`` on every call. Standard library only; ``jsonschema`` is reached through
``validate_handoff`` (without it the artifacts are reported as ``unchecked``). The decision table lives in
``scf_next``, the read-only view of a task folder in ``scf_task``.
"""
from __future__ import annotations

import argparse
import json
import textwrap
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from wflib.common import EXIT_OK, WORKFLOW_DIR, WfError, parse_ts, valid_slug
from wflib.scf_common import Artifact, jsonschema_available, latest_artifact, resolve_root
from wflib.scf_next import decide
from wflib.scf_task import Task

STAGE_ORDER = ("brief", "prompt", "plan", "report")


# --------------------------------------------------------------------------- the status dictionary

def _epoch(stamp: Any) -> Optional[float]:
    try:
        return parse_ts(stamp).timestamp()
    except ValueError:
        return None


def format_duration(seconds: float) -> str:
    sign = "-" if seconds < 0 else ""
    days, rest = divmod(int(round(abs(seconds))), 86400)
    hours, rest = divmod(rest, 3600)
    minutes, secs = divmod(rest, 60)
    if days:
        return "%s%dd %02dh %02dm" % (sign, days, hours, minutes)
    if hours:
        return "%s%dh %02dm %02ds" % (sign, hours, minutes, secs)
    if minutes:
        return "%s%dm %02ds" % (sign, minutes, secs)
    return "%s%ds" % (sign, secs)


def _artifact_row(t: Task, artifact: Artifact) -> Dict[str, Any]:
    check = t.check(artifact)
    row: Dict[str, Any] = {
        "path": t.rel_of(artifact),
        "stage": artifact.stage,
        "revision": artifact.revision,
        "step": artifact.step,
        "kind": ("approved" if artifact.approved else "draft") if artifact.stage == "plan" else artifact.stage,
        "schema_version": check.get("schema_version"),
        "handoff_id": check.get("handoff_id"),
        "created_at": check.get("created_at"),
        "approval": check.get("approval", "status"),
        "validation": check.state,
        "errors": check.errors[:5],
        "placeholders": check.placeholders,
    }
    if artifact.stage == "report":
        row["status"] = check.get("payload", "status")
        row["correction_cycles"] = check.get("payload", "correction_cycles")
    return row


def _plan_section(t: Task, rows: Dict[str, Dict[str, Any]]) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """The latest plan with the state of each step (``None`` and no steps when there is no plan)."""
    if t.plan is None:
        return None, []
    reference, states = t.plan_state()
    row = rows[t.rel_of(t.plan)]
    steps: List[Dict[str, Any]] = []
    if reference is not None:
        for step in reference.doc["payload"]["steps"]:
            state = states[step["id"]]
            steps.append({
                "id": step["id"],
                "action": step.get("action"),
                "paths": step.get("paths"),
                "depends_on": step.get("depends_on", []),
                "state": state.state,
                "report": state.report,
                "report_revision": state.revision,
                "correction_cycles": state.cycles,
                "schema_version": state.schema_version,
                "carried_from": state.carried_from,
                "errors": state.errors[:3],
            })
    payload = t.check(t.plan).get("payload")
    payload = payload if isinstance(payload, dict) else {}
    section = {
        "path": row["path"],
        "revision": t.plan.revision,
        "schema_version": row["schema_version"],
        "approved": t.plan.approved,
        "approval": row["approval"],
        "validation": row["validation"],
        "objective": t.check(t.plan).get("intent", "objective"),
        "risk": payload.get("risk"),
        "execution": payload.get("execution"),
        "steps": steps,
        "done": sum(1 for item in steps if item["state"] == "PASS"),
        "total": len(steps),
    }
    return section, steps


def _metrics(t: Task, rows: Dict[str, Dict[str, Any]], steps: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Revisions per stage, time between consecutive stages (``created_at``), correction cycles, steps done/total."""
    plan_rows = [row for row in rows.values() if row["stage"] == "plan"]
    report_rows = [row for row in rows.values() if row["stage"] == "report"]
    revisions = {
        "brief": len({row["revision"] for row in rows.values() if row["stage"] == "brief"}),
        "prompt": len({row["revision"] for row in rows.values() if row["stage"] == "prompt"}),
        "plan": len({row["revision"] for row in plan_rows}),
        "report": len(report_rows),
    }
    nodes: List[Tuple[str, Any]] = []
    for artifact in (t.brief, t.prompt):
        if artifact is not None:
            row = rows[t.rel_of(artifact)]
            nodes.append((Path(row["path"]).name, row["created_at"]))
    if t.plan is not None:
        same = [row for row in plan_rows if row["revision"] == t.plan.revision]
        for row in sorted(same, key=lambda item: item["kind"] != "draft"):
            nodes.append((Path(row["path"]).name, row["created_at"]))
    stamped = [(row, _epoch(row["created_at"])) for row in report_rows]
    stamped = [(row, seconds) for row, seconds in stamped if seconds is not None]
    if stamped:
        newest = max(stamped, key=lambda pair: pair[1])[0]
        nodes.append((Path(newest["path"]).name, newest["created_at"]))
    gaps = []
    for (first, first_at), (second, second_at) in zip(nodes, nodes[1:]):
        begin, end = _epoch(first_at), _epoch(second_at)
        if begin is not None and end is not None:
            gaps.append({"from": first, "to": second, "seconds": end - begin})
    begin, end = (_epoch(nodes[0][1]), _epoch(nodes[-1][1])) if len(nodes) > 1 else (None, None)
    cycles = [row["correction_cycles"] for row in report_rows if isinstance(row.get("correction_cycles"), int)]
    return {
        "revisions": revisions,
        "stage_seconds": gaps,
        "total_seconds": None if begin is None or end is None else end - begin,
        "correction_cycles": {
            "total": sum(cycles),
            "by_step": {item["id"]: item["correction_cycles"] for item in steps if item["correction_cycles"] is not None},
        },
        "steps": {"done": sum(1 for item in steps if item["state"] == "PASS"), "total": len(steps)},
    }


def _phase(t: Task, steps: Sequence[Dict[str, Any]]) -> str:
    if not t.artifacts:
        return "empty"
    if t.plan is None:
        return "prompt" if t.prompt is not None else "brief"
    if not t.plan.approved:
        return "plan-draft"
    if steps and all(item["state"] == "PASS" for item in steps):
        return "done"
    if t.marker or any(item["state"] != "pending" for item in steps):
        return "executing"
    return "approved"


def _blockers_and_notes(
    t: Task, rows: Dict[str, Dict[str, Any]], steps: Sequence[Dict[str, Any]]
) -> Tuple[List[str], List[str]]:
    """Blockers stop progress and need attention; notes are things worth knowing."""
    blockers: List[str] = []
    notes: List[str] = []
    if not jsonschema_available():
        notes.append("jsonschema is not installed: artifacts are reported as unchecked (pip install -r requirements.txt)")
    for artifact in (t.brief, t.prompt, t.plan):
        if artifact is None:
            continue
        check = t.check(artifact)
        name = Path(t.rel_of(artifact)).name
        if check.problem():
            blockers.append("%s: %s" % (name, check.problem()))
        unknowns = check.get("context", "blocking_unknowns") or []
        if unknowns:
            blockers.append("%s: blocking unknowns: %s" % (name, "; ".join(map(str, unknowns))))
        notes.extend("%s: %s" % (name, warning) for warning in check.warnings)
    for item in steps:
        if item["state"] in ("FAIL", "BLOCKED"):
            blockers.append("step %s is %s (%s)" % (item["id"], item["state"], item["report"]))
        elif item["state"] == "invalid":
            blockers.append("step %s: report %s does not validate: %s" % (
                item["id"], item["report"], "; ".join(item["errors"]) or "unknown status"))
    if t.plan_error:
        blockers.append(t.plan_error)
    if t.marker_error:
        blockers.append(t.marker_error)
    if t.marker:
        step_id = t.marker["step_id"]
        if t.plan is not None and t.marker.get("plan_path") != t.rel_of(t.plan):
            notes.append("the active step %s belongs to %s, not to the latest plan %s" % (
                step_id, t.marker.get("plan_path"), t.rel_of(t.plan)))
        if any(item.step == step_id for item in t.reports):
            notes.append("step %s already has a report: run `wf step finish %s` to close it" % (step_id, t.slug))
    for upstream, downstream in ((t.brief, t.prompt), (t.prompt, t.plan)):
        if upstream is None or downstream is None:
            continue
        predecessor = t.check(downstream).get("predecessor")
        if not isinstance(predecessor, dict) or not predecessor.get("path"):
            continue
        revision = predecessor.get("revision")
        if predecessor["path"] != t.rel_of(upstream) and isinstance(revision, int) and upstream.revision > revision:
            notes.append("%s was derived from %s, but the newer %s exists: check that it still matches" % (
                Path(t.rel_of(downstream)).name, predecessor["path"], Path(t.rel_of(upstream)).name))
    return blockers, notes


def task_status(root: Any, slug: str) -> Dict[str, Any]:
    """Everything derivable about one task (JSON-serialisable); a task without a folder has ``exists: False``."""
    root = Path(root).resolve()
    t = Task(root, slug)
    rows = {t.rel_of(item): _artifact_row(t, item) for item in t.artifacts}
    plan, steps = _plan_section(t, rows)
    blockers, notes = _blockers_and_notes(t, rows, steps)
    by_stage: Dict[str, List[Dict[str, Any]]] = {stage: [] for stage in STAGE_ORDER}
    for row in sorted(rows.values(), key=lambda r: (r["step"] or "", r["revision"], r["kind"] == "approved")):
        by_stage[row["stage"]].append(row)
    approved = latest_artifact(t.artifacts, "plan", approved=True)
    records = t.change_records()
    marker = None
    if t.marker:
        marker = {key: t.marker.get(key) for key in ("step_id", "plan_path", "started_at", "allowed_paths")}
    return {
        "task_id": slug,
        "path": t.rel,
        "exists": t.directory.is_dir(),
        "phase": _phase(t, steps),
        "jsonschema": jsonschema_available(),
        "artifacts": by_stage,
        "latest": {
            "brief": t.rel_of(t.brief) if t.brief else None,
            "prompt": t.rel_of(t.prompt) if t.prompt else None,
            "plan": t.rel_of(t.plan) if t.plan else None,
            "approved_plan": t.rel_of(approved) if approved else None,
        },
        "plan": plan,
        "active_step": marker,
        "blockers": blockers,
        "notes": notes,
        "change": {
            "records": records,
            "pending_certificate": records[-1]["record"] if records and records[-1]["certificate"] is None else None,
        },
        "metrics": _metrics(t, rows, steps),
        "next": decide(t),
    }


def next_action(root: Any, slug: str) -> Dict[str, Any]:
    """Who acts next: ``dict(role, summary, prompt, artifact, commands)`` plus ``situation``, ``step``, ``prompt_source``."""
    return decide(Task(Path(root).resolve(), slug))


def list_tasks(root: Any) -> List[Dict[str, Any]]:
    """One summary per task folder below ``WORKFLOW_HANDOFFS``."""
    root = Path(root).resolve()
    base = root / WORKFLOW_DIR
    tasks: List[Dict[str, Any]] = []
    if not base.is_dir():
        return tasks
    for entry in sorted(base.iterdir()):
        if not entry.is_dir() or not valid_slug(entry.name):
            continue
        t = Task(root, entry.name)
        reference, states = t.plan_state()
        steps = [{"state": states[item["id"]].state} for item in reference.doc["payload"]["steps"]] if reference else []
        action = decide(t)
        tasks.append({
            "task_id": entry.name,
            "phase": _phase(t, steps),
            "plan_revision": t.plan.revision if t.plan else None,
            "approved": bool(t.plan and t.plan.approved),
            "steps_done": sum(1 for item in steps if item["state"] == "PASS"),
            "steps_total": len(steps),
            "active_step": t.marker["step_id"] if t.marker else None,
            "next_role": action["role"],
            "next_situation": action["situation"],
            "next_step": action["step"],
        })
    return tasks


# --------------------------------------------------------------------------- text output

def _table(rows: Sequence[Sequence[str]], indent: str = "  ") -> List[str]:
    widths = [max(len(row[column]) for row in rows) for column in range(len(rows[0]))]
    return [indent + "  ".join(cell.ljust(widths[index]) for index, cell in enumerate(row)).rstrip() for row in rows]


def _artifact_label(item: Dict[str, Any]) -> str:
    if item["stage"] == "report":
        return "%s r%d" % (item["step"], item["revision"])
    if item["stage"] == "plan":
        return "r%d %s" % (item["revision"], item["kind"])
    return "r%d" % item["revision"]


def format_status(status: Dict[str, Any]) -> str:
    lines = ["Task %s - %s (%s)" % (status["task_id"], status["phase"], status["path"])]
    lines.append("Validation: %s" % (
        "artifacts checked with jsonschema (--check-files)" if status["jsonschema"] else "unchecked (jsonschema is not installed)"))
    lines.extend(["", "Artifacts"])
    rows = [
        (
            item["stage"], _artifact_label(item), "schema %s" % (item["schema_version"] or "?"),
            str((item["status"] if item["stage"] == "report" else item["approval"]) or "-"), item["validation"],
            Path(item["path"]).name,
        )
        for stage in STAGE_ORDER for item in status["artifacts"][stage]
    ]
    lines.extend(_table(rows) if rows else ["  (none)"])
    plan = status["plan"]
    lines.append("")
    if plan:
        lines.append("Plan %s - revision %d, %s, %d/%d step(s) done" % (
            Path(plan["path"]).name, plan["revision"], "approved" if plan["approved"] else "not approved",
            plan["done"], plan["total"]))
        if plan["risk"]:
            lines.append("  risk %s; execution %s" % (plan["risk"].get("level"), (plan["execution"] or {}).get("mode", "single_step")))
        steps = []
        for item in plan["steps"]:
            origin = ""
            if item["carried_from"]:
                origin = "carried from %s" % Path(item["carried_from"]).name
            elif item["report"]:
                origin = Path(item["report"]).name
            steps.append((
                item["id"], item["state"], "" if item["correction_cycles"] is None else "cycles %d" % item["correction_cycles"],
                origin,
            ))
        lines.extend(_table(steps) if steps else ["  (no readable steps)"])
    else:
        lines.append("Plan: none yet")
    marker = status["active_step"]
    lines.append("")
    if marker:
        lines.append("Active step: %s of %s (started %s; paths: %s)" % (
            marker["step_id"], marker["plan_path"], marker["started_at"], ", ".join(marker["allowed_paths"] or [])))
    else:
        lines.append("Active step: none")
    if status["blockers"]:
        lines.append("Blockers:")
        lines.extend("  - %s" % item for item in status["blockers"])
    else:
        lines.append("Blockers: none")
    if status["notes"]:
        lines.append("Notes:")
        lines.extend("  - %s" % item for item in status["notes"])
    records = status["change"]["records"]
    if records:
        lines.append("Change path:")
        for item in records:
            certificate = "%s (%s)" % (item["certificate"], item["verdict"]) if item["certificate"] else "no certificate yet"
            lines.append("  - %s -> %s" % (item["record"], certificate))
    else:
        lines.append("Change path: no change record")
    metrics = status["metrics"]
    revisions = metrics["revisions"]
    lines.append("Metrics:")
    lines.append("  revisions: brief %d, prompt %d, plan %d, report %d" % (
        revisions["brief"], revisions["prompt"], revisions["plan"], revisions["report"]))
    lines.extend("  %s -> %s: %s" % (gap["from"], gap["to"], format_duration(gap["seconds"])) for gap in metrics["stage_seconds"])
    if metrics["total_seconds"] is not None:
        lines.append("  total from the first to the last stage: %s" % format_duration(metrics["total_seconds"]))
    cycles = metrics["correction_cycles"]
    detail = " (%s)" % ", ".join("%s: %d" % pair for pair in cycles["by_step"].items()) if cycles["by_step"] else ""
    lines.append("  correction cycles: %d%s" % (cycles["total"], detail))
    lines.append("  steps done: %d/%d" % (metrics["steps"]["done"], metrics["steps"]["total"]))
    action = status["next"]
    lines.extend(["", "Next: %s [%s] - %s" % (action["role"], action["situation"], action["summary"])])
    lines.append("Run `wf next %s` for the commands and the text to hand over." % status["task_id"])
    return "\n".join(lines)


def format_next(action: Dict[str, Any], slug: str) -> str:
    lines = ["Task %s - next: %s [%s]" % (slug, action["role"], action["situation"])]
    lines.extend(textwrap.wrap(action["summary"], width=100))
    if action["commands"]:
        lines.extend(["", "Commands:"])
        lines.extend("  $ %s" % command for command in action["commands"])
    if action["prompt"]:
        origin = action.get("prompt_source")
        lines.extend(["", "Copy-paste text for the %s%s:" % (action["role"], " (from %s)" % origin if origin else "")])
        lines.extend(["-" * 60, action["prompt"], "-" * 60])
    return "\n".join(lines)


def format_list(tasks: Sequence[Dict[str, Any]]) -> str:
    if not tasks:
        return "No task folders below %s/." % WORKFLOW_DIR
    rows = [("TASK", "PHASE", "PLAN", "STEPS", "ACTIVE", "NEXT")]
    for item in tasks:
        plan = "-" if item["plan_revision"] is None else "r%d%s" % (item["plan_revision"], "" if item["approved"] else " draft")
        steps = "%d/%d" % (item["steps_done"], item["steps_total"]) if item["steps_total"] else "-"
        following = item["next_role"] + (" (%s)" % item["next_step"] if item["next_step"] else "")
        rows.append((item["task_id"], item["phase"], plan, steps, item["active_step"] or "-", following))
    return "\n".join(_table(rows, indent=""))


# --------------------------------------------------------------------------- commands

def run_status(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    if args.slug is None:
        tasks = list_tasks(root)
        if args.json:
            print(json.dumps({"root": str(root), "tasks": tasks}, indent=2, ensure_ascii=False))
        else:
            print(format_list(tasks))
        return EXIT_OK
    status = task_status(root, args.slug)
    if not status["exists"]:
        known = ", ".join(item["task_id"] for item in list_tasks(root)) or "none"
        raise WfError("no task %r below %s/ (known tasks: %s); `wf next %s` says how to start one" % (
            args.slug, WORKFLOW_DIR, known, args.slug))
    print(json.dumps(status, indent=2, ensure_ascii=False) if args.json else format_status(status))
    return EXIT_OK


def run_next(args: argparse.Namespace) -> int:
    root = resolve_root(args.root)
    action = next_action(root, args.slug)
    print(json.dumps(action, indent=2, ensure_ascii=False) if args.json else format_next(action, args.slug))
    return EXIT_OK


def register(subparsers: Any) -> None:
    root_help = "project root (default: nearest workflow/git root)"
    parser = subparsers.add_parser("status", help="state of a task (or the list of tasks) derived from its artifacts")
    parser.add_argument("slug", nargs="?", help="task slug (omit it to list the tasks)")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    parser.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_status)
    parser = subparsers.add_parser("next", help="who acts next, with the exact text to hand over")
    parser.add_argument("slug", help="task slug")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    parser.add_argument("--root", help=root_help)
    parser.set_defaults(func=run_next)
