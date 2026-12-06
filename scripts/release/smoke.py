#!/usr/bin/env python3
"""Launch smoke test for a packaged build (m0-portable-packaging, THINK decision 3).

Usage: smoke.py [--timeout SECONDS] -- COMMAND [ARG...]

Starts COMMAND with `--data-dir <temporary folder>` appended, waits until the activity log in
<temporary folder>/logs/ holds both `app.start` (Rust setup ran) and `ui.ready` (the web view
loaded the front end and reached the backend), then stops the program. Exit 0 when both events
were seen, 1 on timeout or when the program exits first. The log lines found are printed; the
log is already redacted by the app.
Standard library only.
"""

from __future__ import annotations

import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

EVENTS = ("app.start", "ui.ready")


def found_events(log_dir: Path, events: tuple[str, ...] = EVENTS) -> dict[str, str]:
    """First log line per event name, from every *.log in log_dir (missing folder: none)."""
    seen: dict[str, str] = {}
    if not log_dir.is_dir():
        return seen
    for log in sorted(log_dir.glob("*.log")):
        for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
            for e in events:
                if e not in seen and re.search(rf"(^|\s){re.escape(e)}(\s|$)", line):
                    seen[e] = line
    return seen


def start(command: list[str]) -> subprocess.Popen:
    """Start the program as the leader of its own process tree, so stop() reaches every child
    (an AppImage, for one, runs the app as a child of its runtime)."""
    if os.name == "nt":
        return subprocess.Popen(command, creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    return subprocess.Popen(command, start_new_session=True)


def stop(proc: subprocess.Popen) -> None:
    """Stop the whole process tree, gently first."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        for sig in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(proc.pid, sig)
            except ProcessLookupError:
                break
            try:
                proc.wait(timeout=10)
                # The leader is gone; give children a moment, then make sure.
                time.sleep(0.5)
            except subprocess.TimeoutExpired:
                continue
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=10)


def smoke(command: list[str], timeout: float, poll: float = 0.5) -> int:
    with tempfile.TemporaryDirectory(prefix="semola-smoke-") as tmp:
        data = Path(tmp) / "data"
        proc = start([*command, "--data-dir", str(data)])
        deadline = time.monotonic() + timeout
        seen: dict[str, str] = {}
        exit_code = None
        try:
            while time.monotonic() < deadline:
                seen = found_events(data / "logs")
                if len(seen) == len(EVENTS):
                    break
                exit_code = proc.poll()
                if exit_code is not None:
                    seen = found_events(data / "logs")
                    break
                time.sleep(poll)
        finally:
            stop(proc)
        for e in EVENTS:
            print(f"{e}: {seen.get(e, 'MISSING')}")
        if len(seen) == len(EVENTS):
            print("smoke PASS")
            return 0
        if exit_code is not None:
            print(f"smoke FAIL: the program exited first, code {exit_code}")
        else:
            print(f"smoke FAIL: timeout after {timeout:.0f} s")
        return 1


def main(argv: list[str]) -> int:
    args = argv[1:]
    timeout = 60.0
    if args[:1] == ["--timeout"] and len(args) > 1:
        timeout, args = float(args[1]), args[2:]
    if args[:1] != ["--"] or len(args) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    return smoke(args[1:], timeout)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
