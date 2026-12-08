"""``wf detect``: read-only report on what is installed in a project (never writes anything)."""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

from wflib.common import WfError
from wflib.discovery import discover
from wflib.inst_fs import dest_path
from wflib.inst_model import DetectReport, artifacts_summary, coerce_options
from wflib.inst_plan import plan_upgrade
from wflib.inst_scan import scan_artifacts
from wflib.inst_state import Source, check_target, detect_legacy, hinted_layout, load_source, load_state, normalized_sha, state_layout
from wflib.layout import GITHUB, Layout


def _state_counts(root: Path, state: Dict[str, Any]) -> Dict[str, int]:
    counts = {"managed": len(state["files"]), "pristine": 0, "modified": 0, "missing": 0}
    for rel, record in state["files"].items():
        path = dest_path(root, rel)
        if not path.is_file():
            counts["missing"] += 1
        elif normalized_sha(path.read_bytes()) == record["sha256"]:
            counts["pristine"] += 1
        else:
            counts["modified"] += 1
    return counts


def detect(target: Any, source: Any = None, options: Any = None) -> DetectReport:
    """What is installed in ``target`` (current state file, or a legacy install) and what to do about it.

    ``options`` may carry ``layout`` and/or the custom location options: they tell the legacy probe where to look.
    """
    root = Path(target).resolve()
    if not root.is_dir():
        raise WfError("target folder not found: %s" % target)
    src: Source = source if isinstance(source, Source) else load_source(source)
    check_target(src, root)
    notes = []
    state: Optional[Dict[str, Any]] = None
    try:
        state = load_state(root)
    except WfError as error:
        notes.append("install state is unusable: %s" % error)
    legacy = None
    layout: Layout = GITHUB
    counts: Dict[str, int] = {}
    if state is not None:
        layout = state_layout(state)
        counts = _state_counts(root, state)
    else:
        legacy = detect_legacy(root, src, layout_hint=hinted_layout(root, src, coerce_options(options)))
        if legacy["found"]:
            layout = Layout.from_dict(legacy["layout"])
            counts = {key: legacy[key] for key in ("total", "pristine", "modified", "missing")}
            for warning in legacy.get("warnings", []):
                notes.append(warning)
    artifacts = artifacts_summary(scan_artifacts(root))
    discovery = discover(root)
    if state is not None:
        try:
            plan = plan_upgrade(src, root, None)
            pending = [item for item in plan.actions if item.action not in ("noop", "keep", "keep-obsolete", "context-skip", "keep-modified")]
            recommendation = "upgrade" if pending else "up-to-date"
        except WfError as error:
            notes.append("cannot compare with the template: %s" % error)
            recommendation = "upgrade" if state.get("method_version") != src.version else "up-to-date"
    elif legacy is not None and legacy["found"]:
        recommendation = "upgrade"
    elif notes:
        recommendation = "repair"
    else:
        recommendation = "adopt"
    notes.extend(item for item in discovery.get("warnings", []) if item not in notes)
    return DetectReport(
        target=str(root), source_version=src.version, layout=layout.to_dict(), layout_name=layout.name,
        installed=state is not None, method_version=(state or {}).get("method_version"), legacy=legacy, files=counts,
        artifacts=artifacts, discovery=discovery, recommendation=recommendation, notes=notes,
    )
