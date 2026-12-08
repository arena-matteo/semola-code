"""Core commands: ``version`` and ``validate``."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Optional

from wflib.common import STATE_DIR, find_project_root

_SKILL_DIR = Path(__file__).resolve().parent.parent


def template_root() -> Optional[Path]:
    """Directory holding ``VERSION`` and ``MANIFEST.json`` above this file (the template checkout), if any."""
    for parent in [_SKILL_DIR] + list(_SKILL_DIR.parents):
        if (parent / "VERSION").is_file() and (parent / "MANIFEST.json").is_file() and (parent / "skills").is_dir():
            return parent
    return None


def method_version() -> str:
    root = template_root()
    if root is not None:
        return (root / "VERSION").read_text(encoding="utf-8-sig").strip()
    # An installed copy: the install state sits in the project that holds this skill (or in the current project).
    for start in (_SKILL_DIR, Path.cwd()):
        state = find_project_root(start) / STATE_DIR / "install.json"
        if state.is_file():
            try:
                return str(json.loads(state.read_text(encoding="utf-8-sig")).get("method_version", "unknown"))
            except (OSError, ValueError):
                continue
    return "unknown"


def run_version(args: argparse.Namespace) -> int:
    print(f"agent-workflow {method_version()}")
    return 0


def run_validate(args: argparse.Namespace) -> int:
    import validate_handoff  # imported lazily: needs the skill directory on sys.path (wf.py adds it)

    return validate_handoff.main(list(args.rest))


def register(subparsers) -> None:
    parser = subparsers.add_parser("version", help="print the method version")
    parser.set_defaults(func=run_version)
    parser = subparsers.add_parser(
        "validate",
        help="validate a handoff file (same options as validate_handoff.py)",
        add_help=False,
    )
    parser.add_argument("rest", nargs=argparse.REMAINDER)
    parser.set_defaults(func=run_validate)
