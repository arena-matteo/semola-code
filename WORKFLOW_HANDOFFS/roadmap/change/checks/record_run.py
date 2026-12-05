"""Run the spec-docs suite and write a change-assurance run file from its real output.

Usage (from the repository root): python3 record_run.py <baseline|post> <output.json>
"""
import datetime
import json
import subprocess
import sys

COMMAND = "bash WORKFLOW_HANDOFFS/roadmap/change/checks/run_suite.sh"
phase, out = sys.argv[1], sys.argv[2]
proc = subprocess.run(COMMAND.split(), capture_output=True, text=True)
tests = []
for line in proc.stdout.splitlines():
    check_id, _, status = line.rpartition(" ")
    if status in ("PASS", "FAIL", "SKIP"):
        tests.append({"id": check_id.strip(), "status": status})
tree = subprocess.run(["git", "rev-parse", "HEAD^{tree}"], capture_output=True, text=True).stdout.strip()
dirty = subprocess.run(["git", "status", "--porcelain"], capture_output=True, text=True).stdout.strip()
run = {"phase": phase, "suite_id": "spec-docs", "command": COMMAND,
       "executed_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
       "workspace_ref": f"tree {tree}" + (" + uncommitted changes" if dirty else ""),
       "tests": tests}
with open(out, "w", encoding="utf-8") as f:
    f.write(json.dumps(run, indent=2) + "\n")
print(proc.stdout, end="")
print(f"exit={proc.returncode} -> {out}")
sys.exit(proc.returncode)
