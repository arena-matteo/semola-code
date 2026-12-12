#!/usr/bin/env bash
# Regression suite "watch-fix" for change CR-001 (m1-file-watching, revision 5).
# Run from the repository root: writes a change-assurance run file to $2 (phase $1).
# Checks: every test of `cargo test -p semola-watch` by name, and `verify` (npm run verify).
set -u -o pipefail
phase="$1"; out="$2"
tmp=$(mktemp -d)
cargo test --manifest-path src-tauri/Cargo.toml -p semola-watch -- --test-threads=1 > "$tmp/watch.txt" 2>&1
if npm run verify > "$tmp/verify.txt" 2>&1; then verify=PASS; else verify=FAIL; fi
python3 - "$phase" "$out" "$tmp/watch.txt" "$verify" <<'PY'
import json, re, subprocess, sys, datetime
phase, out, watch, verify = sys.argv[1:5]
tests = []
for line in open(watch, encoding="utf-8"):
    m = re.match(r"^test (\S+) \.\.\. (ok|FAILED|ignored)$", line.strip())
    if m:
        tests.append({"id": "semola-watch::" + m.group(1), "status": {"ok": "PASS", "FAILED": "FAIL", "ignored": "SKIP"}[m.group(2)]})
tests.append({"id": "verify", "status": verify})
ref = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
dirty = subprocess.run(["git", "status", "--porcelain", "--", "src-tauri"], capture_output=True, text=True).stdout.strip()
run = {
    "phase": phase,
    "suite_id": "watch-fix",
    "command": "bash WORKFLOW_HANDOFFS/m1-file-watching/change/checks/run_suite.sh",
    "executed_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "workspace_ref": ref + (" +uncommitted src-tauri changes" if dirty else ""),
    "tests": tests,
}
json.dump(run, open(out, "w"), indent=2)
open(out, "a").write("\n")
for t in tests:
    print(t["id"], t["status"])
sys.exit(0 if all(t["status"] != "FAIL" for t in tests) else 1)
PY
