"""Active-step marker, baseline snapshot and changed-path computation (``wf step``)."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from wflib.common import (
    STATE_DIR,
    WORKFLOW_DIR,
    WfError,
    dump_json,
    git_available,
    in_scope,
    load_json,
    remove_file,
    run_git,
    sha256_file,
    task_dir,
)
from wflib.scf_common import MARKER_NAME

MAX_FILES = 20000
MARKER_KEYS = ("schema", "task_id", "plan_path", "plan_sha256", "step_id", "allowed_paths", "started_at", "baseline")
# Transient files written by the tooling itself while a step runs (the stop guard's counters): never a change of the step.
BOOKKEEPING_FILES = ("%s/hook-state.json" % STATE_DIR,)


def marker_file(root: Path, slug: str) -> Path:
    return task_dir(root, slug) / MARKER_NAME


def read_marker(root: Any, slug: str) -> Optional[Dict[str, Any]]:
    """The active-step marker of ``slug`` or ``None``; a corrupt marker raises ``WfError``."""
    path = marker_file(Path(root), slug)
    if not path.is_file():
        return None
    try:
        marker = load_json(path)
    except (OSError, ValueError) as error:
        raise WfError("corrupt active-step marker %s: %s" % (path, error)) from error
    if (
        not isinstance(marker, dict)
        or any(key not in marker for key in MARKER_KEYS)
        or not isinstance(marker["baseline"], dict)
        or not isinstance(marker["allowed_paths"], list)
    ):
        raise WfError("corrupt active-step marker %s (inspect it, then remove it or run `wf step finish`)" % path)
    return marker


def write_marker(root: Path, marker: Dict[str, Any]) -> Path:
    path = marker_file(root, marker["task_id"])
    dump_json(path, marker)
    return path


def delete_marker(root: Path, slug: str) -> None:
    try:
        remove_file(marker_file(root, slug))
    except FileNotFoundError:
        pass


def _hash_state(root: Path, names: Iterable[str]) -> Dict[str, str]:
    state: Dict[str, str] = {}
    for name in names:
        target = root / name
        state[name] = sha256_file(target) if target.is_file() else ""
    return state


def git_state(root: Path) -> Optional[Dict[str, str]]:
    """Dirty files of a git work tree (modified, untracked, deleted, staged) mapped to sha256 (``""`` = missing).

    ``None`` when ``root`` is not inside a git work tree. The staged paths (``git diff --cached``) keep a change
    visible after ``git add``, ``git rm`` or ``git mv`` during a step.
    """
    if not git_available(root):
        return None
    names = set()
    for arguments in (("ls-files", "-m", "-o", "--exclude-standard", "-z"), ("ls-files", "-d", "-z")):
        result = run_git(root, *arguments, timeout=120)
        if result is None or result[0] != 0:
            raise WfError("`git %s` failed in %s" % (" ".join(arguments), root))
        names.update(item for item in result[1].split("\0") if item)
    staged = run_git(root, "diff", "--cached", "--name-only", "--relative", "--no-renames", "-z", timeout=120)
    if staged is not None and staged[0] == 0:
        names.update(item for item in staged[1].split("\0") if item)
    if len(names) > MAX_FILES:
        raise WfError(
            "%d modified or untracked files exceed the snapshot limit of %d; commit, stash or ignore them first"
            % (len(names), MAX_FILES)
        )
    return _hash_state(root, sorted(names))


def tree_state(root: Path, allowed_paths: Iterable[str]) -> Dict[str, str]:
    """sha256 of every file under ``allowed_paths`` (the fallback for a project without git)."""
    names = set()
    for allowed in allowed_paths:
        target = root / allowed
        if target.is_file():
            names.add(allowed)
        elif target.is_dir():
            for current, directories, files in os.walk(str(target)):
                directories.sort()
                for name in files:
                    names.add((Path(current) / name).relative_to(root).as_posix())
                if len(names) > MAX_FILES:
                    raise WfError(
                        "more than %d files below the step paths; use a git repository so that only the changes "
                        "are snapshotted" % MAX_FILES
                    )
    return _hash_state(root, sorted(names))


def capture_baseline(root: Path, allowed_paths: Iterable[str]) -> Dict[str, Any]:
    state = git_state(root)
    if state is not None:
        return {"git": True, "files": state}
    return {"git": False, "files": tree_state(root, allowed_paths)}


def compute_changed_paths(root: Any, marker: Dict[str, Any]) -> List[str]:
    """Paths whose content differs from the baseline (changed, created or removed since the step started).

    Files inside the task directory are bookkeeping and excluded unless a step path covers them.
    """
    root = Path(root).resolve()
    baseline = marker["baseline"]
    before: Dict[str, str] = baseline.get("files") or {}
    if baseline.get("git"):
        after = git_state(root)
        if after is None:
            raise WfError("the baseline was taken in a git work tree, but git is not available now")
    else:
        after = tree_state(root, marker["allowed_paths"])
    prefix = "%s/%s/" % (WORKFLOW_DIR, marker["task_id"])
    changed = []
    for name in sorted(set(before) | set(after)):
        if before.get(name) == after.get(name):
            continue
        if name == prefix + MARKER_NAME:
            continue
        if name.startswith(prefix) and not in_scope(name, marker["allowed_paths"]):
            continue
        if name in BOOKKEEPING_FILES and not in_scope(name, marker["allowed_paths"]):
            continue
        changed.append(name)
    return changed
