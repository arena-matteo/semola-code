"""Deterministic, read-only discovery of an existing project (standard library only, Python >= 3.9).

Nothing found in the project is ever executed: project types, check commands and protected paths are *suggestions*
derived from file names and small text probes, always labelled with a confidence. ``git`` is only asked read-only
questions. The result of ``discover`` is a JSON-serialisable dict; ``render_context`` and ``render_report`` turn it
into the draft project context and the adoption/upgrade report.

Project types come from a data-driven registry (``inst_registry`` holds the built-in table, ``inst_match`` the matching
engine). A project may add its own entries in ``.agent-workflow/detectors.json``::

    {"version": 1, "detectors": [
      {"id": "report-pack", "markers": ["*.docx", "templates/*.dotx"], "min_matches": 1,
       "protected_paths": ["build/", "dist/"],
       "checks": [{"id": "lint-docs", "command": "<validate-command>", "confidence": "low", "note": "what it checks"}]}
    ]}

A detector matches when at least ``min_matches`` of its marker globs (relative to the project root) match something.
The file is validated defensively: a bad file or entry becomes a warning, never an error, and nothing in it is run.

For a project that no entry recognises (a folder of documents or spreadsheets, a custom toolchain) the result still
carries a file-kind census, the top-level layout, test-looking folders, CI configuration, build files and docs.
File contents are only read for a few small, named text manifests, never for binary files.
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, Iterable, List, Optional, Set, Tuple

from wflib.common import STATE_DIR, WORKFLOW_DIR, WfError, run_git
from wflib.inst_fs import is_link_like, read_limited
from wflib.inst_match import DETECTORS_FILE, build_index, load_custom_detectors, match_entry, merge_registry
from wflib.inst_registry import BUILTIN_DETECTORS
from wflib.inst_report import KIND_ORDER, render_context, render_report  # noqa: F401  (render_* are the public API of this module)

SCHEMA = 1
MAX_FILES_SCANNED = 20000
MAX_AI_FILES = 300
MAX_TEST_DIRS = 50
MAX_TOP_LEVEL = 60
MAX_CENSUS_EXTENSIONS = 8
TOP_LANGUAGES = 10

# Directory names that never hold project sources, at any depth.
VENDOR_DIR_NAMES = frozenset({
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", ".tox", ".mypy_cache", ".pytest_cache",
    ".ruff_cache", ".gradle", ".idea", ".vs", "bower_components", "Pods", "Carthage", "site-packages",
    ".terraform", ".terragrunt-cache", ".ipynb_checkpoints", ".dart_tool", ".nox", ".eggs", "__pypackages__",
    STATE_DIR, WORKFLOW_DIR,
})
# Directories that belong to the method and must never be listed as protected project paths.
METHOD_DIRS = frozenset({".git", ".github", STATE_DIR, WORKFLOW_DIR})
HIDDEN_TOP_LEVEL = frozenset({".git", STATE_DIR, WORKFLOW_DIR})

LANGUAGE_BY_EXT = {
    ".py": "Python", ".pyw": "Python", ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
    ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript", ".cs": "C#", ".java": "Java",
    ".kt": "Kotlin", ".kts": "Kotlin", ".go": "Go", ".rs": "Rust", ".c": "C", ".h": "C/C++ header",
    ".cpp": "C++", ".cc": "C++", ".cxx": "C++", ".hpp": "C++", ".hh": "C++", ".m": "Objective-C",
    ".mm": "Objective-C++", ".swift": "Swift", ".rb": "Ruby", ".php": "PHP", ".lua": "Lua",
    ".dart": "Dart", ".scala": "Scala", ".sh": "Shell", ".bash": "Shell",
    ".ps1": "PowerShell", ".bat": "Batch", ".cmd": "Batch", ".sql": "SQL", ".html": "HTML", ".htm": "HTML",
    ".css": "CSS", ".scss": "SCSS", ".vue": "Vue", ".svelte": "Svelte", ".cmake": "CMake", ".zig": "Zig",
    ".r": "R", ".jl": "Julia", ".hs": "Haskell", ".ex": "Elixir", ".exs": "Elixir", ".clj": "Clojure",
    ".fs": "F#", ".vb": "Visual Basic", ".pl": "Perl", ".tf": "Terraform", ".hcl": "HCL", ".proto": "Protocol Buffers",
    ".groovy": "Groovy",
}

# Neutral file-kind census: extension -> kind (anything else is "other"); the kind names live in inst_report.
_KIND_EXTENSIONS = {
    "source": set(LANGUAGE_BY_EXT) | {".ipynb"},
    "documents": {
        ".md", ".markdown", ".mdx", ".rst", ".txt", ".adoc", ".asciidoc", ".tex", ".rtf", ".doc", ".docx", ".docm", ".dot",
        ".dotx", ".dotm", ".odt", ".ott", ".pdf", ".ppt", ".pptx", ".pptm", ".pot", ".potx", ".odp", ".pages", ".key",
        ".epub", ".one", ".vsd", ".vsdx", ".xps", ".wpd", ".msg", ".eml",
    },
    "spreadsheets_data": {
        ".xls", ".xlsx", ".xlsm", ".xlsb", ".xlt", ".xltx", ".ods", ".numbers", ".csv", ".tsv", ".parquet", ".feather",
        ".arrow", ".avro", ".orc", ".jsonl", ".ndjson", ".sqlite", ".sqlite3", ".db", ".mdb", ".accdb", ".sav", ".dta",
        ".rds", ".rdata", ".npy", ".npz", ".h5", ".hdf5", ".mat", ".pkl", ".pickle",
    },
    "images_media": {
        ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp", ".svg", ".ico", ".icns", ".psd", ".ai", ".eps",
        ".xcf", ".heic", ".avif", ".raw", ".cr2", ".nef", ".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".wma", ".mid",
        ".midi", ".mp4", ".mov", ".avi", ".mkv", ".webm", ".wmv", ".flv", ".mpg", ".mpeg", ".m4v", ".fbx", ".obj",
        ".blend", ".gltf", ".glb", ".3ds", ".stl", ".dae", ".usd", ".usdz", ".ttf", ".otf", ".woff", ".woff2",
    },
    "config": {
        ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf", ".properties", ".xml", ".plist", ".env", ".lock",
        ".editorconfig", ".csproj", ".fsproj", ".vbproj", ".sln", ".props", ".targets", ".xcconfig", ".gradle",
    },
}
EXTENSION_KIND: Dict[str, str] = {ext: kind for kind, items in _KIND_EXTENSIONS.items() for ext in items}
NAME_KIND = {
    "makefile": "config", "dockerfile": "config", "jenkinsfile": "config", "rakefile": "config", "gemfile": "config",
    "procfile": "config", "justfile": "config", ".gitignore": "config", ".gitattributes": "config",
    ".editorconfig": "config", ".dockerignore": "config", ".npmrc": "config", "license": "documents",
    "readme": "documents", "changelog": "documents", "notice": "documents", "authors": "documents",
}

TEST_DIR_NAMES = frozenset({
    "test", "tests", "__tests__", "spec", "specs", "e2e", "unittests", "unit_tests", "integration_tests", "testing",
})
TEST_DIR_SUFFIXES = (".tests", ".test", "_tests", "_test", "-tests", "-test")

AI_ROOT_FILES = ("AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules")
AI_FILES = (".github/copilot-instructions.md", ".vscode/mcp.json")
AI_DIRS = (
    ".cursor/rules", ".github/instructions", ".github/agents", ".github/prompts", ".github/skills",
    ".github/hooks", ".claude",
)

# (label shown, globs) - the label of a folder ends with a slash.
CI_CONFIGS = (
    (".github/workflows/", (".github/workflows/*.yml", ".github/workflows/*.yaml")),
    (".gitlab-ci.yml", (".gitlab-ci.yml",)),
    ("azure-pipelines.yml", ("azure-pipelines.yml", "azure-pipelines.yaml")),
    ("Jenkinsfile", ("Jenkinsfile",)),
    (".circleci/config.yml", (".circleci/config.yml",)),
    ("bitbucket-pipelines.yml", ("bitbucket-pipelines.yml",)),
    (".travis.yml", (".travis.yml",)),
    ("appveyor.yml", ("appveyor.yml", ".appveyor.yml")),
    (".drone.yml", (".drone.yml",)),
)
BUILD_FILES = (
    "Makefile", "GNUmakefile", "makefile", "justfile", ".justfile", "Taskfile.yml", "Taskfile.yaml", "Rakefile", "build.xml",
    "build.sh", "build.ps1", "build.bat", "build.cmd", "make.bat", "make.ps1", "CMakeLists.txt", "meson.build", "BUILD.bazel",
    "MODULE.bazel", "WORKSPACE", "package.json", "pyproject.toml", "setup.py", "Cargo.toml", "go.mod", "pom.xml",
    "build.gradle", "build.gradle.kts", "build.sbt", "Gemfile", "composer.json", "mix.exs", "pubspec.yaml", "Dockerfile",
    "docker-compose.yml", "compose.yaml", "mkdocs.yml", "tox.ini", "noxfile.py", "*.sln", "*.csproj",
)
DOC_DIR_NAMES = ("docs", "doc", "documentation", "wiki", "manual")


class _Root:
    """Case-insensitive, read-only view of the top level of the project folder."""

    def __init__(self, path: Path) -> None:
        self.path = path
        try:
            self.entries = sorted(os.listdir(str(path)))
        except OSError:
            self.entries = []
        self._lower: Dict[str, str] = {}
        for name in self.entries:
            self._lower.setdefault(name.lower(), name)

    def actual(self, name: str) -> Optional[str]:
        return self._lower.get(name.lower())

    def is_file(self, name: str) -> bool:
        actual = self.actual(name)
        return actual is not None and (self.path / actual).is_file()

    def is_dir(self, name: str) -> bool:
        actual = self.actual(name)
        return actual is not None and (self.path / actual).is_dir() and not is_link_like(self.path / actual)

    def read(self, name: str) -> str:
        actual = self.actual(name)
        return read_limited(self.path / actual) if actual else ""

    def dir_names(self) -> List[str]:
        return [name for name in self.entries if (self.path / name).is_dir() and not is_link_like(self.path / name)]


# --------------------------------------------------------------------------- project types

def detect_stacks(registry: Iterable[Dict[str, Any]], index: Any, root: Path, problems: Optional[List[str]] = None) -> Tuple[List[Dict[str, Any]], Set[str]]:
    """Stacks of every registry entry that matches the project (registry order) and folder names pruned at any depth."""
    stacks: List[Dict[str, Any]] = []
    pruned: Set[str] = set()
    for entry in registry:
        custom = entry.get("source") == "custom"
        try:
            outcome = match_entry(entry, index, root, templated=not custom)
        except Exception as error:  # only a user entry may fail here; it must never stop the discovery
            if not custom:
                raise
            if problems is not None:
                problems.append("%s: detector %s failed (%s: %s); it is ignored" % (DETECTORS_FILE, entry.get("id"), type(error).__name__, error))
            continue
        if outcome is not None:
            stacks.append(outcome[0])
            pruned.update(outcome[1])
    return stacks, pruned


# --------------------------------------------------------------------------- other facts

def gitignore_dirs(root: _Root) -> List[str]:
    """Top-level directories that exist on disk and are named by an entry of ``.gitignore`` (e.g. ``build/``)."""
    text = root.read(".gitignore")
    if not text:
        return []
    names = root.dir_names()
    found = set()
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line[0] in "#!":
            continue
        pattern = line.lstrip("/").rstrip("/")
        if not pattern or "/" in pattern or not pattern.strip("*?."):
            continue
        for name in names:
            if name not in METHOD_DIRS and fnmatch.fnmatchcase(name, pattern):
                found.add(name + "/")
    return sorted(found)


def _has_git_marker(root: Path) -> bool:
    """Cheap pre-check (no process spawned): a ``.git`` entry in the folder or one of its ancestors."""
    return any((candidate / ".git").exists() for candidate in [root] + list(root.parents))


def git_facts(root: Path) -> Dict[str, Any]:
    facts: Dict[str, Any] = {
        "is_repo": False, "at_root": False, "branch": None, "head": None, "dirty_count": 0, "autocrlf": None,
        "gitattributes_has_workflow_rule": _gitattributes_rule(root), "remote": None,
    }
    if not _has_git_marker(root):
        return facts
    inside = run_git(root, "rev-parse", "--is-inside-work-tree", "--show-toplevel")
    lines = inside[1].splitlines() if inside and inside[0] == 0 else []
    if not lines or lines[0].strip() != "true":
        return facts
    facts["is_repo"] = True
    if len(lines) > 1 and lines[1].strip():
        try:
            facts["at_root"] = Path(lines[1].strip()).resolve() == root.resolve()
        except OSError:
            facts["at_root"] = False
    facts["dirty_count"] = None
    status = run_git(root, "--no-optional-locks", "status", "--porcelain=v2", "--branch", "--", ".")
    if status and status[0] == 0:
        dirty = 0
        for line in status[1].splitlines():
            if line.startswith("# branch.head "):
                facts["branch"] = line[len("# branch.head "):].strip() or None
            elif line.startswith("# branch.oid "):
                oid = line[len("# branch.oid "):].strip()
                facts["head"] = None if oid == "(initial)" else oid
            elif line.strip() and not line.startswith("#"):
                dirty += 1
        facts["dirty_count"] = dirty
    configured = run_git(root, "config", "--get-regexp", r"^(core\.autocrlf|remote\.origin\.url)$")
    if configured and configured[0] == 0:
        for line in configured[1].splitlines():
            key, _, value = line.partition(" ")
            if key == "core.autocrlf" and value.strip():
                facts["autocrlf"] = value.strip()
            elif key == "remote.origin.url" and value.strip():
                facts["remote"] = re.sub(r"^([A-Za-z][A-Za-z0-9+.-]*://)[^/@]*@", r"\1", value.strip())
    return facts


def _gitattributes_rule(root: Path) -> bool:
    for line in read_limited(root / ".gitattributes", 65536).splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and WORKFLOW_DIR in stripped and "eol=lf" in stripped:
            return True
    return False


def _managed_paths(root: Path) -> frozenset:
    """Paths listed in ``install.json`` (the files the method itself installed)."""
    try:
        data = json.loads(read_limited(root / STATE_DIR / "install.json", 4 * 1024 * 1024))
    except ValueError:
        return frozenset()
    files = data.get("files") if isinstance(data, dict) else None
    return frozenset(files) if isinstance(files, dict) else frozenset()


managed_paths = _managed_paths


def find_ai_files(root: _Root, exclude: Iterable[str] = ()) -> List[str]:
    """Existing AI instruction files (never the files the method itself installed)."""
    excluded = set(exclude)
    found: List[str] = []
    for name in AI_ROOT_FILES:
        actual = root.actual(name)
        if actual and (root.path / actual).is_file():
            found.append(actual)
    for rel in AI_FILES:
        if (root.path / rel).is_file():
            found.append(rel)
    for rel in AI_DIRS:
        base = root.path / rel
        if not base.is_dir() or is_link_like(base):
            continue
        stack = [(base, rel, 0)]
        while stack and len(found) < MAX_AI_FILES * 2:
            folder, folder_rel, depth = stack.pop()
            try:
                names = sorted(os.listdir(str(folder)))
            except OSError:
                continue
            for name in names:
                child, child_rel = folder / name, folder_rel + "/" + name
                if is_link_like(child):
                    continue
                if child.is_dir():
                    if depth < 5:
                        stack.append((child, child_rel, depth + 1))
                elif child.is_file():
                    found.append(child_rel)
    unique = sorted(dict.fromkeys(path for path in found if path not in excluded))
    return unique[:MAX_AI_FILES]


def _is_test_dir_name(name: str) -> bool:
    lowered = name.lower()
    return lowered in TEST_DIR_NAMES or lowered.endswith(TEST_DIR_SUFFIXES) or (name.endswith("Tests") and len(name) > 5)


def file_kind(name: str) -> str:
    """Neutral kind of a file (see ``KIND_ORDER``) from its name and extension only."""
    lowered = name.lower()
    kind = NAME_KIND.get(lowered)
    if kind is not None:
        return kind
    return EXTENSION_KIND.get(os.path.splitext(lowered)[1], "other")


def scan_tree(root: Path, prune_paths: Iterable[str] = (), max_files: int = MAX_FILES_SCANNED, prune_names: Iterable[str] = ()) -> Dict[str, Any]:
    """One deterministic breadth-first pass (shallow files first): counts, file-kind census and test folders.

    ``prune_paths`` are folders relative to ``root`` that are skipped (generated or protected); ``prune_names`` are
    folder names skipped at any depth. Links are never followed and no file content is read.
    """
    skip_paths = {str(item).strip("/") for item in prune_paths if str(item).strip("/")}
    skip_names = {str(item).lower() for item in prune_names}
    language_counts: Dict[str, int] = {}
    kinds = {kind: {"files": 0, "bytes": 0, "extensions": {}} for kind in KIND_ORDER}
    top_files: Dict[str, int] = {}
    files = size = directories = 0
    test_dirs: List[str] = []
    truncated = False
    queue: Deque[Tuple[str, str, int, str]] = deque([(str(root), "", 0, "")])
    while queue and not truncated:
        current, rel, depth, top = queue.popleft()
        try:
            with os.scandir(current) as iterator:
                entries = sorted(iterator, key=lambda item: item.name)
        except OSError:
            continue
        for entry in entries:
            try:
                name = entry.name
                if entry.is_dir(follow_symlinks=False):
                    if is_link_like(entry.path):
                        continue
                    child = name if not rel else rel + "/" + name
                    if name in VENDOR_DIR_NAMES or name.lower() in skip_names or child in skip_paths:
                        continue
                    directories += 1
                    if depth < 4 and _is_test_dir_name(name) and len(test_dirs) < MAX_TEST_DIRS:
                        test_dirs.append(child)
                    queue.append((entry.path, child, depth + 1, top or name))
                elif entry.is_file(follow_symlinks=False):
                    if files >= max_files:
                        truncated = True
                        break
                    length = entry.stat(follow_symlinks=False).st_size
                    files += 1
                    size += length
                    extension = os.path.splitext(name)[1].lower()
                    group = kinds[file_kind(name)]
                    group["files"] += 1
                    group["bytes"] += length
                    label = extension or "(none)"
                    group["extensions"][label] = group["extensions"].get(label, 0) + 1
                    if extension in LANGUAGE_BY_EXT:
                        language_counts[extension] = language_counts.get(extension, 0) + 1
                    if top:
                        top_files[top] = top_files.get(top, 0) + 1
            except OSError:
                continue
    languages = [
        {"extension": extension, "language": LANGUAGE_BY_EXT[extension], "files": count}
        for extension, count in sorted(language_counts.items(), key=lambda item: (-item[1], item[0]))
    ][:TOP_LANGUAGES]
    census: Dict[str, Any] = {}
    for kind in KIND_ORDER:
        group = kinds[kind]
        ranked = sorted(group["extensions"].items(), key=lambda item: (-item[1], item[0]))[:MAX_CENSUS_EXTENSIONS]
        census[kind] = {"files": group["files"], "bytes": group["bytes"], "extensions": dict(ranked)}
    return {
        "languages": languages, "test_dirs": sorted(test_dirs), "truncated": truncated,
        "size": {"files": files, "bytes": size, "directories": directories},
        "census": census, "top_files": top_files,
    }


def _first(index: Any, patterns: Iterable[str]) -> Optional[str]:
    for pattern in patterns:
        found = index.glob(pattern)
        if found:
            return found[0]
    return None


def _ci_configs(index: Any) -> List[str]:
    found = []
    for label, patterns in CI_CONFIGS:
        actual = _first(index, patterns)
        if actual is not None:
            found.append(label if label.endswith("/") else actual)
    return found


def _build_files(index: Any) -> List[str]:
    found: Set[str] = set()
    for pattern in BUILD_FILES:
        found.update(path for path in index.glob(pattern) if "/" not in path and not index.is_dir(path))
    return sorted(found)


def _top_level(index: Any, root: Path, top_files: Dict[str, int], generated: Set[str]) -> Tuple[List[Dict[str, Any]], bool]:
    dirs: List[Dict[str, Any]] = []
    plain: List[Dict[str, Any]] = []
    for name, is_dir in index.top_level():
        if name in HIDDEN_TOP_LEVEL:
            continue
        if is_dir:
            item: Dict[str, Any] = {"name": name, "type": "dir"}
            if name in VENDOR_DIR_NAMES or name in generated:
                item["generated"] = True
            else:
                item["files"] = top_files.get(name, 0)
            dirs.append(item)
        else:
            try:
                length = (root / name).stat().st_size
            except OSError:
                length = 0
            plain.append({"name": name, "type": "file", "bytes": length})
    combined = dirs + plain
    return combined[:MAX_TOP_LEVEL], len(combined) > MAX_TOP_LEVEL


def _docs(index: Any, top_files: Dict[str, int]) -> Dict[str, Any]:
    directories = []
    for name in DOC_DIR_NAMES:
        found = index.lookup(name)
        if found is not None and found[1] and "/" not in found[0]:
            directories.append(found[0])
    readme = next((path for path in index.glob("readme*") if not index.is_dir(path)), None)
    return {"directories": directories, "readme": readme, "files": sum(top_files.get(name, 0) for name in directories)}


def discover(target: Any) -> Dict[str, Any]:
    """Facts about the project at ``target``; read-only, deterministic and JSON-serialisable."""
    path = Path(target).resolve()
    if not path.is_dir():
        raise WfError("target folder not found: %s" % target)
    root = _Root(path)
    index = build_index(path, VENDOR_DIR_NAMES)
    custom, problems = load_custom_detectors(path)
    stacks, pruned_names = detect_stacks(merge_registry(BUILTIN_DETECTORS, custom), index, path, problems)
    protected: Set[str] = set()
    for stack in stacks:
        protected.update(stack["protected_paths"])
    protected.update(gitignore_dirs(root))
    protected = {item for item in protected if item.rstrip("/") not in METHOD_DIRS}
    scan = scan_tree(path, [item.rstrip("/") for item in protected], MAX_FILES_SCANNED, pruned_names)
    exclude = set(_managed_paths(path))
    exclude.add(".github/hooks/agent-workflow.json")
    top_level, top_truncated = _top_level(index, path, scan["top_files"], {item.rstrip("/") for item in protected})
    warnings = list(problems)
    if scan["truncated"]:
        warnings.append("the scan stopped at %d files: counts and test folders are partial" % MAX_FILES_SCANNED)
    if index.truncated:
        warnings.append("the marker index was cut at its entry limit: detectors only saw the shallow levels")
    result: Dict[str, Any] = {"schema": SCHEMA, "git": git_facts(path), "stacks": stacks, "protected_paths": sorted(protected)}
    result["ai_files"] = find_ai_files(root, exclude)
    for key in ("languages", "test_dirs", "truncated", "size", "census"):
        result[key] = scan[key]
    result["top_level"] = top_level
    result["top_level_truncated"] = top_truncated
    result["ci"] = _ci_configs(index)
    result["build_files"] = _build_files(index)
    result["docs"] = _docs(index, scan["top_files"])
    result["custom_detectors"] = {
        "file": DETECTORS_FILE if (path / DETECTORS_FILE).exists() else None,
        "loaded": [entry["id"] for entry in custom],
        "problems": list(problems),
    }
    result["warnings"] = warnings
    return result


__all__ = [
    "BUILTIN_DETECTORS", "METHOD_DIRS", "VENDOR_DIR_NAMES", "detect_stacks", "discover", "file_kind", "find_ai_files", "git_facts",
    "gitignore_dirs", "managed_paths", "render_context", "render_report", "scan_tree",
]
