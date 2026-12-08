#!/usr/bin/env bash
# Usage: test_prepush.sh <hook-file>   Runs 3 dry-run push scenarios in a throwaway clone.
set -u
HOOK="$(realpath "$1")"; S="$(dirname "$(realpath "$0")")"; C="$S/clone"
rm -rf "$C"; R="$(git -C "$S" rev-parse --show-toplevel)"; git clone -q "$R" "$C"; cd "$C"
git remote set-url origin https://github.com/arena-matteo/semola-code.git; git fetch -q origin
mkdir -p .t; cp "$HOOK" .t/pre-push; chmod +x .t/pre-push
git config core.hooksPath .t; git config user.name semola; git config user.email 48468119+arena-matteo@users.noreply.github.com
res() { if git push --dry-run origin "$1" >/dev/null 2>"$S/err.txt"; then echo "ACCEPT  $2"; else echo "REJECT  $2 :: $(grep -m1 pre-push "$S/err.txt")"; fi; }
git checkout -q -B chore/m0-tauri-scaffold origin/chore/m0-tauri-scaffold
git merge -q --no-edit origin/main
res HEAD:refs/heads/chore/m0-tauri-scaffold "A existing branch + merge of main (GitHub squash commit already published)  [expect ACCEPT]"
echo x > t.txt; git add t.txt; git -c user.email=someone@example.com commit -q -m "chore: add test file"
res HEAD:refs/heads/chore/m0-tauri-scaffold "B existing branch + new commit by someone@example.com  [expect REJECT]"
git checkout -q -B probe origin/main; echo y > t2.txt; git add t2.txt; git -c user.email=someone@example.com commit -q -m "chore: add probe file"
res HEAD:refs/heads/probe-new "C new branch + commit by someone@example.com  [expect REJECT]"
git checkout -q -B ok origin/main; echo z > t3.txt; git add t3.txt; git commit -q -m "chore: add ok file"
res HEAD:refs/heads/ok-new "D new branch + no-reply commit  [expect ACCEPT]"
cd /; rm -rf "$C" "$S/err.txt"
