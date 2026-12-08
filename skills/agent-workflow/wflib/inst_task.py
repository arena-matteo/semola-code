"""``wf adopt-task``: evidence pack of the current state of the work for a task started on existing work.

The pack is written under ``WORKFLOW_HANDOFFS/<slug>/context/`` (``as-is.json`` plus a short ``as-is.md``). It is
read-only for the project: only those two new files are created, existing files are never overwritten.

With git the pack records the branch, the commits since ``--base`` and the changed files. Without git (a folder of
documents, an export, a plain download) it records a filesystem snapshot instead - the most recently modified files
first, capped, with size and modification time - and says so: "no git history available".
"""
from __future__ import annotations

import json
import os
import re
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

from wflib.common import STATE_DIR, WORKFLOW_DIR, WfError, require_slug, run_git, sha256_file, task_dir, utc_now, write_bytes_atomic
from wflib.discovery import METHOD_DIRS, VENDOR_DIR_NAMES, discover, managed_paths
from wflib.inst_fs import dest_path, is_link_like, safe_rel

MAX_COMMITS = 50
MAX_DIFF_FILES = 200
MAX_KEY_FILES = 30
MAX_DIRTY_FILES = 200
MAX_OUTLINE = 300
MAX_SNAPSHOT_FILES = 200
MAX_SNAPSHOT_SCAN = 20000
MAX_HASH_BYTES = 256 * 1024 * 1024
AS_IS_JSON = "as-is.json"
AS_IS_MD = "as-is.md"
NO_HISTORY = "no git history available"


def _git(root: Path, *args: str) -> Optional[str]:
    result = run_git(root, *args)
    return result[1] if result is not None and result[0] == 0 else None


def valid_ref(ref: str) -> bool:
    """A git ref/revision that cannot be mistaken for an option and has no control characters."""
    return bool(ref) and len(ref) <= 200 and not ref.startswith("-") and not re.search(r"[\x00-\x20\x7f]", ref)


def _dirty_files(root: Path) -> List[str]:
    output = _git(root, "--no-optional-locks", "status", "--porcelain=v1", "-z", "--", ".")
    if not output:
        return []
    entries = output.split("\0")
    files: List[str] = []
    index = 0
    while index < len(entries):
        entry = entries[index]
        index += 1
        if len(entry) < 4:
            continue
        status, path = entry[:2], entry[3:]
        if status[0] in "RC":
            index += 1  # the original name of a rename/copy follows
        files.append(path)
    return files


def _git_section(root: Path, base: Optional[str], facts: Dict[str, Any]) -> Dict[str, Any]:
    section: Dict[str, Any] = {
        "is_repo": facts["is_repo"], "branch": facts.get("branch"), "head": facts.get("head"),
        "dirty_count": facts.get("dirty_count"), "dirty_files": [], "dirty_truncated": False, "base": base,
        "base_commit": None, "commits_since_base": [], "commits_truncated": False, "diffstat": [], "diffstat_truncated": False,
        "diff_against": None,
    }
    if not facts["is_repo"]:
        section["note"] = NO_HISTORY
        return section
    dirty = _dirty_files(root)
    section["dirty_files"] = dirty[:MAX_DIRTY_FILES]
    section["dirty_truncated"] = len(dirty) > MAX_DIRTY_FILES
    reference = None
    if base is not None:
        if not valid_ref(base):
            raise WfError("--base %r is not a usable git reference" % base)
        resolved = _git(root, "rev-parse", "--verify", "--quiet", base + "^{commit}")
        if not resolved or not resolved.strip():
            raise WfError("--base %s does not resolve to a commit in this repository" % base)
        section["base_commit"] = resolved.strip()
        reference = resolved.strip()
        log = _git(root, "log", "--format=%h%x09%s", "-n", str(MAX_COMMITS + 1), reference + "..HEAD")
        commits = [line for line in (log or "").splitlines() if line.strip()]
        section["commits_truncated"] = len(commits) > MAX_COMMITS
        for line in commits[:MAX_COMMITS]:
            short, _, subject = line.partition("\t")
            section["commits_since_base"].append({"commit": short, "subject": subject})
    elif facts.get("head"):
        reference = "HEAD"
    if reference is not None:
        stat = _git(root, "-c", "core.quotepath=false", "diff", "--numstat", reference, "--", ".")
        rows = []
        for line in (stat or "").splitlines():
            parts = line.split("\t", 2)
            if len(parts) == 3:
                rows.append({"path": parts[2], "added": None if parts[0] == "-" else int(parts[0]), "deleted": None if parts[1] == "-" else int(parts[1])})
        section["diffstat"] = rows[:MAX_DIFF_FILES]
        section["diffstat_truncated"] = len(rows) > MAX_DIFF_FILES
        section["diff_against"] = base if base is not None else "HEAD"
    return section


def _iso(timestamp: float) -> str:
    try:
        return datetime.fromtimestamp(timestamp, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (OverflowError, OSError, ValueError):
        return "unknown"


def _snapshot(root: Path, skip_paths: List[str], managed: frozenset = frozenset()) -> Dict[str, Any]:
    """Most recently modified files first (capped): the substitute for a change history when there is no git.

    The files the method itself installed (``managed``) are left out: they are not the project's work.
    """
    skip = {item.strip("/") for item in skip_paths if item.strip("/")}
    found: List[Tuple[int, str, int, float]] = []
    scanned = 0
    truncated = False
    queue: Deque[Tuple[str, str]] = deque([(str(root), "")])
    while queue and not truncated:
        current, rel = queue.popleft()
        try:
            with os.scandir(current) as iterator:
                entries = sorted(iterator, key=lambda item: item.name)
        except OSError:
            continue
        for entry in entries:
            try:
                child = entry.name if not rel else rel + "/" + entry.name
                if entry.is_dir(follow_symlinks=False):
                    if is_link_like(entry.path) or entry.name in VENDOR_DIR_NAMES or child in skip:
                        continue
                    queue.append((entry.path, child))
                elif entry.is_file(follow_symlinks=False):
                    if child in managed:
                        continue
                    if scanned >= MAX_SNAPSHOT_SCAN:
                        truncated = True
                        break
                    info = entry.stat(follow_symlinks=False)
                    scanned += 1
                    found.append((info.st_mtime_ns, child, info.st_size, info.st_mtime))
            except OSError:
                continue
    found.sort(key=lambda item: (-item[0], item[1]))
    return {
        "source": "filesystem",
        "note": NO_HISTORY + ": the files are listed most recently modified first; this is a snapshot, not a record of changes",
        "scanned": scanned, "truncated": truncated, "limit": MAX_SNAPSHOT_FILES,
        "files": [{"path": rel, "bytes": size, "modified": _iso(mtime)} for _ns, rel, size, mtime in found[:MAX_SNAPSHOT_FILES]],
    }


def _outline(root: Path, skip: List[str]) -> List[str]:
    lines: List[str] = []
    skipped = set(skip) | set(VENDOR_DIR_NAMES) | set(METHOD_DIRS)
    try:
        top = sorted(os.listdir(str(root)))
    except OSError:
        return lines
    for name in top:
        path = root / name
        if name in skipped or is_link_like(path):
            continue
        if path.is_dir():
            lines.append(name + "/")
            try:
                children = sorted(os.listdir(str(path)))
            except OSError:
                continue
            for child in children:
                if child in VENDOR_DIR_NAMES or is_link_like(path / child):
                    continue
                lines.append("%s/%s%s" % (name, child, "/" if (path / child).is_dir() else ""))
        else:
            lines.append(name)
        if len(lines) >= MAX_OUTLINE:
            break
    return lines[:MAX_OUTLINE]


def _expand(root: Path, rel: str, limit: int, skip: frozenset = frozenset()) -> List[str]:
    path = dest_path(root, rel)
    if path.is_file():
        return [] if rel in skip else [rel]
    found: List[str] = []
    if path.is_dir():
        for current, dirnames, filenames in os.walk(str(path), followlinks=False):
            dirnames[:] = sorted(name for name in dirnames if name not in VENDOR_DIR_NAMES and not is_link_like(os.path.join(current, name)))
            for filename in sorted(filenames):
                full = Path(current) / filename
                if is_link_like(full):
                    continue
                item = full.relative_to(root).as_posix()
                if item in skip:
                    continue
                found.append(item)
                if len(found) >= limit:
                    return found
    return found


def _explicit_paths(root: Path, values: List[str]) -> List[str]:
    result: List[str] = []
    for value in values:
        candidate = Path(value)
        if candidate.is_absolute():
            try:
                rel = candidate.resolve().relative_to(root).as_posix()
            except ValueError:
                raise WfError("--paths %s is outside the project folder" % value) from None
        else:
            rel = safe_rel(value.replace("\\", "/"), "--paths entry")
        if not dest_path(root, rel).exists():
            raise WfError("--paths %s does not exist" % value)
        result.append(rel)
    return result


def _digest(path: Path) -> Dict[str, Any]:
    info = path.stat()
    entry: Dict[str, Any] = {"sha256": None, "bytes": info.st_size, "modified": _iso(info.st_mtime)}
    if info.st_size > MAX_HASH_BYTES:
        entry["skipped"] = "larger than %d MiB: not hashed" % (MAX_HASH_BYTES // (1024 * 1024))
    else:
        entry["sha256"] = sha256_file(path)
    return entry


def _key_files(root: Path, requested: List[str], changed: List[str], recent: List[str], fallback: List[str],
               managed: frozenset = frozenset()) -> Dict[str, Any]:
    """Digests of up to ``MAX_KEY_FILES`` files; the files the method installed are only listed when named with ``--paths``."""
    if requested:
        sources, origin, skip = _explicit_paths(root, requested), "paths", frozenset()
    elif changed:
        sources, origin, skip = changed, "changed files", managed
    elif recent:
        sources, origin, skip = recent, "most recently modified files", managed
    else:
        sources, origin, skip = fallback, "project manifests", managed
    files: List[str] = []
    blocked = {".git", WORKFLOW_DIR, STATE_DIR} if requested else set(VENDOR_DIR_NAMES)  # vendored folders only when named
    for rel in sources:
        if rel.endswith("/"):
            rel = rel.rstrip("/")
        if rel.split("/")[0] in blocked:
            continue
        try:
            files.extend(_expand(root, rel, MAX_KEY_FILES, skip))
        except WfError:
            continue
    unique = list(dict.fromkeys(files))
    entries = []
    for rel in unique[:MAX_KEY_FILES]:
        path = dest_path(root, rel)
        if path.is_file():
            try:
                entries.append(dict({"path": rel}, **_digest(path)))
            except OSError:
                continue
    return {"files": entries, "truncated": len(unique) > MAX_KEY_FILES, "source": origin}


def collect(root: Path, base: Optional[str], note: Optional[str], paths: Optional[List[str]], slug: str) -> Dict[str, Any]:
    discovery = discover(root)
    managed = managed_paths(root)
    git = _git_section(root, base, discovery["git"])
    has_git = bool(git["is_repo"])
    warnings: List[str] = list(discovery.get("warnings") or [])
    if base is not None and not has_git:
        warnings.append("--base %s was ignored: %s" % (base, NO_HISTORY))
    changed = [item for item in list(git["dirty_files"]) + [row["path"] for row in git["diffstat"]] if item not in managed]
    snapshot = None if has_git else _snapshot(root, discovery["protected_paths"], managed)
    fallback: List[str] = []
    readme = (discovery.get("docs") or {}).get("readme")
    if readme:
        fallback.append(readme)
    fallback.extend(discovery.get("build_files") or [])
    for stack in discovery["stacks"]:
        fallback.extend(item for item in stack["evidence"] if "/" not in item and "(" not in item and (root / item).is_file())
    checks = [
        {"stack": stack["id"], "id": check["id"], "command": check["command"], "confidence": check["confidence"], "note": check["note"]}
        for stack in discovery["stacks"] for check in stack["checks"]
    ]
    return {
        "schema": 1,
        "kind": "as-is",
        "task_slug": slug,
        "generated_at": utc_now(),
        "note": (note or "")[:2000],
        "history": {"git": has_git, "message": "git history available" if has_git else NO_HISTORY},
        "git": git,
        "snapshot": snapshot,
        "warnings": warnings,
        "outline": _outline(root, [item.rstrip("/") for item in discovery["protected_paths"]]),
        "test_dirs": discovery["test_dirs"],
        "census": discovery.get("census"),
        "ci": discovery.get("ci") or [],
        "checks": checks,
        "protected_paths": discovery["protected_paths"],
        "ai_files": discovery["ai_files"],
        "key_files": _key_files(
            root, list(paths or []), list(dict.fromkeys(changed)),
            [item["path"] for item in (snapshot or {}).get("files", [])], list(dict.fromkeys(fallback)), managed),
        "limits": {
            "commits": MAX_COMMITS, "diffstat_files": MAX_DIFF_FILES, "key_files": MAX_KEY_FILES, "outline_entries": MAX_OUTLINE,
            "snapshot_files": MAX_SNAPSHOT_FILES, "snapshot_scan": MAX_SNAPSHOT_SCAN,
        },
    }


def render_summary(evidence: Dict[str, Any]) -> str:
    git = evidence["git"]
    lines = ["# As-is evidence: %s" % evidence["task_slug"], "", "Generated %s by `wf adopt-task` (read-only for the project)." % evidence["generated_at"]]
    if evidence["note"]:
        lines += ["", "Note: " + evidence["note"]]
    lines += ["", "## History", ""]
    if git["is_repo"]:
        lines.append("- Branch `%s`, HEAD `%s`, %s uncommitted entries" % (git["branch"], (git["head"] or "none")[:12], git["dirty_count"]))
        if git["base"]:
            lines.append("- Base `%s` (%s): %d commit(s) since%s" % (
                git["base"], (git["base_commit"] or "")[:12], len(git["commits_since_base"]), " (list truncated)" if git["commits_truncated"] else ""))
            lines += ["  - `%s` %s" % (item["commit"], item["subject"]) for item in git["commits_since_base"][:10]]
        if git["diffstat"]:
            lines.append("- Changed files against %s: %d%s" % (git["diff_against"], len(git["diffstat"]), " (truncated)" if git["diffstat_truncated"] else ""))
            lines += ["  - `%s` +%s -%s" % (row["path"], row["added"], row["deleted"]) for row in git["diffstat"][:15]]
    else:
        lines.append("- Not a git repository (%s): the evidence is a filesystem snapshot, not a record of changes." % NO_HISTORY)
    for item in evidence.get("warnings") or []:
        lines.append("- Warning: %s" % item)
    snapshot = evidence.get("snapshot")
    if snapshot:
        lines += ["", "## Most recently modified files (newest first)", ""]
        lines += ["- `%s` (%d bytes, %s)" % (item["path"], item["bytes"], item["modified"]) for item in snapshot["files"][:25]]
        if snapshot["truncated"]:
            lines.append("- The scan stopped after %d files." % snapshot["scanned"])
        elif len(snapshot["files"]) >= snapshot["limit"]:
            lines.append("- Only the newest %d of %d files are listed (full list in as-is.json)." % (snapshot["limit"], snapshot["scanned"]))
    lines += ["", "## Structure", ""] + ["- `%s`" % item for item in evidence["outline"][:40]]
    lines += ["", "## Tests and checks", ""]
    lines.append("- Test folders: " + (", ".join("`%s`" % item for item in evidence["test_dirs"][:8]) if evidence["test_dirs"] else "none found"))
    lines.append("- CI configuration: " + (", ".join("`%s`" % item for item in evidence["ci"][:4]) if evidence["ci"] else "none found"))
    for check in evidence["checks"][:8]:
        lines.append("- `%s` (%s, confidence %s)" % (check["command"], check["stack"], check["confidence"]))
    if not evidence["checks"]:
        lines.append("- Checks: no automated checks detected: define them, or use observation criteria with a precise checklist.")
    lines += ["", "## Key files (%s; SHA-256 in as-is.json)" % evidence["key_files"]["source"], ""]
    lines += ["- `%s`" % item["path"] for item in evidence["key_files"]["files"][:30]]
    lines.append("")
    return "\n".join(lines)


def adopt_task(target: Any, slug: str, base: Optional[str] = None, note: Optional[str] = None,
               paths: Optional[List[str]] = None) -> Dict[str, Any]:
    """Create the evidence pack of task ``slug``; refuses to overwrite and never modifies project files."""
    root = Path(target).resolve()
    if not root.is_dir():
        raise WfError("target folder not found: %s" % target)
    slug = require_slug(slug)
    folder = task_dir(root, slug)
    context_rel = "%s/%s/context" % (WORKFLOW_DIR, slug)
    json_path = dest_path(root, context_rel + "/" + AS_IS_JSON)
    md_path = dest_path(root, context_rel + "/" + AS_IS_MD)
    for path in (json_path, md_path):
        if path.exists():
            raise WfError("refusing to overwrite %s" % path.relative_to(root).as_posix())
    evidence = collect(root, base, note, paths, slug)
    folder.joinpath("context").mkdir(parents=True, exist_ok=True)
    write_bytes_atomic(md_path, render_summary(evidence).encode("utf-8"))
    write_bytes_atomic(json_path, (json.dumps(evidence, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    return {
        "slug": slug, "directory": context_rel, "files": [context_rel + "/" + AS_IS_JSON, context_rel + "/" + AS_IS_MD],
        "key_files": len(evidence["key_files"]["files"]), "commits": len(evidence["git"]["commits_since_base"]),
        "changed_files": len(evidence["git"]["diffstat"]), "git": evidence["git"]["is_repo"],
        "snapshot_files": len((evidence["snapshot"] or {}).get("files", [])), "history": evidence["history"]["message"],
    }
