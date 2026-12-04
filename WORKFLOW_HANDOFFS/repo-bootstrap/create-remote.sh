#!/usr/bin/env bash
# Create the GitHub remote for Semola Code and push main.
VISIBILITY="private"   # private | public | internal
REPO_NAME="semola-code"
set -euo pipefail
if gh auth status >/dev/null 2>&1; then
  gh repo create "$REPO_NAME" "--$VISIBILITY" \
    --description "Portable, cross-platform, lightweight code and text editor" \
    --source . --remote origin --push
else
  echo "gh is not authenticated. Manual steps:"
  echo "  1. Create an empty $VISIBILITY repository named $REPO_NAME on https://github.com/new (no README, no license)."
  echo "  2. git remote add origin https://github.com/<user>/$REPO_NAME.git"
  echo "  3. git push -u origin main"
fi
