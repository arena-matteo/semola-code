#!/usr/bin/env bash
# Regression suite "slow-lines" for change CR-001 (m1-language-registry, revision 5).
# Run from the repository root: writes a change-assurance run file to $2 (phase $1).
# Checks: every test of the languages, the outline, the terminal and the commands by name
# (Vitest JUnit), and `verify` (npm run verify, which also reads the workflow files).
set -u -o pipefail
phase="$1"; out="$2"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/suite.XXXXXX") || exit 2
npx vitest --run --reporter=junit --outputFile="$tmp/junit.xml" \
  src/lib/languages src/lib/outline src/lib/terminal src/app/commands > "$tmp/vitest.txt" 2>&1
if npm run verify > "$tmp/verify.txt" 2>&1; then verify=PASS; else verify=FAIL; fi
python3 - "$phase" "$out" "$tmp/junit.xml" "$verify" <<'PY'
import json, subprocess, sys, datetime
import xml.etree.ElementTree as ET
phase, out, junit, verify = sys.argv[1:5]
tests = []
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
dirty = subprocess.run(["git", "status", "--porcelain", "--", "src", ".github"], capture_output=True, text=True).stdout.strip()
run = {
    "phase": phase,
    "suite_id": "slow-lines",
    "command": "bash WORKFLOW_HANDOFFS/m1-language-registry/change/checks/run_suite.r5.sh",
    "executed_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "workspace_ref": ref + (" +uncommitted changes" if dirty else ""),
    "tests": tests,
}
json.dump(run, open(out, "w"), indent=2)
open(out, "a").write("\n")
for t in tests:
    print(t["id"], t["status"])
sys.exit(0 if all(t["status"] != "FAIL" for t in tests) else 1)
PY
