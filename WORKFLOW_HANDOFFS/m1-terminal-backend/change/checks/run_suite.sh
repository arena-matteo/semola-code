#!/usr/bin/env bash
# Regression suite "terminal-end" for change CR-001 (m1-terminal-backend, revision 3).
# Run from the repository root: writes a change-assurance run file to $2 (phase $1).
# Checks: the semola-pty unit and integration tests by name, and `verify` (npm run verify).
set -u -o pipefail
phase="$1"; out="$2"
tmp=$(mktemp -d)
cargo test --manifest-path src-tauri/Cargo.toml -p semola-pty > "$tmp/cargo.txt" 2>&1
if npm run verify > "$tmp/verify.txt" 2>&1; then verify=PASS; else verify=FAIL; fi
python3 - "$phase" "$out" "$tmp/cargo.txt" "$verify" <<'PY'
import json, re, subprocess, sys, datetime
phase, out, cargo, verify = sys.argv[1:5]
tests = []
for line in open(cargo, encoding="utf-8", errors="replace"):
    m = re.match(r"^test (\S+) \.\.\. (ok|FAILED|ignored)", line)
    if m:
        status = {"ok": "PASS", "FAILED": "FAIL", "ignored": "SKIP"}[m.group(2)]
        tests.append({"id": f"semola-pty > {m.group(1)}", "status": status})
assert tests, "no semola-pty test ran"
tests.append({"id": "verify", "status": verify})
ids = [t["id"] for t in tests]
assert len(ids) == len(set(ids)), "duplicate check ids"
ref = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
dirty = subprocess.run(["git", "status", "--porcelain", "--", "src", "src-tauri"], capture_output=True, text=True).stdout.strip()
run = {
    "phase": phase,
    "suite_id": "terminal-end",
    "command": "bash WORKFLOW_HANDOFFS/m1-terminal-backend/change/checks/run_suite.sh",
    "executed_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "workspace_ref": ref + (" +uncommitted source changes" if dirty else ""),
    "tests": tests,
}
json.dump(run, open(out, "w"), indent=2)
open(out, "a").write("\n")
for t in tests:
    print(t["id"], t["status"])
sys.exit(0 if all(t["status"] != "FAIL" for t in tests) else 1)
PY
