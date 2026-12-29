#!/usr/bin/env python3
"""Check that the files a pull request merges are the files its review read (CI job `reviewed-files`).

Usage: check_reviewed_files.py BASE

BASE is the branch to merge into. Every file that differs between BASE and the checked-out commit,
except the task records, must have the digest recorded by the last review round that names it, among
the rounds that this change adds: those merged earlier read earlier work. If the change adds rounds to
more than one review folder, those that name the file must agree. In CI the checked-out commit is the
result of the merge, so a file that git joined from two versions counts as changed after its review.
A changed text file that holds a carriage return is refused, because the digest does not show it.

By hand, right before a merge: git fetch origin && check_reviewed_files.py origin/env/dev

Exit codes: 0 every file is as reviewed, 1 some are not, 2 nothing can be judged (BASE is not part of
the checked-out commit, uncommitted files, a round that cannot be read).

Not noticed: a change of the mode of a reviewed file, a later change to a file that the review
excluded, a carriage return replaced by a line feed after the review, a merged round that is moved and
edited, and a change that weakens the check itself: this script, its job in ci.yml,
skills/independent-review/check_review.py or skills/agent-workflow/wflib.
It does not judge the findings: check_review.py does.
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
CARRIAGE = "it holds carriage returns, which the digest of a review does not tell from line feeds"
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
    fields = git(root, "diff-tree", "-r", "-z", "--no-renames", "--ignore-submodules=none", "--name-status", base, "HEAD").split("\0")
    return dict(zip(fields[1::2], fields[0::2]))


def is_record(path: str) -> bool:
    return path.startswith(cr.WORKFLOW_DIR + "/")


def record_blobs(root: Path, commit: str) -> dict[str, str]:
    """The task records of a commit, each with the id of its content."""
    entries = git(root, "ls-tree", "-r", "-z", commit, "--", cr.WORKFLOW_DIR + "/").split("\0")
    split = [entry.split("\t", 1) for entry in entries if entry]
    return {path: head.split(" ")[2] for head, path in split}


def rounds_of_change(root: Path, base: str, changed: dict[str, str]) -> tuple[dict[str, list[dict]], dict[str, str], list[str]]:
    """What the rounds added by this change say: files read, files excluded with the reason, and the folders used."""
    merged = set(record_blobs(root, base).values())  # a round moved or copied from there is not a new one
    added = {
        root / path
        for path, blob in record_blobs(root, "HEAD").items()
        if changed.get(path) == "A" and ROUND.fullmatch(Path(path).name) and blob not in merged
    }
    touched = {path.parent for path in added}
    read: dict[str, list[dict]] = {}
    excluded: dict[str, str] = {}
    used: list[str] = []
    records_dir = root / cr.WORKFLOW_DIR
    names = {folder.relative_to(records_dir).parts[0] for folder in touched if folder != records_dir}
    for task in sorted(records_dir / name for name in names):
        folders, unreadable = cr.review_folders(task)
        if unreadable:
            raise cr.Blocked("; ".join(unreadable))
        replaced = cr.replaced_folders(task, folders)
        for folder in folders:
            if folder not in touched or folder in replaced:
                continue
            records = cr.load_rounds(folder, task.name)  # all of them, so that a lost round is noticed
            files, left_out = cr.replay([r for r in records if folder / f"review.r{r['round']}.json" in added])
            where = folder.relative_to(root).as_posix()
            for path, item in files.items():
                read.setdefault(path, []).append({**item, "folder": where})
            excluded.update(left_out)
            used.append(where)
    return read, excluded, used


def problem(items: list[dict], digest: str | None) -> str | None:
    """Why the file was not reviewed in this form, or None when every review that names it read it so."""
    if not items:
        return NO_ROUND
    others = [item["folder"] for item in items if item["sha256"] != digest]
    if others:
        return "not the form read by the last round of " + ", ".join(others)
    return None if any(item.get("reviewed", True) for item in items) else NOT_READ


def hidden_line_endings(root: Path, path: str) -> bool:
    """Whether the committed text holds a CR: cr.digest folds it, so a change of it alone would not show."""
    data = subprocess.run(["git", "cat-file", "blob", "HEAD:" + path], cwd=root, capture_output=True, check=True).stdout
    return b"\0" not in data[:8192] and b"\r" in data


def describe(digest: str | None) -> str:
    if digest == cr.FOLDER:
        return "a folder has no digest: list it in excluded with a reason"
    return f"sha256 now: {digest or 'null, deleted'}"


def check(root: Path, base: str) -> int:
    commit = require_base(root, base)
    require_clean(root)
    changed = changed_paths(root, commit)
    work = sorted(path for path in changed if not is_record(path))
    read, excluded, used = rounds_of_change(root, commit, changed)
    print(f"{len(work)} changed file(s) outside the task records; reviews: {', '.join(used) or 'none'}")
    problems = 0
    for path in work:
        digest = None if changed[path] == "D" else cr.digest(root, path)
        if path in excluded and path not in read:
            print(f"NOTE {path}: excluded by the review ({excluded[path]})")
            continue
        why = problem(read.get(path, []), digest)
        if not why and digest is not None and hidden_line_endings(root, path):
            why = CARRIAGE + "; use line feeds and review it again, or list it in excluded with a reason"
        if why:
            problems += 1
            print(f"FAIL {path}: {why} ({describe(digest)})")
    if problems:
        print(
            f"{problems} file(s) cannot be merged as they are. If the target branch moved, merge it into the branch first; "
            "then review them and record, in the review folder of the task (in each one named above, if any), a new round "
            "that names them with their sha256 (by hand those that `check_review.py start` does not list), or let the owner declare "
            "the folder replaced (skills/independent-review/SKILL.md, Procedure and Promotion gate)."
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
