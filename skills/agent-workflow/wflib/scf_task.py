"""Read-only view of one task folder: artifacts, their validation, step states, active step and change records.

Shared by ``status`` (the report) and ``scf_next`` (the decision table); nothing here writes a file.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from wflib.common import WORKFLOW_DIR, WfError, load_json, rel_posix, require_slug, sha256_file, task_dir
from wflib.scf_baseline import read_marker
from wflib.scf_common import (
    Artifact,
    NoValidator,
    iter_placeholders,
    latest_artifact,
    list_artifacts,
    read_doc,
    validate_file,
    wf_command,
)
from wflib.scf_steps import PlanRef, StepState, step_states

_CHANGE_FILE_RE = re.compile(r"^change-(record|certificate)\.r(\d+)\.json$")


@dataclass
class Check:
    """What is known about one artifact: its validation verdict and its document (when readable)."""

    state: str  # valid | invalid | unchecked (jsonschema missing)
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    placeholders: int = 0
    doc: Optional[Dict[str, Any]] = None

    def problem(self) -> Optional[str]:
        """Why the artifact cannot be handed on yet, or ``None`` when it can."""
        parts: List[str] = []
        if self.placeholders:
            parts.append("%d unresolved placeholder(s)" % self.placeholders)
        others = [error for error in self.errors if "unresolved placeholder" not in error]
        if others:
            parts.append("does not validate: %s" % "; ".join(others[:3]))
        return "; ".join(parts) or None

    def get(self, *keys: str) -> Any:
        node: Any = self.doc
        for key in keys:
            if not isinstance(node, dict):
                return None
            node = node.get(key)
        return node


class Task:
    """The artifacts of one task folder and the facts derived from them (computed lazily, once)."""

    def __init__(self, root: Path, slug: str) -> None:
        self.root = root
        self.slug = slug
        self.directory = task_dir(root, slug)
        if self.directory.parent != (root / WORKFLOW_DIR).resolve():
            raise WfError("invalid task slug %r: a task is a folder directly below %s/" % (slug, WORKFLOW_DIR))
        if not self.directory.is_dir():
            require_slug(slug)  # an existing folder is read as it is; a new task needs a usable slug
        self.rel = "%s/%s" % (WORKFLOW_DIR, slug)
        self.artifacts = list_artifacts(self.directory)
        self.brief = latest_artifact(self.artifacts, "brief")
        self.prompt = latest_artifact(self.artifacts, "prompt")
        self.plan = latest_artifact(self.artifacts, "plan")
        self.reports = [item for item in self.artifacts if item.stage == "report"]
        self.wf = wf_command(root)
        self.marker: Optional[Dict[str, Any]] = None
        self.marker_error: Optional[str] = None
        try:
            self.marker = read_marker(root, slug)
        except WfError as error:
            self.marker_error = str(error)
        self._checks: Dict[Tuple[str, bool], Check] = {}
        self._plan_state: Optional[Tuple[Optional[PlanRef], Dict[str, StepState]]] = None
        self.plan_error: Optional[str] = None

    def rel_of(self, artifact: Artifact) -> str:
        return rel_posix(artifact.path, self.root)

    def check(self, artifact: Artifact) -> Check:
        """Validation of ``artifact`` with ``--check-files`` (an approved plan also with ``--require-approved-plan``)."""
        executable = artifact.stage == "plan" and artifact.approved
        key = (str(artifact.path), executable)
        if key not in self._checks:
            self._checks[key] = self._inspect(artifact.path, executable)
        return self._checks[key]

    def _inspect(self, path: Path, executable: bool) -> Check:
        try:
            doc = read_doc(path)
        except WfError as error:
            return Check("invalid", [str(error)])
        placeholders = len(list(iter_placeholders(doc))) if doc.get("schema_version") == "2.0" else 0
        try:
            result = validate_file(path, self.root, check_files=True, require_approved_plan=executable)
        except NoValidator:
            return Check("unchecked", placeholders=placeholders, doc=doc)
        except WfError as error:
            return Check("invalid", [str(error)], placeholders=placeholders, doc=doc)
        except Exception as error:  # noqa: BLE001  a read-only report must survive any malformed artifact
            return Check("invalid", ["cannot validate %s: %s: %s" % (path.name, type(error).__name__, error)], placeholders=placeholders, doc=doc)
        verdict = "invalid" if result.errors else "valid"
        return Check(verdict, list(result.errors), list(result.warnings), placeholders, doc)

    def plan_state(self) -> Tuple[Optional[PlanRef], Dict[str, StepState]]:
        """The latest plan (draft or approved) and the state of each step; completed work carries over a replan."""
        if self._plan_state is None:
            reference: Optional[PlanRef] = None
            states: Dict[str, StepState] = {}
            if self.plan is not None:
                doc = self.check(self.plan).doc
                steps = ((doc or {}).get("payload") or {}).get("steps")
                if (
                    isinstance(steps, list)
                    and steps
                    and all(isinstance(item, dict) and isinstance(item.get("id"), str) for item in steps)
                ):
                    reference = PlanRef(self.plan.path, self.rel_of(self.plan), sha256_file(self.plan.path), doc or {})
                    try:
                        states = step_states(self.root, reference)
                    except Exception as error:  # noqa: BLE001  malformed neighbours must not break the report
                        reference, states = None, {}
                        self.plan_error = "cannot derive the step states of %s: %s: %s" % (
                            self.rel_of(self.plan), type(error).__name__, error)
            self._plan_state = (reference, states)
        return self._plan_state

    def next_report_path(self, step: str) -> str:
        """Where ``wf report`` writes the next report of ``step`` (next free revision)."""
        numbers = [item.revision for item in self.reports if item.step == step]
        return "%s/report.%s.r%d.json" % (self.rel, step, max(numbers, default=0) + 1)

    def change_records(self) -> List[Dict[str, Any]]:
        """Change records below ``change/`` with their certificate and verdict, ordered by revision."""
        folder = self.directory / "change"
        found: Dict[int, Dict[str, Any]] = {}
        if folder.is_dir():
            for entry in sorted(folder.iterdir()):
                match = _CHANGE_FILE_RE.match(entry.name)
                if not match or not entry.is_file():
                    continue
                number = int(match.group(2))
                item = found.setdefault(number, {"revision": number, "record": None, "certificate": None, "verdict": None})
                item[match.group(1)] = rel_posix(entry, self.root)
                if match.group(1) == "certificate":
                    try:
                        verdict = load_json(entry).get("verdict")
                    except (OSError, ValueError, AttributeError):
                        verdict = None
                    item["verdict"] = verdict if isinstance(verdict, str) else None
        return [found[number] for number in sorted(found) if found[number]["record"]]
