#!/usr/bin/env python3
"""Terminal end-to-end check (m1-terminal-panel, WORKFLOW_HANDOFFS/m1-terminal-panel/THINK.md
decision 4).

Usage:
  terminal.py (--keys | --input) [--timeout S] [--out FILE] [--keep DIR] -- COMMAND [ARG...]

Makes a workspace folder `root/` and a data folder whose settings.json turns on the full log
(log.captureContent), then starts `COMMAND --data-dir DATA root`, a debug build, and types the
line `echo e2e"-term-"ok` into its terminal:

  --keys   (Linux under Xvfb) once the workbench is ready, xdotool focuses the window, presses
           Ctrl+` (Toggle Terminal) and, once the shell has printed something, types the line and
           Enter, as a user would;
  --input  (every system) SEMOLA_E2E_TERMINAL_INPUT holds the line and Enter: the debug build
           shows the terminal at start and types it once the shell has printed something.

It passes when the activity log has `terminal.spawn` with `cwd: "root"` and the terminal's log
(logs/terminal/*.log) has the shell's answer `e2e-term-ok` among its OUT lines (the typed line,
with its quotes, does not match; the marker leaves out the word semola, which the log may redact
as a user name). --input also wants `terminal.testInput`, --keys the Toggle Terminal command.

Each check is printed as PASS or FAIL; the exit code is 1 when any fails (3 when the app does not
start or log in time, or xdotool is missing). When a check fails, the app's last events and the
last lines of the terminal's log follow, with escape sequences visible. With --out
the checks and the events are written as JSON. Standard library only.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "release"))
import smoke  # noqa: E402  (start / stop of the whole process tree)
from explorer import events, first  # noqa: E402  (the log's `name {json}` events)

DEFAULT_TIMEOUT = 90.0
LINE = 'echo e2e"-term-"ok'
MARKER = "e2e-term-ok"
INPUT_VARIABLE = "SEMOLA_E2E_TERMINAL_INPUT"
TOGGLE = "workbench.action.terminal.toggleTerminal"
OUT = re.compile(r" OUT (\".*\")\s*$")
LAST = 40  # how many events and log lines a failure shows
ANSI = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")


def note(message: str) -> None:
    print(f"e2e: {message}", file=sys.stderr, flush=True)


def build_fixture(base: Path) -> dict:
    """The workspace folder and a data folder with the full log on."""
    root, data = base / "root", base / "data"
    root.mkdir(parents=True)
    (root / "a.txt").write_text("alpha\n", encoding="utf-8")
    data.mkdir(parents=True)
    (data / "settings.json").write_text(
        json.dumps({"log.captureContent": True}, indent=2) + "\n", encoding="utf-8"
    )
    return {"root": root, "data": data}


def terminal_output(data: Path) -> str:
    """Everything the terminals showed (their OUT lines), escape sequences and line ends left
    out, so a marker split by the screen's drawing still reads whole."""
    parts: list[str] = []
    folder = data / "logs" / "terminal"
    if not folder.is_dir():
        return ""
    for log in sorted(folder.glob("*.log")):
        for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
            m = OUT.search(line)
            if not m:
                continue
            try:
                text = json.loads(m.group(1))
            except ValueError:
                continue
            if isinstance(text, str):
                parts.append(text)
    return re.sub(r"[\r\n]", "", ANSI.sub("", "".join(parts)))


def xdotool(*args: str) -> None:
    """Runs xdotool; a failure is reported, not raised (the checks then fail)."""
    done = subprocess.run(["xdotool", *args], capture_output=True, text=True, timeout=30)
    if done.returncode != 0:
        note(f"xdotool {' '.join(args)}: {done.stderr.strip() or done.returncode}")


def focus_window(pid: int) -> None:
    """Focuses the app's window (Xvfb has no window manager to activate it)."""
    found = subprocess.run(
        ["xdotool", "search", "--sync", "--onlyvisible", "--pid", str(pid)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    windows = found.stdout.split()
    if not windows:
        note(f"no window of pid {pid}: {found.stderr.strip()}")
        return
    xdotool("windowfocus", "--sync", windows[-1])


def press_toggle(pid: int) -> None:
    focus_window(pid)
    xdotool("key", "--clearmodifiers", "ctrl+grave")


def type_line(_pid: int) -> None:
    xdotool("type", "--delay", "30", LINE)
    xdotool("key", "Return")


def spawned(seen: list[tuple[str, dict]]) -> bool:
    return first(seen, "terminal.spawn") is not None


def run(mode: str, command: list[str], timeout: float, base: Path) -> dict:
    fx = build_fixture(base)
    note(f"fixture in {base}")
    data = fx["data"]
    env_before = os.environ.get(INPUT_VARIABLE)
    if mode == "input":
        os.environ[INPUT_VARIABLE] = LINE + "\r"
    else:
        os.environ.pop(INPUT_VARIABLE, None)
    try:
        proc = smoke.start([*command, "--data-dir", str(data), str(fx["root"])])
    finally:
        if env_before is None:
            os.environ.pop(INPUT_VARIABLE, None)
        else:
            os.environ[INPUT_VARIABLE] = env_before
    # --keys: (ready, act) in order; --input needs no help.
    steps = (
        [
            (lambda seen: first(seen, "workbench.ready") is not None, press_toggle),
            (lambda seen: spawned(seen) and terminal_output(data) != "", type_line),
        ]
        if mode == "keys"
        else []
    )
    seen: list[tuple[str, dict]] = []
    try:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            seen = events(data / "logs")
            if steps and steps[0][0](seen):
                steps.pop(0)[1](proc.pid)
                continue
            if not steps and MARKER in terminal_output(data):
                time.sleep(0.5)  # a moment for the events that follow
                seen = events(data / "logs")
                break
            if proc.poll() is not None:
                raise RuntimeError(f"the program exited first, code {proc.returncode}")
            time.sleep(0.1)
    finally:
        smoke.stop(proc)
    if not seen:
        raise RuntimeError("no log events: the app did not start or log in time")
    result = {"checks": checks(mode, seen, terminal_output(data)), "events": seen}
    if not all(c["pass"] for c in result["checks"]):
        result["report"] = report(seen, data)
    return result


def report(seen: list[tuple[str, dict]], data: Path) -> str:
    """What a failed run leaves to look at: the last events, and the last raw lines of each
    terminal's log, whose texts are JSON, so escape sequences show. ASCII, for any console."""
    lines = [f"last events ({min(len(seen), LAST)} of {len(seen)}):"]
    lines += [f"  {name} {json.dumps(fields)}" for name, fields in seen[-LAST:]]
    for log in sorted((data / "logs" / "terminal").glob("*.log")):
        raw = log.read_text(encoding="utf-8", errors="replace").splitlines()
        lines.append(f"{log.name} ({min(len(raw), LAST)} of {len(raw)} lines):")
        lines += [f"  {line}" for line in raw[-LAST:]]
    return "\n".join(lines).encode("ascii", "backslashreplace").decode("ascii")


def checks(mode: str, seen: list[tuple[str, dict]], output: str) -> list[dict]:
    spawn = first(seen, "terminal.spawn") or {}
    result = [
        ("terminal.spawn in the workspace folder", spawn.get("cwd") == "root" and "id" in spawn,
         json.dumps(spawn)),
        (f"the shell answered {MARKER}", MARKER in output, f"{len(output)} characters of output"),
    ]
    if mode == "input":
        typed = first(seen, "terminal.testInput") or {}
        result.append(("terminal.testInput typed the line once",
                       typed.get("bytes") == len(LINE) + 1
                       and sum(1 for e, _ in seen if e == "terminal.testInput") == 1,
                       json.dumps(typed)))
    else:
        toggled = next((f for e, f in seen if e == "command.run" and f.get("id") == TOGGLE), {})
        result.append(("Ctrl+` ran Toggle Terminal from the keyboard",
                       toggled.get("source") == "keyboard", json.dumps(toggled)))
    return [{"check": c, "pass": ok, "detail": d} for c, ok, d in result]


def table(mode: str, result: dict) -> str:
    lines = [f"{'PASS' if c['pass'] else 'FAIL'}  {c['check']}  ({c['detail']})" for c in result["checks"]]
    failed = sum(1 for c in result["checks"] if not c["pass"])
    lines.append(f"terminal e2e (--{mode}): {len(result['checks']) - failed} passed, {failed} failed")
    return "\n".join(lines)


def parse(argv: list[str]) -> dict | None:
    if "--" not in argv:
        return None
    i = argv.index("--")
    opts, command = argv[1:i], argv[i + 1:]
    if not command:
        return None
    a: dict = {"mode": None, "timeout": DEFAULT_TIMEOUT, "out": None, "keep": None, "command": command}
    it = iter(opts)
    for o in it:
        if o in ("--keys", "--input"):
            if a["mode"]:
                return None
            a["mode"] = o[2:]
            continue
        v = next(it, None)
        if v is None:
            return None
        if o == "--timeout":
            try:
                a["timeout"] = float(v)
            except ValueError:
                return None
        elif o == "--out":
            a["out"] = Path(v)
        elif o == "--keep":
            a["keep"] = Path(v)
        else:
            return None
    return a if a["mode"] else None


def main(argv: list[str]) -> int:
    a = parse(argv)
    if a is None:
        print(__doc__, file=sys.stderr)
        return 2
    if a["mode"] == "keys" and shutil.which("xdotool") is None:
        print("terminal e2e FAIL: --keys needs xdotool")
        return 3
    try:
        if a["keep"]:
            a["keep"].mkdir(parents=True, exist_ok=False)
            result = run(a["mode"], a["command"], a["timeout"], a["keep"])
        else:
            with tempfile.TemporaryDirectory(prefix="semola-e2e-") as tmp:
                result = run(a["mode"], a["command"], a["timeout"], Path(tmp))
    except (RuntimeError, FileExistsError) as e:
        print(f"terminal e2e FAIL: {e}")
        return 3
    print(table(a["mode"], result))
    if "report" in result:
        print(result["report"])
    if a["out"]:
        a["out"].write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return 0 if all(c["pass"] for c in result["checks"]) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
