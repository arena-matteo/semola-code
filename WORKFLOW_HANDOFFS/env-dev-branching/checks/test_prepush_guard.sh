#!/usr/bin/env bash
# Usage: test_prepush_guard.sh <hook-file>
# env-dev-branching THINK decision 6: dry-run pushes from a throwaway clone to a local bare
# remote (no network). Prints ACCEPT/REJECT per case; exits 1 if any result is unexpected.
set -u
HOOK="$(realpath "$1")"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
ok='48468119+arena-matteo@users.noreply.github.com'
g() { git -c user.name=semola -c user.email="$ok" -c init.defaultBranch=main "$@"; }
fails=0

# Remote with main and env/dev at the same commit, pushed without hooks.
g init -q "$T/seed"; cd "$T/seed"
echo a > a.txt; g add a.txt; g commit -q -m "chore: seed"
g init -q --bare "$T/remote.git"; git remote add origin "$T/remote.git"
git -c core.hooksPath=/dev/null push -q origin main main:env/dev

g clone -q "$T/remote.git" "$T/work"; cd "$T/work"
mkdir .t; cp "$HOOK" .t/pre-push; chmod +x .t/pre-push
git config core.hooksPath .t; git config user.name semola; git config user.email "$ok"

case_() { # expected, description, push arguments...
  local want="$1" what="$2"; shift 2
  local got
  if git push --dry-run "$@" >/dev/null 2>"$T/err.txt"; then got=ACCEPT; else got=REJECT; fi
  local why; why="$(grep -m1 'pre-push:' "$T/err.txt" || true)"
  if [[ "$got" == "$want" ]]; then echo "ok    $got  $what ${why:+:: $why}"
  else echo "FAIL  $got (expected $want)  $what ${why:+:: $why}"; fails=1; fi
}

git checkout -q -b feat/x; echo b > b.txt; git add b.txt; git commit -q -m "feat: add b"
case_ ACCEPT "A feature branch, no-reply commit" origin feat/x
case_ REJECT "B fast-forward of main without the override" origin feat/x:main
case_ REJECT "C fast-forward of env/dev without the override" origin feat/x:env/dev
case_ REJECT "D deleting env/dev without the override" origin :env/dev
SEMOLA_PROTECTED_PUSH=1 case_ ACCEPT "E fast-forward of main with the override" origin feat/x:main
SEMOLA_PROTECTED_PUSH=1 case_ ACCEPT "F fast-forward of env/dev with the override" origin feat/x:env/dev
SEMOLA_PROTECTED_PUSH=1 case_ ACCEPT "G another branch under env/ is not guarded" origin feat/x:env/new-name
git checkout -q -b rewrite origin/main; git commit -q --amend -m "chore: seed rewritten"
SEMOLA_PROTECTED_PUSH=1 case_ REJECT "H non-fast-forward of main with the override (forced)" --force origin rewrite:main
SEMOLA_PROTECTED_PUSH=1 case_ REJECT "I non-fast-forward of env/dev with the override (forced)" --force origin rewrite:env/dev
git checkout -q -b bad feat/x; echo c > c.txt; git add c.txt; git -c user.email=someone@example.com commit -q -m "feat: add c"
case_ REJECT "J feature branch, commit by someone@example.com" origin bad
SEMOLA_PROTECTED_PUSH=1 case_ REJECT "K fast-forward of main with the override, commit by someone@example.com" origin bad:main
# Creating env/dev from main on a remote that lacks it.
git -c core.hooksPath=/dev/null push -q origin :env/dev
SEMOLA_PROTECTED_PUSH=1 case_ ACCEPT "L creating env/dev from main with the override" origin origin/main:refs/heads/env/dev
case_ REJECT "M creating env/dev without the override" origin origin/main:refs/heads/env/dev

if (( fails )); then echo "prepush guard: unexpected results"; exit 1; fi
echo "prepush guard: all cases as expected"
