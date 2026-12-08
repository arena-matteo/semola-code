"""Builders of the four stage skeletons (schema 2.0) used by ``wf new`` and ``wf report``.

A builder loads ``templates/<stage>.template.json`` as a dict and fills the mechanical fields
programmatically; every semantic field keeps its ``<FILL: ...>`` placeholder, so an unfinished
skeleton never validates.
"""
from __future__ import annotations

import copy
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from wflib.common import WfError, dump_json, rel_posix, sha256_file, utc_now
from wflib.scf_common import (
    NoValidator,
    SCHEMA_V2,
    artifact_file_name,
    bullet_list,
    iter_placeholders,
    list_artifacts,
    load_template,
    normalize_scope_path,
    read_doc,
    validate_file,
)

ROUTING = {
    "brief": ("Promptizer", "Prompter"),
    "prompt": ("Prompter", "Planner"),
    "plan": ("Planner", "Executor"),
    "report": ("Executor", "User"),
}
NEXT_ACTION = {
    "brief": "Prompter drafts the English implementation prompt; do not plan or implement.",
    "prompt": "Planner drafts the smallest verifiable plan; do not implement.",
    "plan": "Human reviews the exact revision and approves it with `wf approve`; the Executor starts only from the approved snapshot.",
    "report": "Human reviews the report; the next step starts only on an explicit go-ahead.",
}
CARRIED_FIELDS = ("intent", "scope", "context", "artifacts", "acceptance_criteria")
TASK_CLASSES = ("question", "small_change", "substantial")
RESULT_STATUSES = ("PASS", "FAIL", "BLOCKED")


def choose_revision(directory: Path, stage: str, requested: Optional[int], step: Optional[str] = None) -> int:
    """The requested revision if it is free, else the next free one (never overwrites)."""
    existing = [
        item for item in list_artifacts(directory)
        if item.stage == stage and (stage != "report" or item.step == step)
    ]
    if requested is None:
        return max((item.revision for item in existing), default=0) + 1
    if requested < 1:
        raise WfError("revision must be a positive integer")
    names = [artifact_file_name(stage, requested, step)]
    if stage == "plan":
        names.append(artifact_file_name(stage, requested, step, approved=True))
    for name in names:
        if (directory / name).exists():
            raise WfError(
                "refusing to overwrite %s (revision %d already exists; omit --revision to use the next free one)"
                % (name, requested)
            )
    return requested


def predecessor_link(root: Path, path: Path, document: Dict[str, Any]) -> Dict[str, Any]:
    """Predecessor reference with the real sha256 of the file bytes."""
    return {
        "path": rel_posix(path, root),
        "handoff_id": document["handoff_id"],
        "revision": document["revision"],
        "sha256": sha256_file(path),
    }


def ensure_valid_predecessor(root: Path, path: Path, what: str, slug: str, err: Any = None) -> Dict[str, Any]:
    """Load ``path`` and require it to validate (structure and placeholders) before it is built upon."""
    err = err or sys.stderr
    try:
        result = validate_file(path, root)
    except NoValidator as error:
        print("WARNING: %s; the %s was not validated" % (error, what), file=err)
        document = read_doc(path)
        unresolved = len(list(iter_placeholders(document))) if document.get("schema_version") == "2.0" else 0
        if unresolved:
            raise WfError(
                "the latest %s (%s) still has %d unresolved placeholder(s); finish it before scaffolding the next stage"
                % (what, rel_posix(path, root), unresolved)
            ) from None
    else:
        if result.errors:
            raise WfError(
                "the latest %s (%s) does not validate yet; finish it before scaffolding the next stage:\n%s"
                % (what, rel_posix(path, root), bullet_list(result.errors))
            )
        document = result.document
    if document.get("task_id") != slug:
        raise WfError(
            "the latest %s (%s) belongs to task %r, not %r" % (what, rel_posix(path, root), document.get("task_id"), slug)
        )
    return document


def new_envelope(stage: str, slug: str, revision: int, step: Optional[str] = None) -> Dict[str, Any]:
    """Template copy with every mechanical field of the envelope filled in."""
    document = copy.deepcopy(load_template(stage))
    producer, consumer = ROUTING[stage]
    suffix = "%s.%s.r%d" % (stage, step, revision) if stage == "report" else "%s.r%d" % (stage, revision)
    document["schema_version"] = SCHEMA_V2
    document["task_id"] = slug
    document["handoff_id"] = "%s.%s" % (slug, suffix)
    document["revision"] = revision
    document["created_at"] = utc_now()
    document["stage"] = stage
    document["producer"] = producer
    document["consumer"] = consumer
    document["approval"] = {"status": "pending", "evidence": None}
    document["next_action"] = NEXT_ACTION[stage]
    return document


def _carry(document: Dict[str, Any], source: Dict[str, Any]) -> None:
    for key in CARRIED_FIELDS:
        document[key] = copy.deepcopy(source[key])


def build_brief(
    root: Path,
    slug: str,
    revision: int,
    *,
    objective: Optional[str] = None,
    task_class: Optional[str] = None,
    allow: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    document = new_envelope("brief", slug, revision)
    document["predecessor"] = None
    if objective is not None:
        if not objective.strip():
            raise WfError("--objective must not be empty")
        document["intent"]["objective"] = objective.strip()
    if task_class is not None:
        if task_class not in TASK_CLASSES:
            raise WfError("--task-class must be one of: %s" % ", ".join(TASK_CLASSES))
        document["intent"]["task_class"] = task_class
    if allow:
        paths: List[str] = []
        for value in allow:
            normalized = normalize_scope_path(root, value)
            if normalized not in paths:
                paths.append(normalized)
        document["scope"]["allowed_paths"] = paths
    return document


def build_prompt(root: Path, slug: str, revision: int, brief_path: Path, brief: Dict[str, Any]) -> Dict[str, Any]:
    document = new_envelope("prompt", slug, revision)
    document["predecessor"] = predecessor_link(root, brief_path, brief)
    _carry(document, brief)
    change = (brief.get("payload") or {}).get("change")
    if change is not None:
        document["payload"]["change"] = copy.deepcopy(change)
    return document


def build_plan(root: Path, slug: str, revision: int, prompt_path: Path, prompt: Dict[str, Any]) -> Dict[str, Any]:
    document = new_envelope("plan", slug, revision)
    document["predecessor"] = predecessor_link(root, prompt_path, prompt)
    _carry(document, prompt)
    criteria = document["acceptance_criteria"]
    step = copy.deepcopy(document["payload"]["steps"][0])
    step["acceptance_refs"] = [criterion["id"] for criterion in criteria]
    step["verification"] = copy.deepcopy(criteria[0]["verification"])
    document["payload"]["steps"] = [step]
    return document


def build_report(
    root: Path,
    slug: str,
    revision: int,
    *,
    plan_rel: str,
    plan_sha: str,
    plan: Dict[str, Any],
    step_id: str,
    cycles: int = 0,
    status: str = "BLOCKED",
    changed_paths: Optional[Sequence[str]] = None,
    results: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Report skeleton for ``step_id``: one BLOCKED result per criterion unless ``results`` says otherwise."""
    if not 0 <= cycles <= 5:
        raise WfError("--cycles must be between 0 and 5")
    if status not in RESULT_STATUSES:
        raise WfError("status must be one of: %s" % ", ".join(RESULT_STATUSES))
    step = next((item for item in plan["payload"]["steps"] if item["id"] == step_id), None)
    if step is None:
        raise WfError("plan has no step %r" % step_id)
    results = results or {}
    document = new_envelope("report", slug, revision, step=step_id)
    document["predecessor"] = {
        "path": plan_rel,
        "handoff_id": plan["handoff_id"],
        "revision": plan["revision"],
        "sha256": plan_sha,
    }
    document["intent"] = copy.deepcopy(plan["intent"])
    document["scope"] = copy.deepcopy(plan["scope"])
    document["context"] = {"facts": [], "assumptions": [], "blocking_unknowns": []}
    document["acceptance_criteria"] = copy.deepcopy(plan["acceptance_criteria"])
    document["artifacts"] = [
        {
            "id": "PLAN",
            "path": plan_rel,
            "purpose": "Approved plan executed by this report",
            "sha256": plan_sha,
        }
    ]
    rows: List[Dict[str, Any]] = []
    for criterion in step["acceptance_refs"]:
        given = results.get(criterion) or {}
        row: Dict[str, Any] = {
            "criterion_ref": criterion,
            "status": given.get("status", "BLOCKED"),
            "evidence": given.get("evidence")
            or "<FILL: exact command, exit code and key output lines that justify the status of %s>" % criterion,
        }
        if given.get("evidence_ref"):
            row["evidence_ref"] = dict(given["evidence_ref"])
        rows.append(row)
    document["payload"] = {
        "plan_ref": "PLAN",
        "step_id": step_id,
        "status": status,
        "correction_cycles": cycles,
        "changed_paths": list(changed_paths or []),
        "results": rows,
        "next_step": None,
    }
    return document


def write_new(path: Path, document: Dict[str, Any]) -> Path:
    """Write a new artifact (LF, UTF-8); an existing file is never replaced."""
    if path.exists():
        raise WfError("refusing to overwrite %s" % path)
    dump_json(path, document)
    return path
