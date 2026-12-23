#!/usr/bin/env python3
"""Check that the files a pull request merges are the files its review read (CI job `reviewed-files`).

Usage: check_reviewed_files.py BASE

BASE is the branch to merge into. Every file that differs between BASE and the checked-out commit,
except the task records, must have the digest recorded by the last review round that names it, in a
review folder where this change adds or modifies a round. In CI the checked-out commit is the result
of the merge, so a file that git joined from two versions counts as changed after its review.

By hand, right before a merge: git fetch origin && check_reviewed_files.py origin/env/dev

Exit codes: 0 every file is as reviewed, 1 some are not, 2 nothing can be judged (BASE is not part of
the checked-out commit, uncommitted files, a round that cannot be read).

It does not judge the findings: skills/independent-review/check_review.py does.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "skills" / "independent-review"))
import check_review as cr  # noqa: E402

ROUND = re.compile(r"review\.r.*\.json")
STEP_MARKER = ".active-step.json"  # of the workflow, never committed

NO_ROUND = "in no review round"
CHANGED = "changed after its last review"
NOT_READ = "not reviewed in its last form"


def git(root: Path, *args: str) -> str:
    result = subprocess.run(["git", *args], cwd=root, capture_output=True)
    if result.returncode != 0:
        detail = os.fsdecode(result.stderr).strip()
        raise cr.Blocked(f"git {args[0]} failed: {detail}")
    return os.fsdecode(result.stdout)


def require_base(root: Path, base: str) -> str:
    """The commit of BASE, which must be part of the checked-out one: otherwise this is not what gets merged."""
    commit = git(root, "rev-parse", "--verify", "--end-of-options", base + "^{commit}").strip()
    result = subprocess.run(
        ["git", "merge-base", "--is-ancestor", commit, "HEAD"], cwd=root, capture_output=True
    )
    if result.returncode != 0:
        raise cr.Blocked(f"{base} is not part of the checked-out commit: merge it into the branch first")
    return commit


def require_clean(root: Path) -> None:
    """The files are read from the folder: they must be those of the commit."""
    entries = git(root, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all").split("\0")
    dirty = [entry[3:] for entry in entries if entry and Path(entry[3:]).name != STEP_MARKER]
    if dirty:
        raise cr.Blocked("uncommitted files: " + ", ".join(dirty))


def changed_paths(root: Path, base: str) -> dict[str, str]:
    """Each path that differs between BASE and HEAD, with its git status; a rename is a D and an A."""
    fields = git(root, "diff-tree", "-r", "-z", "--no-renames", "--name-status", base, "HEAD").split("\0")
    return dict(zip(fields[1::2], fields[0::2]))


def rounds_of_change(root: Path, changed: dict[str, str]) -> tuple[dict[str, list[dict]], dict[str, str], list[str]]:
    """What the reviews of this change say: files read, files excluded with the reason, and the folders used."""
    touched = {
        (root / path).parent
        for path, status in changed.items()
        if path.startswith(cr.WORKFLOW_DIR + "/") and status != "D" and ROUND.fullmatch(Path(path).name)
    }
    read: dict[str, list[dict]] = {}
    excluded: dict[str, str] = {}
    used: list[str] = []
    base = root / cr.WORKFLOW_DIR
    for task in sorted({base / folder.relative_to(base).parts[0] for folder in touched if folder != base}):
        folders, unreadable = cr.review_folders(task)
        if unreadable:
            raise cr.Blocked("; ".join(unreadable))
        replaced = cr.replaced_folders(task, folders)
        for folder in folders:
            if folder not in touched or folder in replaced:
                continue
            files, left_out = cr.replay(cr.load_rounds(folder, task.name))
            for path, item in files.items():
                read.setdefault(path, []).append(item)
            excluded.update(left_out)
            used.append(folder.relative_to(root).as_posix())
    return read, excluded, used


def problem(items: list[dict], digest: str | None) -> str | None:
    """Why no review read the file in this form, or None when one did."""
    same = [item for item in items if item["sha256"] == digest]
    if any(item.get("reviewed", True) for item in same):
        return None
    if same:
        return NOT_READ
    return CHANGED if items else NO_ROUND


def check(root: Path, base: str) -> int:
    commit = require_base(root, base)
    require_clean(root)
    changed = changed_paths(root, commit)
    work = cr.own_work(changed)
    read, excluded, used = rounds_of_change(root, changed)
    print(f"{len(work)} changed file(s) outside the task records; reviews: {', '.join(used) or 'none'}")
    problems = 0
    for path in work:
        digest = None if changed[path] == "D" else cr.digest(root, path)
        if path in excluded and path not in read:
            print(f"NOTE {path}: excluded by the review ({excluded[path]})")
            continue
        why = problem(read.get(path, []), digest)
        if why:
            problems += 1
            print(f"FAIL {path}: {why} (sha256 now: {digest or 'null, deleted'})")
    if problems:
        print(
            f"{problems} file(s) would be merged in a form that no review read. Review them and record a new round "
            "that names them with this sha256 (skills/independent-review/SKILL.md, Procedure)."
        )
        return 1
    print("Every file is as reviewed.")
    return 0


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    if len(argv) != 2 or not argv[1]:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        root = Path(git(Path.cwd(), "rev-parse", "--show-toplevel").rstrip("\n")).resolve()
        return check(root, argv[1])
    except cr.INPUT_ERRORS as error:
        print(f"BLOCKED: {cr.explain(error)}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
