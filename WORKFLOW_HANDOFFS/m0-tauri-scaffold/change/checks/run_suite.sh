#!/usr/bin/env bash
# Regression suite "m0-scaffold" for change CR-001 (m0-tauri-scaffold).
# Run from the repository root. Prints one "<check-id> PASS|FAIL" line per check;
# exits 1 if any check fails. Check ids are stable between baseline and post runs.
set -u
here="WORKFLOW_HANDOFFS/m0-tauri-scaffold/change/checks"
status=0
check() {
  local id="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "$id PASS"; else echo "$id FAIL"; status=1; fi
}
check ui-build      npm run build
check rust-build    cargo build --manifest-path src-tauri/Cargo.toml
check lint          npm run lint
check format-check  npm run format:check
check typecheck     npm run typecheck
check unit-tests    npm run test -- --run
check desktop-icons bash -c "cd src-tauri/icons && sha256sum --quiet -c ../../$here/desktop-icons.sha256"
exit $status
