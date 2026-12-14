#!/usr/bin/env bash
# Regression suite "atomic-save" for change CR-001 (m0-editor-core, revision 2).
# Run from the repository root: writes a change-assurance run file to $2 (phase $1).
# Checks: the semola-core Rust tests by name, every test of the documents and save-format
# workbench test files by name (Vitest JUnit), and `verify` (npm run verify).
set -u -o pipefail
phase="$1"; out="$2"
tmp=$(mktemp -d)
cargo test --manifest-path src-tauri/Cargo.toml -p semola-core > "$tmp/cargo.txt" 2>&1
npx vitest --run --reporter=junit --outputFile="$tmp/junit.xml" \
  src/lib/editor/documents.test.ts src/app/save-format-workbench.test.ts > "$tmp/vitest.txt" 2>&1
if npm run verify > "$tmp/verify.txt" 2>&1; then verify=PASS; else verify=FAIL; fi
python3 - "$phase" "$out" "$tmp/junit.xml" "$tmp/cargo.txt" "$verify" <<'PY'
import json, re, subprocess, sys, datetime
import xml.etree.ElementTree as ET
phase, out, junit, cargo, verify = sys.argv[1:6]
tests = []
for line in open(cargo, encoding="utf-8", errors="replace"):
    m = re.match(r"^test (\S+) \.\.\. (ok|FAILED|ignored)", line)
    if m:
        status = {"ok": "PASS", "FAILED": "FAIL", "ignored": "SKIP"}[m.group(2)]
        tests.append({"id": f"semola-core > {m.group(1)}", "status": status})
for case in ET.parse(junit).getroot().iter("testcase"):
    status = "PASS"
    if case.find("failure") is not None or case.find("error") is not None:
        status = "FAIL"
    elif case.find("skipped") is not None:
        status = "SKIP"
    tests.append({"id": f'{case.get("classname")} > {case.get("name")}', "status": status})
tests.append({"id": "verify", "status": verify})
ids = [t["id"] for t in tests]
assert len(ids) == len(set(ids)), "duplicate check ids"
ref = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
dirty = subprocess.run(["git", "status", "--porcelain", "--", "src", "src-tauri"], capture_output=True, text=True).stdout.strip()
run = {
    "phase": phase,
    "suite_id": "atomic-save",
    "command": "bash WORKFLOW_HANDOFFS/m0-editor-core/change/checks/run_suite.sh",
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
