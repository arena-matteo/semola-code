"""Step states and the Executor preflight as code (shared by ``step``, ``report``, ``check`` and ``status``)."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List, Optional, Tuple

from wflib.common import WfError, rel_posix, sha256_file, task_dir
from wflib.scf_common import (
    NoValidator,
    bullet_list,
    iter_placeholders,
    jsonschema_available,
    latest_artifact,
    list_artifacts,
    read_doc,
    rel_to_root,
    resolve_user_path,
    validate_file,
)


@dataclass
class PlanRef:
    path: Path
    rel: str
    sha256: str
    doc: Dict[str, Any]
    warnings: List[str] = field(default_factory=list)


@dataclass
class StepState:
    step_id: str
    state: str = "pending"  # PASS | FAIL | BLOCKED | pending | invalid
    report: Optional[str] = None
    revision: Optional[int] = None
    cycles: Optional[int] = None
    created_at: Optional[str] = None
    schema_version: Optional[str] = None
    valid: Optional[bool] = None
    errors: List[str] = field(default_factory=list)
    carried_from: Optional[str] = None


@dataclass
class Preflight:
    plan: PlanRef
    step: Dict[str, Any]
    states: Dict[str, StepState]
    warnings: List[str]
    batch: Optional[List[str]]


def load_approved_plan(root: Path, plan: Any, *, prefer_root: bool = True) -> PlanRef:
    """Validate ``plan`` as an executable (approved) plan: ``--check-files --require-approved-plan``."""
    path = resolve_user_path(root, plan, prefer_root=prefer_root)
    if not path.is_file():
        raise WfError("plan file not found: %s" % (plan,))
    rel = rel_to_root(root, path, "plan")
    result = validate_file(path, root, check_files=True, require_approved_plan=True)
    if result.errors:
        raise WfError(
            "plan %s is not executable (validate_handoff --check-files --require-approved-plan failed):\n%s"
            % (rel, bullet_list(result.errors))
        )
    return PlanRef(path, rel, sha256_file(path), result.document, list(result.warnings))


def find_step(plan: Dict[str, Any], step_id: str) -> Dict[str, Any]:
    steps = plan["payload"]["steps"]
    for step in steps:
        if step["id"] == step_id:
            return step
    raise WfError("plan has no step %r (steps: %s)" % (step_id, ", ".join(item["id"] for item in steps)))


# --------------------------------------------------------------------------- reports of a step

def _norm(path: Any) -> Optional[str]:
    return PurePosixPath(str(path)).as_posix() if isinstance(path, str) else None


def _plan_artifact(report: Dict[str, Any]) -> Tuple[Optional[str], Optional[str]]:
    payload = report.get("payload") if isinstance(report.get("payload"), dict) else {}
    reference = payload.get("plan_ref")
    for artifact in report.get("artifacts") or []:
        if isinstance(artifact, dict) and artifact.get("id") == reference:
            return _norm(artifact.get("path")), artifact.get("sha256")
    return None, None


def _earlier_plans(root: Path, taskdir: Path, plan: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """Approved snapshots of the same task with a lower revision, by relative path."""
    found: Dict[str, Dict[str, Any]] = {}
    for item in list_artifacts(taskdir):
        if item.stage != "plan" or not item.approved or item.revision >= plan.get("revision", 0):
            continue
        try:
            document = read_doc(item.path)
        except WfError:
            continue
        approval = document.get("approval") or {}
        steps = (document.get("payload") or {}).get("steps") if isinstance(document.get("payload"), dict) else None
        if not isinstance(steps, list) or not all(isinstance(other, dict) and "id" in other for other in steps):
            continue
        if document.get("task_id") == plan.get("task_id") and approval.get("status") == "approved":
            found[rel_posix(item.path, root)] = {"doc": document, "sha256": sha256_file(item.path)}
    return found


def step_states(
    root: Path, plan: PlanRef, *, validate: bool = True, carry_over: bool = True
) -> Dict[str, StepState]:
    """State of every plan step from its reports.

    A report decides when its plan artifact is this plan (path and sha256). A PASS recorded against an
    earlier approved revision of the same task counts as well when the step is defined identically
    (completed steps survive a replan untouched). Reports that do not validate (or that still carry a
    ``<FILL`` placeholder when jsonschema is missing) make the step ``invalid``; so does an unreadable report.
    """
    taskdir = task_dir(root, plan.doc["task_id"])
    steps = {step["id"]: step for step in plan.doc["payload"]["steps"]}
    earlier = _earlier_plans(root, taskdir, plan.doc) if carry_over else {}
    reports: Dict[str, List[Tuple[int, Path]]] = {}
    for item in list_artifacts(taskdir):
        if item.stage == "report" and item.step in steps:
            reports.setdefault(item.step, []).append((item.revision, item.path))
    can_validate = validate and jsonschema_available()
    states: Dict[str, StepState] = {}
    for step_id, step in steps.items():
        state = StepState(step_id)
        states[step_id] = state
        for revision, path in sorted(reports.get(step_id, []), key=lambda pair: pair[0], reverse=True):
            try:
                report = read_doc(path)
            except WfError as error:
                state.state, state.errors = "invalid", [str(error)]
                state.report, state.revision = rel_posix(path, root), revision
                break
            plan_path, plan_sha = _plan_artifact(report)
            carried_from: Optional[str] = None
            if plan_path == plan.rel and plan_sha == plan.sha256:
                pass
            elif (
                plan_path in earlier
                and plan_sha == earlier[plan_path]["sha256"]
                and any(
                    other == step for other in earlier[plan_path]["doc"]["payload"]["steps"] if other["id"] == step_id
                )
            ):
                carried_from = plan_path
            else:
                continue
            payload = report.get("payload") if isinstance(report.get("payload"), dict) else {}
            declared = payload.get("status")
            if carried_from is not None and declared != "PASS":
                break  # a failed or blocked attempt of an earlier revision is not progress under this one
            state.report = rel_posix(path, root)
            state.revision = revision
            state.created_at = report.get("created_at")
            state.schema_version = report.get("schema_version")
            state.cycles = payload.get("correction_cycles")
            state.carried_from = carried_from
            state.errors = []
            state.state = declared if declared in ("PASS", "FAIL", "BLOCKED") else "invalid"
            if can_validate:
                try:
                    verdict = validate_file(path, root, check_files=True)
                    state.valid = not verdict.errors
                    state.errors = list(verdict.errors)
                except NoValidator:
                    state.valid = None
                except WfError as error:
                    state.valid, state.errors = False, [str(error)]
                if state.valid is False:
                    state.state = "invalid"
            elif report.get("schema_version") == "2.0":
                unresolved = len(list(iter_placeholders(report)))
                if unresolved:
                    state.valid, state.state = False, "invalid"
                    state.errors = ["%d unresolved placeholder(s)" % unresolved]
            break
    return states


# --------------------------------------------------------------------------- preflight

def preflight(root: Path, plan: Any, step_id: str, *, prefer_root: bool = True) -> Preflight:
    """The Executor's checklist: executable plan, existing step, completed dependencies, step not done yet."""
    reference = load_approved_plan(root, plan, prefer_root=prefer_root)
    step = find_step(reference.doc, step_id)
    states = step_states(root, reference)
    for dependency in step["depends_on"]:
        dep = states[dependency]
        if dep.state != "PASS":
            detail = dep.state if not dep.errors else "%s: %s" % (dep.state, dep.errors[0])
            raise WfError(
                "step %r depends on %r, which has no valid PASS report against this plan (%s)"
                % (step_id, dependency, detail)
            )
    own = states[step_id]
    if own.state == "PASS" and own.carried_from is None:
        raise WfError(
            "step %r already has a PASS report (%s); a completed step is not run again "
            "(a replan that reopens it is a new approved revision)" % (step_id, own.report)
        )
    warnings = list(reference.warnings)
    newest = latest_artifact(list_artifacts(task_dir(root, reference.doc["task_id"])), "plan", approved=True)
    if newest is not None and newest.revision > reference.doc["revision"]:
        warnings.append(
            "this plan (revision %d) is superseded by %s; run the steps of the newest approved revision unless you "
            "chose this one on purpose" % (reference.doc["revision"], rel_posix(newest.path, root))
        )
    order = [item["id"] for item in reference.doc["payload"]["steps"]]
    for earlier_id in order[: order.index(step_id)]:
        if earlier_id not in step["depends_on"] and states[earlier_id].state != "PASS":
            warnings.append(
                "earlier step %r is not complete (%s); running %r first is allowed only if they are independent"
                % (earlier_id, states[earlier_id].state, step_id)
            )
    execution = reference.doc["payload"].get("execution")
    batch = list(execution["steps"]) if execution and execution.get("mode") == "batch" else None
    return Preflight(reference, step, states, warnings, batch)
