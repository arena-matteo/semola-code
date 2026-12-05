"""One-off re-chain for m0-activity-log S1 (plan r2, THINK.r2.md).

1. `git mv` the 4 tracked evidence logs to `.txt`.
2. Rewrite references to them in the m0-tauri-scaffold and m0-portable-data-dir records.
3. Replace every SHA-256 equal to the committed (HEAD) digest of a file whose content changed by
   its new digest, repeating until nothing changes (hashes are chained, so changes cascade).
4. Write the old -> new digest map as JSON.

Run from the repository root: python3 WORKFLOW_HANDOFFS/m0-activity-log/rehash/rehash.py <map.json>
"""

import hashlib
import json
import re
import subprocess
import sys

T01 = "WORKFLOW_HANDOFFS/m0-tauri-scaffold"
T02 = "WORKFLOW_HANDOFFS/m0-portable-data-dir"
RENAMES = [
    f"{T01}/evidence/launch",
    f"{T02}/evidence/launch-default",
    f"{T02}/evidence/launch-cli",
    f"{T02}/evidence/launch-env",
]
REFERENCE = re.compile(r"(launch(?:-default|-cli|-env|-\*)?)\.log\b")


def git(*args, binary=False):
    return subprocess.run(["git", *args], capture_output=True, check=True, text=not binary).stdout


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main(map_path: str) -> None:
    tracked = [p for p in git("ls-files", T01, T02).splitlines() if p]
    renamed = {p + ".log": p + ".txt" for p in RENAMES}
    committed = {renamed.get(p, p): digest(git("show", f"HEAD:{p}", binary=True)) for p in tracked}
    for old, new in renamed.items():
        git("mv", old, new)
    current = list(committed)
    texts = []
    for p in current:
        try:
            text = open(p, "rb").read().decode("utf-8")
        except UnicodeDecodeError:
            continue
        if p.endswith(".txt") and p in renamed.values():
            continue
        texts.append(p)
        fixed = REFERENCE.sub(r"\1.txt", text)
        if fixed != text:
            open(p, "wb").write(fixed.encode("utf-8"))
    latest = dict(committed)
    for _ in range(100):
        changed = {}
        for p in current:
            now = digest(open(p, "rb").read())
            if now != latest[p]:
                changed[latest[p]] = now
                latest[p] = now
        if not changed:
            break
        for p in texts:
            text = open(p, "rb").read().decode("utf-8")
            fixed = text
            for old, new in changed.items():
                fixed = fixed.replace(old, new)
            if fixed != text:
                open(p, "wb").write(fixed.encode("utf-8"))
    else:
        sys.exit("no fixpoint after 100 rounds")
    rows = {
        p: {"before": committed[p], "after": latest[p]}
        for p in sorted(current)
        if committed[p] != latest[p] or p in renamed.values()
    }
    with open(map_path, "w") as f:
        json.dump({"renamed": renamed, "digests": rows}, f, indent=2)
        f.write("\n")
    print(f"renamed {len(renamed)}, changed {sum(r['before'] != r['after'] for r in rows.values())}")


if __name__ == "__main__":
    main(sys.argv[1])
