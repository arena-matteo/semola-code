#!/usr/bin/env python3
"""Budget check for a measure.py result (m0-perf-baseline, THINK decisions 3-4).

Usage: check.py RESULT.json [--budgets FILE]

Compares the medians (cold start, idle RAM) and every artifact size with the budgets for the
result's OS in scripts/perf/budgets.json (an artifact whose name matches a pattern in
`artifact_patterns` uses that budget instead of `artifact_mib`). A value up to budget x (1 + tolerance) passes with a
note; above that it is over budget. In "warn" mode an over-budget value prints a GitHub
`::warning::` line and the exit code stays 0; in "fail" mode the exit code is 1. A Markdown
table goes to stdout and, in GitHub Actions, to the job summary ($GITHUB_STEP_SUMMARY).
Standard library only.
"""

from __future__ import annotations

import fnmatch
import json
import os
import sys
from pathlib import Path

BUDGETS = Path(__file__).resolve().parent / "budgets.json"
METRICS = {
    "cold_start_ms": ("Cold start to interactive workbench", "ms"),
    "idle_rss_mib": ("Idle RAM, whole process tree, after 10 s", "MiB"),
}


def load_budgets(path: Path = BUDGETS) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("mode") not in ("warn", "fail"):
        raise ValueError(f"{path}: mode must be 'warn' or 'fail'")
    return data


def verdict(value: float, budget: float, tolerance: float) -> str:
    if value <= budget:
        return "PASS"
    if value <= budget * (1 + tolerance):
        return "PASS (within tolerance)"
    return "OVER"


def artifact_budget(name: str, os_budgets: dict) -> float:
    """The first matching `artifact_patterns` budget for `name`, else `artifact_mib`."""
    for pattern, limit in os_budgets.get("artifact_patterns", {}).items():
        if fnmatch.fnmatchcase(name, pattern):
            return limit
    return os_budgets["artifact_mib"]


def rows(result: dict, budgets: dict) -> list[tuple[str, float, float, str, str]]:
    """(metric, value, budget, unit, verdict) for the result's OS."""
    b, tol = budgets["budgets"][result["os"]], budgets["tolerance"]
    out = []
    for key, (label, unit) in METRICS.items():
        out.append((label, result["median"][key], b[key], unit, verdict(result["median"][key], b[key], tol)))
    for name, size in sorted(result.get("artifacts_mib", {}).items()):
        limit = artifact_budget(name, b)
        out.append((f"Artifact {name}", size, limit, "MiB", verdict(size, limit, tol)))
    return out


def report(result: dict, budgets: dict) -> tuple[str, list[str]]:
    """Markdown table and the over-budget lines."""
    lines = [
        f"### Performance on {result['os']} (median of {len(result['runs'])} runs, mode {budgets['mode']}, "
        f"tolerance {budgets['tolerance']:.0%})",
        "",
        "| Metric | Value | Budget | Result |",
        "| --- | --- | --- | --- |",
    ]
    extra = [f"{k[5:8].upper()} {result['median'][k]} MiB" for k in ("idle_uss_mib", "idle_pss_mib")
             if k in result["median"]]
    over = []
    for label, value, budget, unit, v in rows(result, budgets):
        lines.append(f"| {label} | {value} {unit} | {budget} {unit} | {v} |")
        if v == "OVER":
            over.append(f"{label} on {result['os']}: {value} {unit}, budget {budget} {unit}")
    if extra:
        lines += ["", "Idle RAM for comparison (not budgeted): " + ", ".join(extra) + "."]
    return "\n".join(lines) + "\n", over


def check(result: dict, budgets: dict) -> int:
    text, over = report(result, budgets)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")
    for line in over:
        print(f"::warning title=Performance budget::{line}")
    if over and budgets["mode"] == "fail":
        print(f"perf check FAIL: {len(over)} value(s) over budget")
        return 1
    print(f"perf check: {len(over)} value(s) over budget" + (" (warn mode)" if over else ""))
    return 0


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 4) or (len(argv) == 4 and argv[2] != "--budgets"):
        print(__doc__, file=sys.stderr)
        return 2
    result = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
    budgets = load_budgets(Path(argv[3]) if len(argv) == 4 else BUDGETS)
    return check(result, budgets)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
