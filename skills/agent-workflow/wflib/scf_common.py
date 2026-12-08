"""Shared helpers of the scaffolding modules (``scaffold``, ``runner``, ``status``).

Standard library only (Python >= 3.9). ``jsonschema`` is reached exclusively through ``validate_handoff``.
"""
from __future__ import annotations

import importlib
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple

from wflib.common import WfError, find_project_root, load_json, rel_posix

SKILL_DIR = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = SKILL_DIR / "templates"
PLACEHOLDER_PREFIX = "<FILL"
MARKER_NAME = ".active-step.json"
STAGES = ("brief", "prompt", "plan", "report")
SCHEMA_V2 = "2.0"


class NoValidator(WfError):
    """``jsonschema`` is missing: nothing can be validated."""


class CannotValidate(WfError):
    """A file needed for the validation cannot be read."""


# --------------------------------------------------------------------------- validator access

_validator_module: Any = None


def validator() -> Any:
    """The ``validate_handoff`` module (imported lazily; the skill directory is put on ``sys.path``)."""
    global _validator_module
    if _validator_module is None:
        if str(SKILL_DIR) not in sys.path:
            sys.path.insert(0, str(SKILL_DIR))
        _validator_module = importlib.import_module("validate_handoff")
    return _validator_module


def jsonschema_available() -> bool:
    return validator().Draft202012Validator is not None


def validate_file(path: Any, root: Path, *, check_files: bool = False, require_approved_plan: bool = False) -> Any:
    """``validate_handoff.validate_path`` with its failures mapped to ``WfError`` subclasses."""
    module = validator()
    try:
        return module.validate_path(
            path, root, check_files=check_files, require_approved_plan=require_approved_plan
        )
    except module.Blocked as error:
        raise NoValidator(str(error)) from error
    except (OSError, ValueError, TypeError, KeyError, StopIteration) as error:
        raise CannotValidate("cannot validate %s: %s" % (path, error)) from error


def bullet_list(items: Sequence[str], limit: int = 10) -> str:
    items = list(items)
    lines = ["  - %s" % item for item in items[:limit]]
    if len(items) > limit:
        lines.append("  - ... and %d more" % (len(items) - limit))
    return "\n".join(lines)


def require_valid(
    path: Path, root: Path, what: str, *, check_files: bool = False, require_approved_plan: bool = False
) -> Any:
    """Validate ``path`` and raise ``WfError`` listing the findings; returns the validator ``Result``."""
    result = validate_file(path, root, check_files=check_files, require_approved_plan=require_approved_plan)
    if result.errors:
        raise WfError("%s does not validate:\n%s" % (what, bullet_list(result.errors)))
    return result


def emit_warnings(stream: Any, warnings: Sequence[str]) -> None:
    for warning in warnings:
        print("WARNING: %s" % warning, file=stream)


# --------------------------------------------------------------------------- paths

def resolve_root(value: Any = None) -> Path:
    if value is not None:
        root = Path(str(value)).resolve()
        if not root.is_dir():
            raise WfError("project root %s is not a directory" % value)
        return root
    return find_project_root()


def resolve_user_path(root: Path, value: Any, *, prefer_root: bool = True) -> Path:
    """Absolute path of a user-supplied file name.

    Relative names are tried below ``root`` and the current directory (in that order when ``prefer_root``);
    the first existing candidate wins, otherwise the preferred one is returned.
    """
    path = Path(str(value))
    if path.is_absolute():
        return path.resolve()
    candidates = [root / path, Path.cwd() / path] if prefer_root else [Path.cwd() / path, root / path]
    for candidate in candidates:
        if candidate.exists():
            return candidate.resolve()
    return candidates[0].resolve()


def rel_to_root(root: Path, path: Any, what: str = "path") -> str:
    """Workspace-relative path with ``/`` separators; ``WfError`` when ``path`` is outside ``root``."""
    try:
        return rel_posix(path, root)
    except ValueError:
        raise WfError("%s %s is outside the project root %s" % (what, path, root)) from None


def normalize_scope_path(root: Path, value: Any) -> str:
    """A workspace-relative file or directory prefix usable in ``scope.allowed_paths`` (no globs)."""
    raw = str(value).strip()
    if not raw:
        raise WfError("empty path")
    if Path(raw).is_absolute() or re.match(r"^[A-Za-z]:", raw):
        try:
            text = rel_posix(Path(raw), root)
        except ValueError:
            raise WfError("path %s is outside the project root %s" % (raw, root)) from None
    else:
        text = raw.replace("\\", "/")
    while text.startswith("./"):
        text = text[2:]
    text = text.rstrip("/")
    if not text or text == ".":
        raise WfError("path %r must name a file or a directory below the project root" % raw)
    if text.startswith("/") or ".." in text.split("/") or ":" in text:
        raise WfError("path %r must be relative to the project root, without '..' or ':'" % raw)
    if "*" in text or "?" in text:
        raise WfError("path %r: allowed paths are exact files or directory prefixes, not globs" % raw)
    return text


def read_doc(path: Any) -> Dict[str, Any]:
    try:
        document = load_json(path)
    except (OSError, ValueError) as error:
        raise WfError("cannot read %s: %s" % (path, error)) from error
    if not isinstance(document, dict):
        raise WfError("%s is not a JSON object" % (path,))
    return document


# --------------------------------------------------------------------------- task artifacts

_NAME_PATTERNS = (
    ("brief", re.compile(r"^brief\.r(\d+)\.json$")),
    ("prompt", re.compile(r"^prompt\.r(\d+)\.json$")),
    ("plan", re.compile(r"^plan\.r(\d+)(\.approved)?\.json$")),
    ("report", re.compile(r"^report\.(.+)\.r(\d+)\.json$")),
)


@dataclass
class Artifact:
    stage: str
    revision: int
    path: Path
    step: Optional[str] = None
    approved: bool = False


def list_artifacts(directory: Path) -> List[Artifact]:
    """Stage artifacts found directly in a task directory, ordered by stage, step, revision."""
    found: List[Artifact] = []
    if not directory.is_dir():
        return found
    for entry in directory.iterdir():
        if not entry.is_file():
            continue
        for stage, pattern in _NAME_PATTERNS:
            match = pattern.match(entry.name)
            if not match:
                continue
            if stage == "report":
                found.append(Artifact(stage, int(match.group(2)), entry, step=match.group(1)))
            elif stage == "plan":
                found.append(Artifact(stage, int(match.group(1)), entry, approved=bool(match.group(2))))
            else:
                found.append(Artifact(stage, int(match.group(1)), entry))
            break
    found.sort(key=lambda item: (STAGES.index(item.stage), item.step or "", item.revision, item.approved))
    return found


def latest_artifact(
    artifacts: Sequence[Artifact], stage: str, *, approved: Optional[bool] = None, step: Optional[str] = None
) -> Optional[Artifact]:
    candidates = [
        item for item in artifacts
        if item.stage == stage
        and (approved is None or item.approved == approved)
        and (step is None or item.step == step)
    ]
    return max(candidates, key=lambda item: (item.revision, item.approved), default=None)


def artifact_file_name(stage: str, revision: int, step: Optional[str] = None, approved: bool = False) -> str:
    if stage == "report":
        return "report.%s.r%d.json" % (step, revision)
    if stage == "plan" and approved:
        return "plan.r%d.approved.json" % revision
    return "%s.r%d.json" % (stage, revision)


# --------------------------------------------------------------------------- templates / placeholders

def load_template(stage: str) -> Dict[str, Any]:
    path = TEMPLATES_DIR / ("%s.template.json" % stage)
    if not path.is_file():
        raise WfError("template %s is missing (incomplete installation of agent-workflow)" % path.name)
    template = read_doc(path)
    if template.get("schema_version") != SCHEMA_V2 or template.get("stage") != stage:
        raise WfError("template %s is not a schema %s %s envelope" % (path.name, SCHEMA_V2, stage))
    return template


def iter_placeholders(value: Any, where: str = "$") -> Iterator[Tuple[str, str]]:
    """``(location, text)`` of every string that still starts with ``<FILL``."""
    if isinstance(value, str):
        if value.lstrip().startswith(PLACEHOLDER_PREFIX):
            yield where, value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from iter_placeholders(item, "%s.%s" % (where, key) if where != "$" else str(key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from iter_placeholders(item, "%s[%d]" % (where, index))


def step_map(plan: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {step["id"]: step for step in plan["payload"]["steps"]}


def wf_command(root: Path) -> str:
    """``python <path of wf.py>`` as it can be pasted in a shell opened at ``root``."""
    script = SKILL_DIR / "wf.py"
    try:
        shown = rel_posix(script, root)
    except ValueError:
        shown = script.as_posix()
    return "python " + ('"%s"' % shown if " " in shown else shown)
