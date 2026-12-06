#!/usr/bin/env python3
"""Validate the workflow handoffs added or modified between two commits (CI job `handoffs`).

Usage: validate_changed_handoffs.py BASE HEAD

A handoff is a JSON object with `handoff_id` and `stage` under WORKFLOW_HANDOFFS/. Other
JSON there (change-assurance records, rehash maps, run records) is skipped and named.
skills/agent-workflow/handoff.example.json is always validated. Older records that fail are
not re-checked: only the files changed in BASE...HEAD are.

BASE may be empty or all zeros (a new branch, a manual run): the parent of HEAD is used, or
no range at all for a root commit.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HANDOFF_DIR = "WORKFLOW_HANDOFFS/"
EXAMPLE = "skills/agent-workflow/handoff.example.json"
VALIDATOR = "skills/agent-workflow/validate_handoff.py"


def git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], check=True, capture_output=True, text=True
    ).stdout


def resolve_base(base: str, head: str) -> str | None:
    """The commit to diff from, or None when HEAD has no parent."""
    if base and set(base) != {"0"}:
        return base
    try:
        return git("rev-parse", "--verify", "--quiet", f"{head}^").strip() or None
    except subprocess.CalledProcessError:
        return None


def changed_json(base: str | None, head: str) -> list[str]:
    """Added, modified or renamed JSON files under WORKFLOW_HANDOFFS/ in BASE...HEAD."""
    if base is None:
        out = git("ls-tree", "-r", "--name-only", "-z", head, "--", HANDOFF_DIR)
    else:
        out = git(
            "diff", "--name-only", "--diff-filter=AMR", "-z", f"{base}...{head}",
            "--", HANDOFF_DIR,
        )
    return sorted(p for p in out.split("\0") if p.endswith(".json"))


def is_handoff(path: Path) -> bool:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # Unreadable or invalid JSON: let the validator report it.
        return True
    return isinstance(data, dict) and "handoff_id" in data and "stage" in data


def select(paths: list[str], root: Path) -> tuple[list[str], list[str]]:
    """(handoffs to validate, skipped non-handoff files)."""
    handoffs, skipped = [], []
    for p in paths:
        (handoffs if is_handoff(root / p) else skipped).append(p)
    return handoffs, skipped


def validate(path: str) -> bool:
    result = subprocess.run(
        [sys.executable, VALIDATOR, path, "--check-files"], capture_output=True, text=True
    )
    status = "PASS" if result.returncode == 0 else "FAIL"
    print(f"{status} {path}")
    if result.returncode != 0:
        print("  " + (result.stdout + result.stderr).strip().replace("\n", "\n  "))
    return result.returncode == 0


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    head = argv[2] or "HEAD"
    base = resolve_base(argv[1], head)
    print(f"range: {base or '(root)'}...{head}")
    handoffs, skipped = select(changed_json(base, head), Path.cwd())
    for p in skipped:
        print(f"skip (not a handoff) {p}")
    ok = all([validate(p) for p in [EXAMPLE, *handoffs]])
    print(f"{len(handoffs)} changed handoff(s) validated, {len(skipped)} skipped: "
          f"{'all PASS' if ok else 'FAILURES'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
