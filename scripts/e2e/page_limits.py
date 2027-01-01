#!/usr/bin/env python3
"""End-to-end check of the limits of the page (m1-page-limits, WORKFLOW_HANDOFFS/m1-page-limits/
THINK.md decision 6).

Usage:
  page_limits.py [--timeout S] [--out FILE] -- COMMAND [ARG...]

Starts COMMAND, a debug build, with SEMOLA_E2E_PAGE_LIMITS holding the address of a local server of
this script. The build then runs src-tauri/src/gateway/page_probe.js in its page, which tries what
the page must not be able to do and logs each result.

It passes when every door is refused, Rust logged the refused navigation and download, the page is
still there at the end, and nothing reached the server. "unknown" is accepted for `html` only: a
webview without Trusted Types ignores that rule.

Each check is printed as PASS or FAIL; the exit code is 1 when any fails (3 when the app does not
start or the probe does not end in time). Standard library only.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "release"))
import smoke  # noqa: E402  (start / stop of the whole process tree)
from explorer import events, first  # noqa: E402  (the log's `name {json}` events)

DEFAULT_TIMEOUT = 60.0
VARIABLE = "SEMOLA_E2E_PAGE_LIMITS"
DOORS = [
    "eval", "html", "script", "fetch", "socket", "image", "frame", "worker", "form",
    "plugin:event|emit", "plugin:path|resolve_directory", "plugin:menu|create_default",
    "plugin:window|set_title", "plugin:webview|create_webview_window", "plugin:opener|open_path",
    "plugin:dialog|open", "window", "end",
]
# What Rust may call each of them: on Linux a download is refused as the navigation it starts with.
BY_RUST = {"download": ["download", "navigation"], "navigation": ["navigation"],
           "local navigation": ["navigation"]}


class Listener:
    """A local server that answers every request and remembers it."""

    def __init__(self) -> None:
        reached: list[str] = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                reached.append(self.path)
                self.send_response(200)
                self.end_headers()

            do_POST = do_GET

            def log_message(self, *_args) -> None:
                """Silent: what arrived is in `reached`."""

        self.reached = reached
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.address = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def refused_by_rust(seen: list[tuple[str, dict]], door: str) -> list[str]:
    """What Rust refused after the probe asked for `door` and before it went on."""
    asked = [i for i, (e, f) in enumerate(seen) if e == "page.probe" and f.get("door") == door]
    found: list[str] = []
    for event, fields in seen[asked[0] + 1:] if asked else []:
        if event == "page.probe":
            break
        if event == "page.refused":
            found.append(fields.get("what"))
    return found


def checks(seen: list[tuple[str, dict]], reached: list[str]) -> list[dict]:
    result = []
    for door in DOORS:
        found = [f for e, f in seen if e == "page.probe" and f.get("door") == door]
        answer = found[0].get("result") if len(found) == 1 else None
        ok = answer == "refused" or (door == "html" and answer == "unknown")
        result.append((f"{door} is refused", ok, json.dumps(found)))
    for door, names in BY_RUST.items():
        found = refused_by_rust(seen, door)
        ok = any(what in names for what in found)
        result.append((f"Rust refused the {door}", ok, json.dumps(found)))
    result.append(("nothing left the app", not reached, json.dumps(reached)))
    return [{"check": c, "pass": ok, "detail": d} for c, ok, d in result]


def run(command: list[str], timeout: float, base: Path) -> dict:
    data = base / "data"
    data.mkdir()
    listener = Listener()
    before = os.environ.get(VARIABLE)
    os.environ[VARIABLE] = listener.address
    try:
        proc = smoke.start([*command, "--data-dir", str(data)])
    finally:
        if before is None:
            os.environ.pop(VARIABLE, None)
        else:
            os.environ[VARIABLE] = before
    seen: list[tuple[str, dict]] = []
    try:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            seen = events(data / "logs")
            if first(seen, "page.probe", door="end"):
                break
            if proc.poll() is not None:
                raise RuntimeError(f"the program exited first, code {proc.returncode}")
            time.sleep(0.1)
    finally:
        smoke.stop(proc)
        listener.close()
    if first(seen, "page.probe") is None:
        raise RuntimeError("the probe did not run: is this a debug build?")
    return {"checks": checks(seen, listener.reached), "events": seen}


def table(result: dict) -> str:
    lines = [
        f"{'PASS' if c['pass'] else 'FAIL'}  {c['check']}  ({c['detail']})" for c in result["checks"]
    ]
    failed = sum(1 for c in result["checks"] if not c["pass"])
    lines.append(f"page limits e2e: {len(result['checks']) - failed} passed, {failed} failed")
    return "\n".join(lines).encode("ascii", "backslashreplace").decode("ascii")


def parse(argv: list[str]) -> dict | None:
    if "--" not in argv:
        return None
    i = argv.index("--")
    options, command = argv[1:i], argv[i + 1:]
    a: dict = {"timeout": DEFAULT_TIMEOUT, "out": None, "command": command}
    if not command or len(options) % 2:
        return None
    for name, value in zip(options[::2], options[1::2]):
        if name == "--out":
            a["out"] = Path(value)
        elif name == "--timeout":
            try:
                a["timeout"] = float(value)
            except ValueError:
                return None
        else:
            return None
    return a


def main(argv: list[str]) -> int:
    a = parse(argv)
    if a is None:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        with tempfile.TemporaryDirectory(prefix="semola-e2e-") as tmp:
            result = run(a["command"], a["timeout"], Path(tmp))
    except RuntimeError as e:
        print(f"page limits e2e FAIL: {e}")
        return 3
    print(table(result))
    if a["out"]:
        a["out"].write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return 0 if all(c["pass"] for c in result["checks"]) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
