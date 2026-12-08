"""Read-only scan of the in-flight artifacts below ``WORKFLOW_HANDOFFS`` (never modifies anything there)."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, List, Optional

from wflib.common import WORKFLOW_DIR
from wflib.inst_fs import is_link_like
from wflib.inst_model import ArtifactInfo

SKILL_DIR = Path(__file__).resolve().parent.parent
MAX_ARTIFACT_BYTES = 5 * 1024 * 1024


def _load_validator() -> Any:
    if str(SKILL_DIR) not in sys.path:
        sys.path.insert(0, str(SKILL_DIR))
    import validate_handoff  # noqa: WPS433 (needs the skill folder on sys.path)

    return validate_handoff


def _looks_like_envelope(document: Any) -> bool:
    return isinstance(document, dict) and "schema_version" in document and "stage" in document


def scan_artifacts(target: Any) -> List[ArtifactInfo]:
    """Envelope files below ``WORKFLOW_HANDOFFS`` with their validation verdict (``valid`` is ``None`` when unchecked)."""
    root = Path(target).resolve()
    base = root / WORKFLOW_DIR
    if not base.is_dir() or is_link_like(base):
        return []
    validator: Optional[Any] = None
    validator_problem = ""
    try:
        validator = _load_validator()
    except Exception as error:  # a broken validator must not hide the artifacts
        validator_problem = "validator unavailable: %s: %s" % (type(error).__name__, error)
    results: List[ArtifactInfo] = []
    for current, dirnames, filenames in os.walk(str(base), followlinks=False):
        dirnames[:] = sorted(name for name in dirnames if not is_link_like(os.path.join(current, name)))
        for filename in sorted(filenames):
            if not filename.lower().endswith(".json"):
                continue
            path = Path(current) / filename
            if is_link_like(path):
                continue
            try:
                if path.stat().st_size > MAX_ARTIFACT_BYTES:
                    continue
                text = path.read_bytes().decode("utf-8-sig")
            except (OSError, UnicodeDecodeError):
                continue
            rel = path.relative_to(root).as_posix()
            try:
                document = json.loads(text)
            except ValueError as error:
                if '"schema_version"' in text and '"stage"' in text:
                    results.append(ArtifactInfo(rel, None, None, False, ["not valid JSON: %s" % error]))
                continue
            if not _looks_like_envelope(document):
                continue
            info = ArtifactInfo(rel, _text_or_none(document.get("schema_version")), _text_or_none(document.get("stage")), None)
            if validator is None:
                info.warnings.append(validator_problem)
            else:
                _validate_into(info, validator, path, root)
            results.append(info)
    return results


def _text_or_none(value: Any) -> Optional[str]:
    return value if isinstance(value, str) else (None if value is None else str(value))


def _validate_into(info: ArtifactInfo, validator: Any, path: Path, root: Path) -> None:
    try:
        result = validator.validate_path(path, root)
    except validator.Blocked as error:
        info.warnings.append(str(error))
        return
    except (OSError, ValueError, TypeError) as error:
        info.valid = False
        info.errors.append("unreadable envelope: %s" % error)
        return
    except Exception as error:  # a validator crash on a legacy document is a finding, not a verdict
        info.valid = False
        info.errors.append("validator error: %s: %s" % (type(error).__name__, error))
        return
    info.valid = not result.errors
    info.errors.extend(str(item) for item in result.errors)
    info.warnings.extend(str(item) for item in result.warnings)
