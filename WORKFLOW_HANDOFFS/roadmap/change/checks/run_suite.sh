#!/usr/bin/env bash
# Regression suite "spec-docs" for evolution EV-001 (task roadmap).
# Run from the repository root. One "<check-id> PASS|FAIL" line per check; exit 1 on any FAIL.
set -u
status=0
check() {
  local id="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "$id PASS"; else echo "$id FAIL"; status=1; fi
}
check kb-docs-check   python3 -I WORKFLOW_HANDOFFS/kb-feature-spec/checks/check_docs.py
check roadmap-check   python3 -I WORKFLOW_HANDOFFS/roadmap/checks/check_roadmap.py
# Every handoff JSON of the two spec tasks must stay structurally valid.
check handoffs-valid  bash -c 'for f in WORKFLOW_HANDOFFS/kb-feature-spec/*.json WORKFLOW_HANDOFFS/roadmap/*.json; do .venv/bin/python skills/agent-workflow/validate_handoff.py "$f" >/dev/null || exit 1; done'
exit $status
