#!/usr/bin/env python3
"""Performance measurement (m0-perf-baseline, WORKFLOW_HANDOFFS/m0-perf-baseline/THINK.md).

Usage:
  measure.py [--runs N] [--idle S] [--timeout S] [--event NAME] [--out FILE]
             [--artifact FILE ...] [--check] -- COMMAND [ARG...]

Starts COMMAND N times (default 5), each time with `--data-dir <fresh temporary folder>`
appended, so every run is a cold start with an empty workspace and one empty buffer.

- cold start: from just before the spawn to the `at` field (epoch ms) of the app's ready event,
  `workbench.ready` by default (the first painted frame of the workbench; see
  src/app/ready-events.ts). `--event editor.ready` times it to the first editor focus instead;
- idle RAM: S seconds (default 10) after the ready event, the sum of the resident memory (RSS;
  the working set on Windows) of the app and all its descendants. On macOS the WebKit
  processes are XPC services started by launchd, not descendants, so `com.apple.WebKit.*`
  processes created after the spawn are added; every counted process is listed in the output.
  Also recorded, for comparison: USS (memory unique to each process; Linux and Windows) and,
  on Linux, PSS (shared pages divided among the sharing processes). The budget check uses RSS.
  USS is not read on macOS: psutil walks every memory region there, and a WebKit process
  reserves so many that the first CI run hung for an hour (m0-perf-baseline S2);
- artifact sizes: the size of each --artifact file.

Each run's process tree is stopped afterwards (scripts/release/smoke.py). Progress goes to
stderr; a run that takes longer than its timeout + idle + 60 s prints every thread's stack,
stops the program's process tree and exits with code 3 (watchdog), so a hang shows where it
is instead of using up the job. The result (every
run, the medians, the machine) is printed as a table and written to --out as JSON. With
--check, scripts/perf/check.py then compares it with scripts/perf/budgets.json.

Needs psutil (pip install psutil==7.2.2).
"""

from __future__ import annotations

import faulthandler
import json
import os
import platform
import re
import statistics
import sys
import tempfile
import threading
import time
from pathlib import Path

try:
    import psutil
except ImportError:  # pragma: no cover - environment problem, reported plainly
    sys.exit("measure.py needs psutil: pip install psutil==7.2.2")

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "release"))
sys.path.insert(0, str(HERE))
import check  # noqa: E402  (budget check, same folder)
import smoke  # noqa: E402  (start / stop of the whole process tree)

MIB = 1024 * 1024
DEFAULT_EVENT = "workbench.ready"
MAC_WEBKIT = "com.apple.WebKit."


def os_key() -> str:
    return {"darwin": "macos", "win32": "windows"}.get(sys.platform, "linux")


def ready_at(log_dir: Path, event: str = DEFAULT_EVENT) -> float | None:
    """`at` of the first `event` in log_dir/*.log, or None."""
    if not log_dir.is_dir():
        return None
    pattern = re.compile(rf"(?:^|\s){re.escape(event)} (\{{.*\}})\s*$")
    for log in sorted(log_dir.glob("*.log")):
        for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
            m = pattern.search(line)
            if m:
                try:
                    return float(json.loads(m.group(1))["at"])
                except (ValueError, KeyError, TypeError):
                    continue
    return None


def tree(pid: int, since: float, os_name: str) -> list[psutil.Process]:
    """The process, its descendants and, on macOS, WebKit XPC processes created since `since`."""
    try:
        root = psutil.Process(pid)
        procs = [root, *root.children(recursive=True)]
    except psutil.NoSuchProcess:
        return []
    if os_name == "macos":
        seen = {p.pid for p in procs}
        for p in psutil.process_iter(["name", "create_time"]):
            name, created = p.info.get("name") or "", p.info.get("create_time") or 0
            if p.pid not in seen and name.startswith(MAC_WEBKIT) and created >= since - 1:
                procs.append(p)
    return procs


def note(message: str) -> None:
    print(f"perf: {message}", file=sys.stderr, flush=True)


WATCHDOG_EXIT = 3


def start_watchdog(seconds: float, proc) -> threading.Timer:
    """After `seconds`: print every thread's stack, stop the process tree, exit WATCHDOG_EXIT."""

    def fire() -> None:
        note(f"watchdog: run still going after {seconds:.0f} s; stacks follow")
        faulthandler.dump_traceback(file=sys.stderr, all_threads=True)
        try:
            smoke.stop(proc)
        finally:
            sys.stderr.flush()
            sys.stdout.flush()
            os._exit(WATCHDOG_EXIT)

    timer = threading.Timer(seconds, fire)
    timer.daemon = True
    timer.start()
    return timer


def memory(procs: list[psutil.Process], unique: bool = True) -> tuple[dict, list[dict]]:
    """Sums in MiB and the per-process list.

    rss: resident memory (working set on Windows), counts shared pages once per process;
    uss: memory unique to each process (no shared pages); pss (Linux only): shared pages
    divided among the processes that share them. uss/pss are left out when the OS refuses,
    and when `unique` is false (macOS, see the module docstring).
    """
    rows = []
    for p in procs:
        try:
            row = {"name": p.name(), "rss_mib": round(p.memory_info().rss / MIB, 1)}
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
        if not unique:
            rows.append(row)
            continue
        try:
            full = p.memory_full_info()
            row["uss_mib"] = round(full.uss / MIB, 1)
            if hasattr(full, "pss"):
                row["pss_mib"] = round(full.pss / MIB, 1)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
        rows.append(row)
    rows.sort(key=lambda r: -r["rss_mib"])
    sums = {"idle_rss_mib": round(sum(r["rss_mib"] for r in rows), 1)}
    for key in ("uss", "pss"):
        if rows and all(f"{key}_mib" in r for r in rows):
            sums[f"idle_{key}_mib"] = round(sum(r[f"{key}_mib"] for r in rows), 1)
    return sums, rows


def one_run(command: list[str], idle: float, timeout: float, os_name: str,
            event: str = DEFAULT_EVENT, watchdog: bool = False) -> dict:
    with tempfile.TemporaryDirectory(prefix="semola-perf-") as tmp:
        data = Path(tmp) / "data"
        spawned = time.time()
        proc = smoke.start([*command, "--data-dir", str(data)])
        timer = start_watchdog(timeout + idle + 60, proc) if watchdog else None
        try:
            deadline = time.monotonic() + timeout
            at = None
            while time.monotonic() < deadline and at is None:
                if proc.poll() is not None:
                    raise RuntimeError(f"the program exited first, code {proc.returncode}")
                at = ready_at(data / "logs", event)
                if at is None:
                    time.sleep(0.05)
            if at is None:
                raise RuntimeError(f"no {event} within {timeout:.0f} s")
            cold_ms = round(at - spawned * 1000)
            note(f"{event} after {cold_ms} ms; idle {idle:.0f} s")
            time.sleep(max(0.0, at / 1000 + idle - time.time()))
            procs = tree(proc.pid, spawned, os_name)
            note(f"reading memory of {len(procs)} processes")
            sums, rows = memory(procs, unique=os_name != "macos")
            return {"cold_start_ms": cold_ms, **sums, "processes": rows}
        finally:
            if timer:
                timer.cancel()
            smoke.stop(proc)


def measure(command: list[str], runs: int, idle: float, timeout: float,
            artifacts: list[Path], os_name: str | None = None,
            event: str = DEFAULT_EVENT, watchdog: bool = False) -> dict:
    os_name = os_name or os_key()
    results = []
    for i in range(runs):
        note(f"run {i + 1}/{runs}")
        results.append(one_run(command, idle, timeout, os_name, event, watchdog))
    return {
        "os": os_name,
        "machine": {
            "platform": platform.platform(),
            "cpus": os.cpu_count(),
            "ram_mib": round(psutil.virtual_memory().total / MIB),
        },
        "command": Path(command[0]).name,
        "ready_event": event,
        "runs": results,
        "median": medians(results),
        "artifacts_mib": {a.name: round(a.stat().st_size / MIB, 2) for a in artifacts},
    }


def medians(results: list[dict]) -> dict:
    """Median of every metric present in all runs."""
    out = {"cold_start_ms": round(statistics.median(r["cold_start_ms"] for r in results))}
    for key in ("idle_rss_mib", "idle_uss_mib", "idle_pss_mib"):
        if all(key in r for r in results):
            out[key] = round(statistics.median(r[key] for r in results), 1)
    return out


def table(result: dict) -> str:
    lines = [f"perf on {result['os']} ({result['machine']['platform']}), {result['command']}, "
             f"cold start to {result['ready_event']}",
             "run  cold start ms  idle RSS MiB  USS MiB  PSS MiB  processes"]
    for i, r in enumerate(result["runs"], 1):
        lines.append(f"{i:>3}  {r['cold_start_ms']:>13}  {r['idle_rss_mib']:>12}  "
                     f"{r.get('idle_uss_mib', '-'):>7}  {r.get('idle_pss_mib', '-'):>7}  "
                     f"{len(r['processes'])}")
    m = result["median"]
    lines.append(f"median {m['cold_start_ms']:>10}  {m['idle_rss_mib']:>12}  "
                 f"{m.get('idle_uss_mib', '-'):>7}  {m.get('idle_pss_mib', '-'):>7}")
    for name, size in result["artifacts_mib"].items():
        lines.append(f"artifact {name}: {size} MiB")
    return "\n".join(lines)


def parse(argv: list[str]) -> dict | None:
    if "--" not in argv:
        return None
    i = argv.index("--")
    opts, command = argv[1:i], argv[i + 1:]
    if not command:
        return None
    a = {"runs": 5, "idle": 10.0, "timeout": 60.0, "out": None, "artifacts": [], "check": False,
         "event": DEFAULT_EVENT, "command": command}
    it = iter(opts)
    for o in it:
        if o == "--check":
            a["check"] = True
        elif o in ("--runs", "--idle", "--timeout", "--out", "--artifact", "--event"):
            v = next(it, None)
            if v is None:
                return None
            if o == "--runs":
                a["runs"] = int(v)
            elif o in ("--idle", "--timeout"):
                a[o[2:]] = float(v)
            elif o == "--out":
                a["out"] = Path(v)
            elif o == "--event":
                a["event"] = v
            else:
                a["artifacts"].append(Path(v))
        else:
            return None
    return a


def main(argv: list[str]) -> int:
    a = parse(argv)
    if a is None:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        result = measure(a["command"], a["runs"], a["idle"], a["timeout"], a["artifacts"],
                         event=a["event"], watchdog=True)
    except RuntimeError as e:
        print(f"perf FAIL: {e}")
        return 1
    print(table(result))
    if a["out"]:
        a["out"].write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    if a["check"]:
        return check.check(result, check.load_budgets())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
