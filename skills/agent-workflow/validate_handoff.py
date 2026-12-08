"""Validate a human-mediated agent handoff (schema 1.0 or 2.0); never executes commands found in it.

Exit codes: 0 valid, 1 invalid, 2 blocked (missing input or prerequisite).
Schema 1.0 documents keep the exact legacy behaviour; schema 2.0 adds content-bound approvals,
strict timestamps, batch/risk rules and unresolved-placeholder detection.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from wflib.common import parse_ts  # noqa: E402
from wflib.digest import plan_digest  # noqa: E402

try:
    from jsonschema import Draft202012Validator, FormatChecker
except ModuleNotFoundError:  # reported when a validation is attempted, never by importing this module
    Draft202012Validator = None
    FormatChecker = None

SCHEMA_FILES = {"1.0": "handoff.schema.json", "2.0": "handoff.schema.v2.json"}
SUPPORTED_VERSIONS = tuple(SCHEMA_FILES)
PLACEHOLDER_PREFIX = "<FILL"


class Blocked(Exception):
    """A runtime prerequisite is missing: the validation could not run."""


@dataclass
class Result:
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    document: Optional[dict] = None
    digest: Optional[str] = None


def require_jsonschema() -> None:
    if Draft202012Validator is None:
        raise Blocked("jsonschema >=4.23.0 is required for handoff validation.")


def load_json(path: Path) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


_SCHEMAS: Dict[str, dict] = {}


def load_schema(version: str) -> dict:
    if version not in _SCHEMAS:
        _SCHEMAS[version] = load_json(Path(__file__).with_name(SCHEMA_FILES[version]))
    return _SCHEMAS[version]


def schema_for(document: Any) -> dict:
    """Schema matching ``document['schema_version']``; unknown versions fall back to 1.0 (legacy messages)."""
    version = document.get("schema_version") if isinstance(document, dict) else None
    return load_schema(version if version in SCHEMA_FILES else "1.0")


def _format_checker(version: Optional[str]):
    checker = FormatChecker()
    if version == "2.0":
        @checker.checks("date-time", raises=ValueError)
        def _strict_date_time(value: Any) -> bool:
            if isinstance(value, str):
                parse_ts(value, require_offset=True)
            return True
    else:
        # Legacy 1.0: never an error; main()/validate_path() report sloppy timestamps as warnings.
        checker.checkers.pop("date-time", None)
    return checker


def validate_handoff(document: dict, schema: dict) -> List[str]:
    version = document.get("schema_version") if isinstance(document, dict) else None
    validator = Draft202012Validator(schema, format_checker=_format_checker(version))
    errors = [
        f"{'.'.join(map(str, error.absolute_path)) or '$'}: {error.message}"
        for error in validator.iter_errors(document)
    ]
    if errors:
        return errors

    def indexed(items: List[dict], name: str) -> set:
        identifiers = [item["id"] for item in items]
        if len(identifiers) != len(set(identifiers)):
            errors.append(f"{name}: duplicate IDs")
        return set(identifiers)

    artifact_ids = indexed(document["artifacts"], "artifacts")
    criterion_ids = indexed(document["acceptance_criteria"], "acceptance_criteria")
    indexed(document["context"]["facts"], "context.facts")
    for fact in document["context"]["facts"]:
        if fact["source_ref"] not in artifact_ids:
            errors.append(f"{fact['id']}: unknown artifact {fact['source_ref']}")
    approval = document["approval"]
    if approval["status"] == "approved":
        if document["stage"] != "plan":
            errors.append("Only a plan can carry execution approval")
        if approval["evidence"]["approved_revision"] != document["revision"]:
            errors.append("Approval does not refer to the current plan revision")

    if document["stage"] == "plan":
        steps = document["payload"]["steps"]
        decision_record = document["payload"]["decision_record"]
        if decision_record is not None and decision_record not in artifact_ids:
            errors.append("Plan references an unknown decision-record artifact")
        indexed(steps, "payload.steps")
        seen = set()
        covered = set()
        for step in steps:
            if not set(step["depends_on"]) <= seen:
                errors.append(f"{step['id']}: dependencies must reference earlier steps")
            if not set(step["acceptance_refs"]) <= criterion_ids:
                errors.append(f"{step['id']}: unknown acceptance criterion")
            covered.update(step["acceptance_refs"])
            for target in step["paths"]:
                if not in_scope(target, document["scope"]["allowed_paths"]):
                    errors.append(f"{step['id']}: path outside allowed scope: {target}")
            seen.add(step["id"])
        if covered != criterion_ids:
            errors.append("Plan steps must cover every acceptance criterion")

    if document["stage"] == "report":
        payload = document["payload"]
        if payload["plan_ref"] not in artifact_ids:
            errors.append("Report references an unknown plan artifact")
        else:
            plan_artifact = next(
                artifact for artifact in document["artifacts"]
                if artifact["id"] == payload["plan_ref"]
            )
            if "sha256" not in plan_artifact:
                errors.append("Report requires the approved plan artifact digest")
        for target in payload["changed_paths"]:
            if not in_scope(target, document["scope"]["allowed_paths"]):
                errors.append(f"Report path outside allowed scope: {target}")
        result_refs = [result["criterion_ref"] for result in payload["results"]]
        if len(result_refs) != len(set(result_refs)):
            errors.append("Report has duplicate criterion results")
        for result in payload["results"]:
            if result["criterion_ref"] not in criterion_ids:
                errors.append("Report references an unknown acceptance criterion")
        if payload["status"] == "PASS" and any(
            result["status"] != "PASS" for result in payload["results"]
        ):
            errors.append("PASS report contains a non-PASS result")
        if payload["status"] != "PASS" and payload["next_step"] is not None:
            errors.append("Failed or blocked reports cannot advance to another step")

    if version == "2.0":
        errors.extend(_checks_v2(document))
    return errors


def _placeholders(value: Any, where: str = "$") -> Iterator[str]:
    if isinstance(value, str):
        if value.lstrip().startswith(PLACEHOLDER_PREFIX):
            yield f"{where}: unresolved placeholder {value[:60]!r}"
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _placeholders(item, f"{where}.{key}" if where != "$" else str(key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from _placeholders(item, f"{where}[{index}]")


def _checks_v2(document: dict) -> List[str]:
    errors = list(_placeholders(document))
    approval = document["approval"]
    if approval["status"] == "approved":
        if approval["evidence"]["approved_sha256"] != plan_digest(document):
            errors.append("Approval is not bound to this plan content (approved_sha256 mismatch)")
    if document["stage"] == "plan":
        errors.extend(_batch_errors(document))
    return errors


def _batch_errors(document: dict) -> List[str]:
    payload = document["payload"]
    execution = payload.get("execution")
    if not execution or execution["mode"] != "batch":
        return []
    errors: List[str] = []
    order = [step["id"] for step in payload["steps"]]
    listed = execution["steps"]
    unknown = [step for step in listed if step not in order]
    if unknown:
        errors.append("Batch execution lists unknown steps: " + ", ".join(unknown))
    else:
        positions = [order.index(step) for step in listed]
        if positions != sorted(positions) or positions[-1] - positions[0] != len(positions) - 1:
            errors.append("Batch steps must be contiguous and in plan order")
    risk = payload.get("risk")
    if not risk or risk["level"] != "LOW":
        errors.append("Batch execution requires risk.level LOW")
    if any("change/change-record" in artifact["path"] for artifact in document["artifacts"]):
        errors.append("Batch execution is not allowed in the change path")
    return errors


def in_scope(target: str, allowed_paths: List[str]) -> bool:
    return any(
        target == allowed.rstrip("/") or target.startswith(allowed.rstrip("/") + "/")
        for allowed in allowed_paths
    )


def workspace_path(root: Path, relative: str) -> Path:
    resolved = (root / relative).resolve()
    if not resolved.is_relative_to(root.resolve()):
        raise ValueError(f"Path escapes workspace: {relative}")
    return resolved


def _v2_file_errors(document: dict, root: Path, path: Optional[Path]) -> List[str]:
    if document.get("schema_version") != "2.0":
        return []
    errors: List[str] = []
    if document["stage"] == "report":
        for result in document["payload"]["results"]:
            ref = result.get("evidence_ref")
            if not ref:
                continue
            target = workspace_path(root, ref["path"])
            if not target.is_file():
                errors.append(f"Missing evidence file: {ref['path']}")
            elif hashlib.sha256(target.read_bytes()).hexdigest() != ref["sha256"]:
                errors.append(f"Stale evidence file: {ref['path']}")
    if path is not None and document["stage"] == "plan" and document["approval"]["status"] == "approved":
        match = re.match(r"^(plan\.r\d+)\.approved\.json$", Path(path).name)
        if match:
            draft = Path(path).with_name(match.group(1) + ".json")
            if draft.is_file():
                try:
                    reviewed = load_json(draft)
                except (OSError, ValueError):
                    reviewed = None
                if isinstance(reviewed, dict) and plan_digest(reviewed) != document["approval"]["evidence"]["approved_sha256"]:
                    errors.append(f"Approved snapshot differs from the reviewed draft {draft.name}")
    return errors


def check_file_refs(document: dict, root: Path, schema: dict, path: Optional[Path] = None) -> List[str]:
    errors = _v2_file_errors(document, root, path)
    for artifact in document["artifacts"]:
        target = workspace_path(root, artifact["path"])
        if not target.is_file():
            errors.append(f"Missing artifact: {artifact['path']}")
        elif "sha256" in artifact:
            if hashlib.sha256(target.read_bytes()).hexdigest() != artifact["sha256"]:
                errors.append(f"Stale artifact: {artifact['path']}")
    predecessor = document["predecessor"]
    if predecessor is not None:
        predecessor_path = workspace_path(root, predecessor["path"])
        previous = load_json(predecessor_path)
        previous_errors = validate_handoff(previous, schema_for(previous))
        if previous_errors:
            return errors + [f"predecessor: {error}" for error in previous_errors]
        if "sha256" in predecessor:
            if hashlib.sha256(predecessor_path.read_bytes()).hexdigest() != predecessor["sha256"]:
                errors.append("Predecessor digest mismatch")
        if previous.get("handoff_id") != predecessor["handoff_id"]:
            errors.append("Predecessor ID mismatch")
        if previous.get("revision") != predecessor["revision"]:
            errors.append("Predecessor revision mismatch")
        if previous.get("task_id") != document["task_id"]:
            errors.append("Predecessor belongs to another task")
        if previous.get("consumer") != document["producer"]:
            errors.append("Predecessor recipient does not match current producer")
    if document["stage"] == "report":
        payload = document["payload"]
        plan_artifact = next(
            artifact for artifact in document["artifacts"]
            if artifact["id"] == payload["plan_ref"]
        )
        plan_path = workspace_path(root, plan_artifact["path"])
        plan = load_json(plan_path)
        plan_errors = validate_handoff(plan, schema_for(plan))
        if plan_errors:
            return errors + [f"plan: {error}" for error in plan_errors]
        if plan["stage"] != "plan" or plan["task_id"] != document["task_id"]:
            return errors + ["Report must reference a plan for the same task"]
        if payload["status"] != "BLOCKED" and plan["approval"]["status"] != "approved":
            errors.append("Execution report requires an approved plan")
        if document["scope"] != plan["scope"]:
            errors.append("Report scope differs from the approved plan")
        if document["acceptance_criteria"] != plan["acceptance_criteria"]:
            errors.append("Report acceptance criteria differ from the approved plan")
        steps = {step["id"]: step for step in plan["payload"]["steps"]}
        step = steps.get(payload["step_id"])
        if step is None:
            return errors + ["Report references an unknown plan step"]
        if {result["criterion_ref"] for result in payload["results"]} != set(step["acceptance_refs"]):
            errors.append("Report results must cover exactly the executed step's criteria")
        for target in payload["changed_paths"]:
            if not in_scope(target, step["paths"]):
                errors.append(f"Report changed a path outside the executed step: {target}")
        next_step = payload["next_step"]
        if next_step is not None:
            order = list(steps)
            if next_step not in steps or order.index(next_step) <= order.index(payload["step_id"]):
                errors.append("Report next_step must reference a later plan step")
    return errors


check_files = check_file_refs  # name used by schema-1.0-era callers


def _legacy_warnings(document: dict, require_approved_plan: bool) -> List[str]:
    """Findings tolerated in legacy schema-1.0 documents (errors with ``--strict``)."""
    warnings: List[str] = []
    created = document.get("created_at")
    try:
        parse_ts(created)
        try:
            parse_ts(created, require_offset=True)
        except ValueError:
            warnings.append(f"created_at {created!r} is not a strict RFC 3339 date-time (tolerated in schema 1.0)")
    except ValueError:
        warnings.append(f"created_at {created!r} is not a valid date-time; tools that order artifacts by time will reject it")
    approval = document.get("approval") or {}
    if require_approved_plan and document.get("stage") == "plan" and approval.get("status") == "approved":
        warnings.append(
            "legacy approval (schema 1.0) is not bound to the plan content; "
            "re-approve a schema 2.0 plan with `wf approve` to bind it"
        )
    return warnings


def validate_path(
    path: Any,
    root: Any = None,
    *,
    check_files: bool = False,
    require_approved_plan: bool = False,
    strict: bool = False,
) -> Result:
    """Validate the handoff at ``path``. Raises ``Blocked`` / ``OSError`` / ``ValueError`` when it cannot run."""
    require_jsonschema()
    path = Path(path)
    root = Path(root) if root is not None else Path.cwd()
    document = load_json(path)
    schema = schema_for(document)
    errors = validate_handoff(document, schema)
    version = document.get("schema_version") if isinstance(document, dict) else None
    if isinstance(document, dict) and version not in SUPPORTED_VERSIONS:
        errors.append("schema_version: supported versions are " + ", ".join(SUPPORTED_VERSIONS))
    warnings: List[str] = []
    if not errors and version == "1.0":
        warnings = _legacy_warnings(document, require_approved_plan)
    if not errors and check_files:
        errors.extend(check_file_refs(document, root, schema, path))
    if not errors and require_approved_plan:
        if document["stage"] != "plan" or document["approval"]["status"] != "approved":
            errors.append("Execution requires an explicitly approved plan")
        if document["context"]["blocking_unknowns"]:
            errors.append("Execution is blocked by unresolved questions")
    if strict and warnings:
        errors.extend(f"strict: {warning}" for warning in warnings)
        warnings = []
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return Result(errors=errors, warnings=warnings, document=document if isinstance(document, dict) else None, digest=digest)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Validate an agent handoff; never executes its commands.")
    parser.add_argument("handoff", type=Path)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--check-files", action="store_true")
    parser.add_argument("--require-approved-plan", action="store_true")
    parser.add_argument("--strict", action="store_true", help="treat legacy (schema 1.0) warnings as errors")
    args = parser.parse_args(argv)
    try:
        result = validate_path(
            args.handoff,
            args.root,
            check_files=args.check_files,
            require_approved_plan=args.require_approved_plan,
            strict=args.strict,
        )
    except Blocked as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        return 2
    except (OSError, ValueError, TypeError) as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        return 2
    for warning in result.warnings:
        print(f"WARNING: {warning}", file=sys.stderr)
    if result.errors:
        print("FAIL\n" + "\n".join(result.errors))
        return 1
    document = result.document
    print("PASS: structure and references valid; human approval authenticity must be checked separately.")
    suffix = " schema=2.0" if document["schema_version"] == "2.0" else ""
    print(f"task_id={document['task_id']} handoff_id={document['handoff_id']} revision={document['revision']}{suffix}")
    print(f"sha256={result.digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
