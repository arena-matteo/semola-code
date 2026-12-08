#!/usr/bin/env python3
"""agent-workflow command line. Standard library only; ``validate`` additionally needs jsonschema.

    python wf.py --help          list the commands
    python wf.py <command> -h    help of one command

Exit codes: 0 ok, 1 findings / verification failed, 2 blocked or usage error.
"""
from __future__ import annotations

import argparse
import importlib
import sys
from pathlib import Path
from typing import List, Optional, Tuple

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from wflib.common import EXIT_BLOCKED, WfError  # noqa: E402

# Modules that register commands (each exposes ``register(subparsers)``).
COMMAND_MODULES = (
    "wflib.cmd_core",   # version, validate
    "wflib.selftest",   # selftest
    "wflib.scaffold",   # new, approve, migrate, replan
    "wflib.runner",     # step, report, check, run-suite
    "wflib.status",     # status, next
    "wflib.install",    # adopt, upgrade, rollback, uninstall, detect, doctor, adopt-task, manifest
    "wflib.hooks_cmd",  # hooks, render-agents
)


def _utf8_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (ValueError, OSError):
                pass


def build_parser() -> Tuple[argparse.ArgumentParser, List[Tuple[str, Exception]]]:
    parser = argparse.ArgumentParser(prog="wf", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    subparsers = parser.add_subparsers(dest="command", metavar="<command>")
    problems: List[Tuple[str, Exception]] = []
    for name in COMMAND_MODULES:
        try:
            module = importlib.import_module(name)
        except ModuleNotFoundError as error:
            if error.name == name:
                continue  # this build does not ship the module
            problems.append((name, error))
            continue
        except Exception as error:  # a broken module must not take the whole CLI down
            problems.append((name, error))
            continue
        module.register(subparsers)
    return parser, problems


def main(argv: Optional[List[str]] = None) -> int:
    _utf8_streams()
    parser, problems = build_parser()
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["validate"]:
        # Everything after "validate" belongs to validate_handoff.py; argparse.REMAINDER would reject a leading
        # option such as --strict or -h.
        args = parser.parse_args(["validate"])
        args.rest = argv[1:]
    else:
        args = parser.parse_args(argv)
    for name, error in problems:
        print(f"WARNING: command module {name} is unavailable: {type(error).__name__}: {error}", file=sys.stderr)
    func = getattr(args, "func", None)
    if func is None:
        parser.print_help()
        return EXIT_BLOCKED
    try:
        return int(func(args) or 0)
    except WfError as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        return EXIT_BLOCKED
    except KeyboardInterrupt:
        print("interrupted", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
