"""Release manifest of the template: ``MANIFEST.json`` (standard library only, Python >= 3.9).

``build_manifest`` lists every classified file of the template with its role, newline-normalised SHA-256 and
size; ``check_manifest`` reports files that are stale, missing or not listed. The install engine reads the
manifest to know what to install; it never trusts it blindly (see ``validate_manifest``).
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from wflib.common import (
    WfError,
    normalize_newlines,
    normalized_sha256_bytes,
    sha256_bytes,
    write_text_atomic,
)
from wflib.layout import clean_rel

MANIFEST_NAME = "MANIFEST.json"
MANIFEST_VERSION = 1
KNOWN_VERSIONS_PATH = "history/known-versions.json"

ROLES = ("agent", "instruction", "skill", "doc", "meta", "example", "history", "ci")
INSTALL_ROLES = ("agent", "instruction", "skill")
# Role -> (top-level directory that must hold it, or None for root-level files).
ROLE_DIRS = {"agent": "agents", "instruction": "instructions", "skill": "skills"}

DOC_FILES = (
    "README.md", "ARCHITECTURE.md", "INDEX.md", "QUICKSTART.md", "OPERATIONS_GUIDE.md",
    "INTEGRATED_FLOW_EXAMPLE.md", "CHANGELOG.md", "ADOPTION_GUIDE.md", "UPGRADE_GUIDE.md",
)
META_FILES = ("VERSION", "requirements.txt", ".gitignore")
EXAMPLE_FILE = "project-context" + ".example.md"
SKIP_DIRS = frozenset({".git", ".agent-workflow", "WORKFLOW_HANDOFFS", "__pycache__"})
JUNK_FILES = frozenset({".DS_Store", "Thumbs.db", "desktop.ini"})
TEXT_EXTENSIONS = (".md", ".py", ".json", ".txt", ".yml", ".yaml", ".toml", ".cfg", ".ini")
TEXT_NAMES = frozenset({"VERSION", ".gitignore"})


def is_text_path(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return name in TEXT_NAMES or name.lower().endswith(TEXT_EXTENSIONS)


def classify(rel: str) -> Optional[str]:
    """Role of a template-relative POSIX path, or ``None`` when the file is not part of the release."""
    parts = rel.split("/")
    name = parts[-1]
    if MANIFEST_NAME == rel or name in JUNK_FILES or any(part in SKIP_DIRS for part in parts[:-1]):
        return None
    if len(parts) == 2 and parts[0] == "agents" and name.endswith(".agent.md"):
        return "agent"
    if len(parts) == 2 and parts[0] == "instructions" and name.endswith(".instructions.md"):
        return "instruction"
    if parts[0] == "skills" and len(parts) >= 2:
        return None if name.endswith((".pyc", ".new")) else "skill"
    if len(parts) == 1:
        if name in DOC_FILES:
            return "doc"
        if name == EXAMPLE_FILE:
            return "example"
        if name in META_FILES:
            return "meta"
    if len(parts) >= 3 and parts[0] == ".github" and parts[1] == "workflows":
        return "ci"
    if parts[0] == "history" and len(parts) >= 2:
        return "history"
    return None


def iter_source_files(root: Path) -> Iterator[str]:
    """Template-relative POSIX paths of all regular files (symlinks skipped), in sorted order."""
    base = str(root)
    for current, dirnames, filenames in os.walk(base, followlinks=False):
        dirnames[:] = sorted(
            name for name in dirnames if name not in SKIP_DIRS and not os.path.islink(os.path.join(current, name))
        )
        for filename in sorted(filenames):
            full = os.path.join(current, filename)
            if os.path.islink(full):
                continue
            yield Path(full).relative_to(root).as_posix()


def read_version(root: Path) -> str:
    version_file = root / "VERSION"
    if not version_file.is_file():
        raise WfError("%s has no VERSION file; it is not a template checkout" % root)
    version = version_file.read_text(encoding="utf-8-sig").strip()
    if not version:
        raise WfError("VERSION is empty in %s" % root)
    return version


def load_obsolete(root: Path) -> List[Dict[str, Any]]:
    """The ``obsolete`` list of ``history/known-versions.json`` (empty when the file is absent)."""
    path = root / KNOWN_VERSIONS_PATH
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise WfError("%s is not readable JSON: %s" % (KNOWN_VERSIONS_PATH, error)) from error
    entries = data.get("obsolete", []) if isinstance(data, dict) else []
    if not isinstance(entries, list):
        raise WfError("%s: 'obsolete' must be a list" % KNOWN_VERSIONS_PATH)
    result: List[Dict[str, Any]] = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
            raise WfError("%s: obsolete entry #%d needs a 'path'" % (KNOWN_VERSIONS_PATH, index))
        try:
            clean_rel(entry["path"], "obsolete path")
        except ValueError as error:
            raise WfError("%s: %s" % (KNOWN_VERSIONS_PATH, error)) from error
        result.append(dict(entry))
    return result


def build_manifest(src_root: Any) -> Dict[str, Any]:
    """Manifest of the template checkout at ``src_root`` (deterministic: sorted by path, no timestamps)."""
    root = Path(src_root).resolve()
    if not root.is_dir():
        raise WfError("template folder not found: %s" % src_root)
    files: List[Dict[str, Any]] = []
    for rel in sorted(iter_source_files(root)):
        role = classify(rel)
        if role is None:
            continue
        data = (root / rel).read_bytes()
        entry: Dict[str, Any] = {"path": rel, "role": role, "install": role in INSTALL_ROLES}
        if is_text_path(rel):
            entry["sha256"] = normalized_sha256_bytes(data)
            entry["bytes"] = len(normalize_newlines(data))
        else:
            entry["sha256"] = sha256_bytes(data)
            entry["bytes"] = len(data)
            entry["binary"] = True
        files.append(entry)
    return {
        "manifest_version": MANIFEST_VERSION,
        "method_version": read_version(root),
        "files": files,
        "obsolete": load_obsolete(root),
    }


def dumps_manifest(manifest: Dict[str, Any]) -> str:
    return json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"


def write_manifest(src_root: Any) -> Path:
    root = Path(src_root).resolve()
    target = root / MANIFEST_NAME
    write_text_atomic(target, dumps_manifest(build_manifest(root)), "\n")
    return target


def validate_manifest(manifest: Any) -> Dict[str, Any]:
    """Structural validation of a loaded manifest (safe paths, consistent roles); returns it or raises ``WfError``."""
    if not isinstance(manifest, dict):
        raise WfError("%s must be a JSON object" % MANIFEST_NAME)
    if manifest.get("manifest_version") != MANIFEST_VERSION:
        raise WfError("%s: unsupported manifest_version %r" % (MANIFEST_NAME, manifest.get("manifest_version")))
    if not isinstance(manifest.get("method_version"), str) or not manifest["method_version"].strip():
        raise WfError("%s: method_version is missing" % MANIFEST_NAME)
    files = manifest.get("files")
    if not isinstance(files, list):
        raise WfError("%s: 'files' must be a list" % MANIFEST_NAME)
    seen = set()
    for index, entry in enumerate(files):
        where = "%s: files[%d]" % (MANIFEST_NAME, index)
        if not isinstance(entry, dict):
            raise WfError("%s must be an object" % where)
        raw_path = entry.get("path")
        try:
            rel = clean_rel(raw_path, "%s path" % where)
        except ValueError as error:
            raise WfError(str(error)) from error
        if rel != raw_path:
            raise WfError("%s: path %r is not a normalised relative POSIX path" % (where, raw_path))
        if rel in seen:
            raise WfError("%s: duplicate path %s" % (where, rel))
        seen.add(rel)
        role = entry.get("role")
        if role not in ROLES:
            raise WfError("%s: unknown role %r for %s" % (where, role, rel))
        if entry.get("install") is not (role in INSTALL_ROLES):
            raise WfError("%s: 'install' must be %s for role %s (%s)" % (where, role in INSTALL_ROLES, role, rel))
        directory = ROLE_DIRS.get(role)
        if directory is not None and not rel.startswith(directory + "/"):
            raise WfError("%s: a %s file must live in %s: %s" % (where, role, directory, rel))
        sha = entry.get("sha256")
        if not isinstance(sha, str) or len(sha) != 64 or any(ch not in "0123456789abcdef" for ch in sha):
            raise WfError("%s: sha256 of %s is not a lowercase hex digest" % (where, rel))
    obsolete = manifest.get("obsolete", [])
    if not isinstance(obsolete, list):
        raise WfError("%s: 'obsolete' must be a list" % MANIFEST_NAME)
    for index, entry in enumerate(obsolete):
        if not isinstance(entry, dict):
            raise WfError("%s: obsolete[%d] must be an object" % (MANIFEST_NAME, index))
        try:
            clean_rel(entry.get("path"), "%s: obsolete[%d] path" % (MANIFEST_NAME, index))
        except ValueError as error:
            raise WfError(str(error)) from error
    return manifest


def load_manifest(src_root: Any) -> Dict[str, Any]:
    path = Path(src_root) / MANIFEST_NAME
    if not path.is_file():
        raise WfError("%s not found in %s (run `wf manifest --write` in the template)" % (MANIFEST_NAME, src_root))
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise WfError("%s is not readable JSON: %s" % (MANIFEST_NAME, error)) from error
    return validate_manifest(data)


def diff_manifests(recorded: Dict[str, Any], fresh: Dict[str, Any]) -> List[str]:
    """Human-readable differences between a recorded manifest and a freshly built one (empty = identical)."""
    problems: List[str] = []
    if recorded.get("manifest_version") != fresh.get("manifest_version"):
        problems.append("manifest_version differs: %r (recorded) vs %r" % (recorded.get("manifest_version"), fresh.get("manifest_version")))
    if recorded.get("method_version") != fresh.get("method_version"):
        problems.append("stale: method_version %r in %s but VERSION is %r" % (
            recorded.get("method_version"), MANIFEST_NAME, fresh.get("method_version")))
    old = {entry.get("path"): entry for entry in recorded.get("files", []) if isinstance(entry, dict)}
    new = {entry["path"]: entry for entry in fresh["files"]}
    for path in sorted(set(old) - set(new)):
        problems.append("missing: %s is listed in %s but not present in the template" % (path, MANIFEST_NAME))
    for path in sorted(set(new) - set(old)):
        problems.append("extra: %s is not listed in %s" % (path, MANIFEST_NAME))
    for path in sorted(set(old) & set(new)):
        changed = [key for key in ("role", "install", "sha256", "bytes", "binary") if old[path].get(key) != new[path].get(key)]
        if changed:
            problems.append("stale: %s (%s differ)" % (path, ", ".join(changed)))
    if recorded.get("obsolete", []) != fresh.get("obsolete", []):
        problems.append("stale: the obsolete list differs from %s" % KNOWN_VERSIONS_PATH)
    return problems


def check_manifest(src_root: Any) -> List[str]:
    """Problems of ``MANIFEST.json`` in ``src_root`` (stale, missing or extra files); empty when it is current."""
    root = Path(src_root).resolve()
    path = root / MANIFEST_NAME
    if not path.is_file():
        return ["missing: %s does not exist (run `wf manifest --write`)" % MANIFEST_NAME]
    try:
        recorded = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        return ["stale: %s is not readable JSON: %s" % (MANIFEST_NAME, error)]
    if not isinstance(recorded, dict):
        return ["stale: %s is not a JSON object" % MANIFEST_NAME]
    try:
        fresh = build_manifest(root)
    except WfError as error:
        return [str(error)]
    return diff_manifests(recorded, fresh)
