#!/usr/bin/env python3
"""Large-file timing (m1-large-file-mode, WORKFLOW_HANDOFFS/m1-large-file-mode/THINK.md decision 8).

Usage:
  large_file.py generate PATH [--size-mb N] [--seed S]
  large_file.py run [--runs N] [--size-mb N] [--timeout S] [--out FILE] [--check]
                    -- COMMAND [ARG...]

generate: writes a text fixture of at least N MiB (default 100) to PATH: lines of varied ASCII
words with some non-ASCII ones (UTF-8), LF line breaks, from a fixed seed (the same bytes on
every machine). Never committed: it is made at run time.

run: generates the fixture in a temporary folder, then N times (default 3) starts
`COMMAND --data-dir <fresh folder> <fixture>`, waits for the app's `file.load` log event
(src/lib/editor/documents.ts: ms, bytes, chunks, lines, maxStallMs), reads the resident memory
of the process tree just after it, and stops the app (scripts/release/smoke.py). The runs and
the medians are printed as a table and written to --out as JSON. With --check, the medians are
compared with the `large_file` budgets in scripts/perf/budgets.json: in "warn" mode a value over
budget prints a GitHub `::warning::` line and the exit code stays 0; in "fail" mode it is 1.

Needs psutil (pip install psutil==7.2.2), as measure.py.
"""

from __future__ import annotations

import json
import os
import random
import re
import statistics
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import check  # noqa: E402  (verdict and tolerance, same folder)
import measure  # noqa: E402  (process tree, memory, smoke start/stop)

MIB = 1024 * 1024
DEFAULT_SIZE_MB = 100
DEFAULT_RUNS = 3
DEFAULT_TIMEOUT = 180.0
LOAD_EVENT = "file.load"
METRICS = {
    "load_ms": ("Open and load in chunks", "ms"),
    "max_stall_ms": ("Longest main-thread stall while loading", "ms"),
}

ASCII_WORDS = (
    "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda value index count "
    "return function const let if else for while match result error buffer chunk line text "
    "data record status 0 1 2 3 42 100 2026 = + - * / ( ) { } [ ] ; , . : # //"
).split()
OTHER_WORDS = ["caffè", "naïve", "€uro", "größe", "ñandú", "çà", "日本語", "π", "Ωmega", "😀"]


def generate(path: Path, size_mb: float = DEFAULT_SIZE_MB, seed: int = 1) -> int:
    """Writes the fixture; returns its size in bytes (at least size_mb MiB, whole lines)."""
    target = int(size_mb * MIB)
    rng = random.Random(seed)
    written = 0
    block: list[str] = []
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        while written < target:
            words = [rng.choice(OTHER_WORDS) if rng.random() < 0.05 else rng.choice(ASCII_WORDS)
                     for _ in range(rng.randint(0, 16))]
            indent = "  " * rng.randint(0, 3) if words else ""
            line = indent + " ".join(words) + "\n"
            block.append(line)
            written += len(line.encode("utf-8"))
            if len(block) >= 4096:
                f.write("".join(block))
                block.clear()
        f.write("".join(block))
    return written


def load_event(log_dir: Path) -> dict | None:
    """Fields of the first `file.load` event in log_dir/*.log, or None."""
    if not log_dir.is_dir():
        return None
    pattern = re.compile(rf"(?:^|\s){re.escape(LOAD_EVENT)} (\{{.*\}})\s*$")
    for log in sorted(log_dir.glob("*.log")):
        for line in log.read_text(encoding="utf-8", errors="replace").splitlines():
            m = pattern.search(line)
            if m:
                try:
                    fields = json.loads(m.group(1))
                except ValueError:
                    continue
                if isinstance(fields, dict) and "ms" in fields:
                    return fields
    return None


def one_run(command: list[str], fixture: Path, timeout: float, os_name: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="semola-large-") as tmp:
        data = Path(tmp) / "data"
        spawned = time.time()
        proc = measure.smoke.start([*command, "--data-dir", str(data), str(fixture)])
        try:
            deadline = time.monotonic() + timeout
            event = None
            while time.monotonic() < deadline and event is None:
                if proc.poll() is not None:
                    raise RuntimeError(f"the program exited first, code {proc.returncode}")
                event = load_event(data / "logs")
                if event is None:
                    time.sleep(0.1)
            if event is None:
                raise RuntimeError(f"no {LOAD_EVENT} within {timeout:.0f} s")
            sums, _rows = measure.memory(measure.tree(proc.pid, spawned, os_name),
                                         unique=os_name != "macos")
            run = {
                "load_ms": round(event["ms"]),
                "max_stall_ms": round(event.get("maxStallMs", 0)),
                "bytes": event.get("bytes"),
                "chunks": event.get("chunks"),
                "lines": event.get("lines"),
                "rss_after_load_mib": sums["idle_rss_mib"],
            }
            measure.note(f"{LOAD_EVENT}: {run['load_ms']} ms, longest stall "
                         f"{run['max_stall_ms']} ms, RSS {run['rss_after_load_mib']} MiB")
            return run
        finally:
            measure.smoke.stop(proc)


def medians(runs: list[dict]) -> dict:
    return {key: round(statistics.median(r[key] for r in runs))
            for key in ("load_ms", "max_stall_ms", "rss_after_load_mib")}


def run(command: list[str], runs: int, size_mb: float, timeout: float,
        os_name: str | None = None) -> dict:
    os_name = os_name or measure.os_key()
    with tempfile.TemporaryDirectory(prefix="semola-fixture-") as tmp:
        fixture = Path(tmp) / f"large-{size_mb:g}mb.txt"
        size = generate(fixture, size_mb)
        measure.note(f"fixture {size} bytes")
        results = []
        for i in range(runs):
            measure.note(f"run {i + 1}/{runs}")
            results.append(one_run(command, fixture, timeout, os_name))
    return {
        "os": os_name,
        "command": Path(command[0]).name,
        "fixture_bytes": size,
        "runs": results,
        "median": medians(results),
    }


def table(result: dict) -> str:
    lines = [f"large file on {result['os']}, {result['command']}, "
             f"fixture {result['fixture_bytes'] / MIB:.1f} MiB",
             "run  load ms  longest stall ms  RSS after load MiB  chunks  lines"]
    for i, r in enumerate(result["runs"], 1):
        lines.append(f"{i:>3}  {r['load_ms']:>7}  {r['max_stall_ms']:>16}  "
                     f"{r['rss_after_load_mib']:>18}  {r['chunks']!s:>6}  {r['lines']}")
    m = result["median"]
    lines.append(f"median {m['load_ms']:>5}  {m['max_stall_ms']:>16}  {m['rss_after_load_mib']:>18}")
    return "\n".join(lines)


def report(result: dict, budgets: dict) -> tuple[str, list[str]]:
    """Markdown table against the `large_file` budgets and the over-budget lines."""
    large = budgets["large_file"]
    limits = large["budgets"].get(result["os"])
    lines = [
        f"### Large file on {result['os']} ({result['fixture_bytes'] / MIB:.0f} MiB, median of "
        f"{len(result['runs'])} runs, budgets {large['status']}, mode {large['mode']}, "
        f"tolerance {budgets['tolerance']:.0%})",
        "",
        "| Metric | Value | Budget | Result |",
        "| --- | --- | --- | --- |",
    ]
    over = []
    for key, (label, unit) in METRICS.items():
        value = result["median"][key]
        if limits is None or key not in limits:
            lines.append(f"| {label} | {value} {unit} | none | - |")
            continue
        v = check.verdict(value, limits[key], budgets["tolerance"])
        lines.append(f"| {label} | {value} {unit} | {limits[key]} {unit} | {v} |")
        if v == "OVER":
            over.append(f"{label} on {result['os']}: {value} {unit}, budget {limits[key]} {unit}")
    lines += ["", f"Memory after loading (not budgeted): {result['median']['rss_after_load_mib']} MiB."]
    return "\n".join(lines) + "\n", over


def check_result(result: dict, budgets: dict) -> int:
    text, over = report(result, budgets)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")
    for line in over:
        print(f"::warning title=Large-file budget::{line}")
    if over and budgets["large_file"]["mode"] == "fail":
        print(f"large-file check FAIL: {len(over)} value(s) over budget")
        return 1
    print(f"large-file check: {len(over)} value(s) over budget" + (" (warn mode)" if over else ""))
    return 0


def load_budgets(path: Path = check.BUDGETS) -> dict:
    data = check.load_budgets(path)
    large = data.get("large_file")
    if not isinstance(large, dict) or large.get("mode") not in ("warn", "fail"):
        raise ValueError(f"{path}: large_file.mode must be 'warn' or 'fail'")
    return data


def parse(argv: list[str]) -> dict | None:
    if len(argv) < 2 or argv[1] not in ("generate", "run"):
        return None
    if argv[1] == "generate":
        rest = argv[2:]
        if not rest or rest[0].startswith("--"):
            return None
        a = {"action": "generate", "path": Path(rest[0]), "size_mb": float(DEFAULT_SIZE_MB), "seed": 1}
        it = iter(rest[1:])
        for o in it:
            v = next(it, None)
            if v is None or o not in ("--size-mb", "--seed"):
                return None
            a["size_mb" if o == "--size-mb" else "seed"] = float(v) if o == "--size-mb" else int(v)
        return a
    if "--" not in argv:
        return None
    i = argv.index("--")
    opts, command = argv[2:i], argv[i + 1:]
    if not command:
        return None
    a = {"action": "run", "runs": DEFAULT_RUNS, "size_mb": float(DEFAULT_SIZE_MB),
         "timeout": DEFAULT_TIMEOUT, "out": None, "check": False, "command": command}
    it = iter(opts)
    for o in it:
        if o == "--check":
            a["check"] = True
            continue
        v = next(it, None)
        if v is None:
            return None
        if o == "--runs":
            a["runs"] = int(v)
        elif o == "--size-mb":
            a["size_mb"] = float(v)
        elif o == "--timeout":
            a["timeout"] = float(v)
        elif o == "--out":
            a["out"] = Path(v)
        else:
            return None
    return a


def main(argv: list[str]) -> int:
    try:
        a = parse(argv)
    except ValueError:
        a = None
    if a is None:
        print(__doc__, file=sys.stderr)
        return 2
    if a["action"] == "generate":
        size = generate(a["path"], a["size_mb"], a["seed"])
        print(f"{a['path']}: {size} bytes")
        return 0
    try:
        result = run(a["command"], a["runs"], a["size_mb"], a["timeout"])
    except RuntimeError as e:
        print(f"large-file FAIL: {e}")
        return 1
    print(table(result))
    if a["out"]:
        a["out"].write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    if a["check"]:
        return check_result(result, load_budgets())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
