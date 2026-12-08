"""Redact local home paths from the agent-workflow-2-upgrade records and re-chain their hashes.

redact-home-paths S1 (owner decision: "Redact and re-chain everything"). Standard library only.
Usage (from the repository root): python WORKFLOW_HANDOFFS/redact-home-paths/rechain.py
Replaces the two paths, then, until nothing changes, replaces the sha256 cited for of every changed file
with its new sha256 in every file of the task folder. Prints "<file> <old> -> <new>" per file.
"""
import hashlib
import sys
from pathlib import Path

FOLDER = Path("WORKFLOW_HANDOFFS/agent-workflow-2-upgrade")
HOME = "/home/" + "semola" + "/Documents/workspace/"
REPLACEMENTS = ((HOME + "agent-workflow2.0.0", "<template>"), (HOME + "semola-code", "<repo>"))


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> int:
    files = sorted(p for p in FOLDER.rglob("*") if p.is_file() and p.suffix in {".json", ".md", ".txt"})
    original = {p: p.read_bytes() for p in files}
    current = dict(original)
    for p in files:
        text = current[p].decode("utf-8")
        for old, new in REPLACEMENTS:
            text = text.replace(old, new)
        current[p] = text.encode("utf-8")
    # cited[p]: the sha256 of p as the other files cite it now (the original at first).
    cited = {p: sha(original[p]) for p in files}
    for _ in range(len(files) + 1):
        pairs = {cited[p]: sha(current[p]) for p in files if cited[p] != sha(current[p])}
        if not pairs:
            break
        for p in files:
            text = current[p].decode("utf-8")
            for old, new in pairs.items():
                text = text.replace(old, new)
            current[p] = text.encode("utf-8")
        cited = {p: pairs.get(cited[p], cited[p]) for p in files}
    else:
        print("hash chain did not settle", file=sys.stderr)
        return 1
    for p in files:
        if current[p] != original[p]:
            p.write_bytes(current[p])
            print(f"{p.as_posix()} {sha(original[p])} -> {sha(current[p])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
