"""Matching engine of the detector registry (standard library only, Python >= 3.9).

A detector entry is plain data (the built-in table lives in ``inst_registry``; users add entries in
``.agent-workflow/detectors.json``). Nothing here executes anything: entries are matched against an in-memory
index of the folder tree, and a few small, named text files may be read (never binary content).

Entry fields (all but ``id`` and ``markers`` are optional)::

    id              short identifier of the project type
    label           human readable name
    markers         globs relative to the project root; the entry matches when at least ``min_matches`` of them
                    match something (a file or a folder; a trailing slash means folders only)
    min_matches     default 1
    evidence        more globs, listed as evidence when they exist (not needed for the match)
    protected_paths generated or protected folders (or files): listed when they exist; a pattern that starts
                    with a double-star segment and names one folder is pruned from the scan at any depth
    checks          suggested checks: id, command, confidence (high|medium|low), note
    when            built-in entries only: a condition that must also hold
    vars            built-in entries only: named values used as {name} placeholders in commands and notes

Glob syntax: ``*`` and ``?`` stay inside one path segment, a ``**`` segment spans any number of segments,
``[abc]`` is a character class; matching is case-insensitive and always relative to the project root.

Conditions (built-in entries): ``exists`` (glob or list), ``count`` (paths with equals/at_least/at_most), ``text``
(files with ``contains`` or ``regex``), ``var`` (with optional equals/contains), ``all``, ``any``, ``not``.
Variables (built-in entries): ``first`` (the first rule whose condition holds), ``labels`` (labels of the rules that
hold), ``json`` (a string value of a JSON file) and ``find`` (the first path matching globs and predicates).
When several checks of an entry share an id, the first one whose condition holds is the one reported.
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from wflib.common import STATE_DIR
from wflib.inst_fs import is_link_like, read_limited

MARKER_DEPTH = 5
MARKER_MAX_ENTRIES = 12000
TEXT_LIMIT = 262144
PROJECT_FILE_LIMIT = 65536
MAX_EVIDENCE = 12
MAX_TEXT_FILES = 20
MAX_GLOB_LENGTH = 200
MAX_SEGMENT_LENGTH = 100
MAX_LIST_ITEMS = 30
MAX_CUSTOM_DETECTORS = 50
MAX_TEXT_FIELD = 300
MAX_COMMAND = 500
MAX_DETECTORS_BYTES = 262144
DETECTORS_FILE = STATE_DIR + "/detectors.json"
DETECTORS_VERSION = 1
CONFIDENCES = ("high", "medium", "low")

_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$")
_VAR_RE = re.compile(r"^[a-z][a-z0-9_]*$")
_PLACEHOLDER_RE = re.compile(r"\{([a-z][a-z0-9_]*)\}")
_DRIVE_RE = re.compile(r"^[A-Za-z]:")
_CUSTOM_KEYS = frozenset({"id", "label", "markers", "min_matches", "evidence", "protected_paths", "checks"})
_CUSTOM_CHECK_KEYS = frozenset({"id", "command", "confidence", "note"})
_BUILTIN_KEYS = _CUSTOM_KEYS | {"when", "vars"}
_BUILTIN_CHECK_KEYS = _CUSTOM_CHECK_KEYS | {"when"}


# --------------------------------------------------------------------------- globs

def _match_segments(pattern: Sequence[str], i: int, path: Sequence[str], j: int) -> bool:
    while i < len(pattern):
        segment = pattern[i]
        if segment == "**":
            if i == len(pattern) - 1:
                return j < len(path)
            return any(_match_segments(pattern, i + 1, path, k) for k in range(j, len(path) + 1))
        if j >= len(path) or not fnmatch.fnmatchcase(path[j], segment):
            return False
        i += 1
        j += 1
    return j == len(path)


class Glob:
    """A case-insensitive glob over relative POSIX paths (see the module docstring); ``ValueError`` when unusable."""

    __slots__ = ("text", "segments", "dir_only", "literal", "basename")

    def __init__(self, pattern: Any) -> None:
        if not isinstance(pattern, str):
            raise ValueError("a glob must be text, got %r" % (pattern,))
        text = pattern.strip().replace("\\", "/")
        if not text or len(text) > MAX_GLOB_LENGTH:
            raise ValueError("a glob needs 1 to %d characters" % MAX_GLOB_LENGTH)
        if any(ord(char) < 32 for char in text) or text.startswith("/") or _DRIVE_RE.match(text):
            raise ValueError("a glob must be a relative path without control characters: %r" % pattern)
        parts = [part for part in text.split("/") if part not in ("", ".")]
        if not parts:
            raise ValueError("a glob must name something: %r" % pattern)
        if ".." in parts:
            raise ValueError("a glob must not contain '..': %r" % pattern)
        segments: List[str] = []
        for part in parts:
            if len(part) > MAX_SEGMENT_LENGTH:
                raise ValueError("a glob segment is too long: %r" % pattern)
            if part == "**" and segments and segments[-1] == "**":
                continue
            segments.append(part.lower())
        if segments.count("**") > 2:
            raise ValueError("a glob may use at most two ** segments: %r" % pattern)
        self.dir_only = text.endswith("/")
        self.segments = tuple(segments)
        self.text = "/".join(segments) + ("/" if self.dir_only else "")
        self.literal = not any(char in segment for segment in segments for char in "*?[")
        # "**/<name pattern>" only looks at the last path segment: matched without any recursion
        self.basename: Optional[str] = segments[1] if len(segments) == 2 and segments[0] == "**" else None

    def match(self, path: Sequence[str]) -> bool:
        return _match_segments(self.segments, 0, path, 0)


_GLOBS: Dict[str, Glob] = {}


def compile_glob(pattern: Any) -> Glob:
    key = pattern if isinstance(pattern, str) else repr(pattern)
    cached = _GLOBS.get(key)
    if cached is None:
        cached = Glob(pattern)
        if len(_GLOBS) < 4096:
            _GLOBS[key] = cached
    return cached


def check_glob(pattern: Any) -> Optional[str]:
    """``None`` when ``pattern`` is a usable glob, else the reason."""
    try:
        compile_glob(pattern)
    except ValueError as error:
        return str(error)
    return None


def _as_list(value: Any) -> List[Any]:
    if value is None:
        return []
    return list(value) if isinstance(value, (list, tuple)) else [value]


# --------------------------------------------------------------------------- the folder index

class Index:
    """Case-insensitive, read-only index of the first levels of the project tree (files and folders)."""

    def __init__(self) -> None:
        self._entries: Dict[str, Tuple[str, bool]] = {}
        self._by_depth: Dict[int, List[str]] = {}
        self._cache: Dict[str, List[str]] = {}
        self.truncated = False

    def __len__(self) -> int:
        return len(self._entries)

    def add(self, rel: str, is_dir: bool) -> None:
        low = rel.lower()
        if low in self._entries:
            return
        self._entries[low] = (rel, is_dir)
        self._by_depth.setdefault(low.count("/") + 1, []).append(low)

    def lookup(self, rel: str) -> Optional[Tuple[str, bool]]:
        return self._entries.get(rel.lower())

    def is_dir(self, rel: str) -> bool:
        found = self.lookup(rel)
        return bool(found and found[1])

    def top_level(self) -> List[Tuple[str, bool]]:
        return sorted(self._entries[low] for low in self._by_depth.get(1, []))

    def glob(self, pattern: Any) -> List[str]:
        """Sorted actual paths matching ``pattern`` (folders without a trailing slash); ``[]`` for an unusable glob."""
        try:
            glob = compile_glob(pattern)
        except ValueError:
            return []
        cached = self._cache.get(glob.text)
        if cached is not None:
            return cached
        found: List[str] = []
        if glob.literal:
            hit = self._entries.get("/".join(glob.segments))
            if hit is not None and (hit[1] or not glob.dir_only):
                found.append(hit[0])
        elif glob.basename is not None:
            name_pattern = glob.basename
            plain = not any(char in name_pattern for char in "*?[")
            for low, (actual, is_dir) in self._entries.items():
                if glob.dir_only and not is_dir:
                    continue
                name = low.rpartition("/")[2]
                if name == name_pattern if plain else fnmatch.fnmatchcase(name, name_pattern):
                    found.append(actual)
        else:
            if "**" in glob.segments:
                candidates: Iterable[str] = (low for lows in self._by_depth.values() for low in lows)
            else:
                candidates = self._by_depth.get(len(glob.segments), ())
            for low in candidates:
                actual, is_dir = self._entries[low]
                if glob.dir_only and not is_dir:
                    continue
                if glob.match(low.split("/")):
                    found.append(actual)
        result = sorted(found)
        self._cache[glob.text] = result
        return result

    def display(self, rel: str) -> str:
        """``rel`` with a trailing slash for folders."""
        return rel + "/" if self.is_dir(rel) else rel


def build_index(root: Path, skip_descend: Iterable[str] = ()) -> Index:
    """Breadth-first index of ``root`` (shallow levels first, capped); links are skipped, nothing is read."""
    skip = frozenset(skip_descend)
    index = Index()
    queue: Deque[Tuple[str, str, int]] = deque([(str(root), "", 0)])
    while queue:
        current, rel, depth = queue.popleft()
        try:
            with os.scandir(current) as iterator:
                entries = sorted(iterator, key=lambda item: item.name)
        except OSError:
            continue
        for entry in entries:
            name = entry.name
            child = name if not rel else rel + "/" + name
            try:
                if entry.is_dir(follow_symlinks=False):
                    if is_link_like(entry.path):
                        continue
                    if len(index) >= MARKER_MAX_ENTRIES:
                        index.truncated = True
                        continue
                    index.add(child, True)
                    if depth + 1 < MARKER_DEPTH and name not in skip:
                        queue.append((entry.path, child, depth + 1))
                elif entry.is_file(follow_symlinks=False):
                    if len(index) >= MARKER_MAX_ENTRIES:
                        index.truncated = True
                        continue
                    index.add(child, False)
            except OSError:
                continue
    return index


# --------------------------------------------------------------------------- conditions and variables

class Evaluator:
    """Evaluates the conditions and variables of one built-in entry (read-only; text files are read lazily)."""

    def __init__(self, root: Path, index: Index, variables: Optional[Dict[str, Any]] = None) -> None:
        self.root = root
        self.index = index
        self.specs: Dict[str, Any] = variables or {}
        self._values: Dict[str, str] = {}
        self._active: Set[str] = set()
        self._texts: Dict[Tuple[str, int], str] = {}

    # -- file text
    def text(self, rel: str, limit: int = TEXT_LIMIT) -> str:
        key = (rel.lower(), limit)
        if key not in self._texts:
            data = read_limited(self.root / rel, limit)
            self._texts[key] = "" if "\x00" in data[:4096] else data  # binary content is never used
        return self._texts[key]

    def _files(self, patterns: Any) -> List[str]:
        found: Set[str] = set()
        for pattern in _as_list(patterns):
            found.update(path for path in self.index.glob(pattern) if not self.index.is_dir(path))
        return sorted(found)[:MAX_TEXT_FILES]

    # -- conditions
    def condition(self, node: Any) -> bool:
        if not isinstance(node, dict):
            return False
        if "all" in node:
            return all(self.condition(item) for item in _as_list(node["all"]))
        if "any" in node:
            return any(self.condition(item) for item in _as_list(node["any"]))
        if "not" in node:
            return not self.condition(node["not"])
        if "exists" in node:
            return any(self.index.glob(pattern) for pattern in _as_list(node["exists"]))
        if "count" in node:
            return self._count(node["count"])
        if "text" in node:
            return self._text_holds(node["text"])
        if "var" in node:
            value = self.value(str(node["var"]))
            if "equals" in node:
                return value == str(node["equals"])
            if "contains" in node:
                return str(node["contains"]).lower() in value.lower()
            return bool(value)
        return False

    def _count(self, spec: Any) -> bool:
        if not isinstance(spec, dict):
            return False
        paths: Set[str] = set()
        for pattern in _as_list(spec.get("paths")):
            paths.update(self.index.glob(pattern))
        total = len(paths)
        if "equals" in spec and total != spec["equals"]:
            return False
        if "at_least" in spec and total < spec["at_least"]:
            return False
        return not ("at_most" in spec and total > spec["at_most"])

    def _text_holds(self, spec: Any) -> bool:
        if not isinstance(spec, dict):
            return False
        for rel in self._files(spec.get("files")):
            text = self.text(rel)
            if not text:
                continue
            if "contains" in spec:
                lowered = text.lower()
                if any(str(needle).lower() in lowered for needle in _as_list(spec["contains"])):
                    return True
            if "regex" in spec and re.search(str(spec["regex"]), text, re.IGNORECASE | re.MULTILINE):
                return True
        return False

    # -- variables
    def value(self, name: str) -> str:
        if name in self._values:
            return self._values[name]
        spec = self.specs.get(name)
        if not isinstance(spec, dict) or name in self._active:
            return ""
        self._active.add(name)
        try:
            result = self._compute(spec)
        finally:
            self._active.discard(name)
        self._values[name] = result
        return result

    def expand(self, text: str) -> str:
        """Replace ``{name}`` placeholders that name a variable of this entry."""
        if not self.specs or "{" not in text:
            return text
        return _PLACEHOLDER_RE.sub(lambda match: self.value(match.group(1)) if match.group(1) in self.specs else match.group(0), text)

    def _compute(self, spec: Dict[str, Any]) -> str:
        if "first" in spec:
            for rule in _as_list(spec["first"]):
                if isinstance(rule, (list, tuple)) and len(rule) == 2 and self.condition(rule[0]):
                    return self.expand(str(rule[1]))
            return self.expand(str(spec.get("default", "")))
        if "labels" in spec:
            labels = [str(rule[1]) for rule in _as_list(spec["labels"]) if isinstance(rule, (list, tuple)) and len(rule) == 2 and self.condition(rule[0])]
            return str(spec.get("sep", ", ")).join(labels)
        if "json" in spec:
            return self._json_value(spec)
        if "find" in spec:
            return self._find(spec["find"])
        return ""

    def _json_value(self, spec: Dict[str, Any]) -> str:
        target = spec["json"]
        if not isinstance(target, (list, tuple)) or len(target) != 2:
            return ""
        files = self._files(target[0])
        if not files:
            return ""
        try:
            data: Any = json.loads(self.text(files[0]))
        except ValueError:
            return ""
        for key in str(target[1]).split("."):
            data = data.get(key) if isinstance(data, dict) else None
        if isinstance(data, list) and data and all(isinstance(item, str) for item in data):
            data = "; ".join(data)
        if not isinstance(data, str):
            return ""
        limit = spec.get("limit")
        return data.strip()[:limit] if isinstance(limit, int) and limit > 0 else data.strip()

    def _find(self, spec: Any) -> str:
        if not isinstance(spec, dict):
            return ""
        candidates: List[str] = []
        for pattern in _as_list(spec.get("paths")):
            for path in self.index.glob(pattern):
                if path not in candidates:
                    candidates.append(path)
        names = [str(item).lower() for item in _as_list(spec.get("name_has"))]
        needles = [str(item).lower() for item in _as_list(spec.get("text_has"))]
        for path in sorted(candidates):
            if names or needles:
                base = path.rsplit("/", 1)[-1].lower()
                named = any(item in base for item in names)
                texted = bool(needles) and not self.index.is_dir(path) and any(
                    needle in self.text(path, PROJECT_FILE_LIMIT).lower() for needle in needles)
                if not (named or texted):
                    continue
            if spec.get("parent"):
                return path.rsplit("/", 1)[0] if "/" in path else "."
            return path
        return ""


# --------------------------------------------------------------------------- evaluating an entry

def _dedupe(items: Iterable[str]) -> List[str]:
    return list(dict.fromkeys(items))


def prune_name(pattern: str) -> Optional[str]:
    """The folder name of a ``**/<name>/`` protected pattern (pruned from the scan at any depth), else ``None``."""
    try:
        glob = compile_glob(pattern)
    except ValueError:
        return None
    if glob.dir_only and len(glob.segments) == 2 and glob.segments[0] == "**":
        name = glob.segments[1]
        if not any(char in name for char in "*?["):
            return name
    return None


def _protected(patterns: Iterable[str], index: Index) -> Tuple[List[str], Set[str]]:
    listed: List[str] = []
    names: Set[str] = set()
    for pattern in patterns:
        name = prune_name(pattern)
        if name is not None:
            names.add(name)
        for path in index.glob(pattern):
            listed.append(index.display(path))
    return sorted(set(listed)), names


def match_entry(entry: Dict[str, Any], index: Index, root: Path, templated: bool) -> Optional[Tuple[Dict[str, Any], Set[str]]]:
    """``(stack, names pruned at any depth)`` when ``entry`` matches the project, else ``None``."""
    evaluator = Evaluator(root, index, entry.get("vars") if templated else None)
    matched = 0
    evidence: List[str] = []
    for marker in entry["markers"]:
        found = index.glob(marker)
        if found:
            matched += 1
            evidence.extend(found)
    if matched < int(entry.get("min_matches", 1)):
        return None
    when = entry.get("when") if templated else None
    if when is not None and not evaluator.condition(when):
        return None
    for pattern in entry.get("evidence") or ():
        evidence.extend(index.glob(pattern))
    protected, names = _protected(entry.get("protected_paths") or (), index)
    checks: List[Dict[str, str]] = []
    seen: Set[str] = set()
    for check in entry.get("checks") or ():
        if check["id"] in seen:
            continue
        condition = check.get("when") if templated else None
        if condition is not None and not evaluator.condition(condition):
            continue
        seen.add(check["id"])
        command, note = check["command"], check.get("note", "")
        if templated:
            command, note = evaluator.expand(command), evaluator.expand(note)
        checks.append({"id": check["id"], "command": command.strip(), "confidence": check["confidence"], "note": note.strip()})
    stack = {
        "id": entry["id"],
        "evidence": [index.display(path) for path in _dedupe(evidence)][:MAX_EVIDENCE],
        "protected_paths": protected,
        "checks": checks,
        "source": entry.get("source", "builtin"),
    }
    if entry.get("label"):
        stack["label"] = entry["label"]
    return stack, names


# --------------------------------------------------------------------------- validation

def _text_problem(value: Any, what: str, limit: int, required: bool = False) -> Optional[str]:
    if value is None and not required:
        return None
    if not isinstance(value, str) or (required and not value.strip()):
        return "%s must be non-empty text" % what if required else "%s must be text" % what
    if len(value) > limit:
        return "%s is longer than %d characters" % (what, limit)
    if any(ord(char) < 32 for char in value):
        return "%s must be a single line without control characters" % what
    return None


def _glob_list(entry: Dict[str, Any], key: str, problems: List[str], where: str, required: bool = False) -> List[str]:
    value = entry.get(key)
    if value is None:
        if required:
            problems.append("%s: %s is required" % (where, key))
        return []
    if not isinstance(value, list):
        problems.append("%s: %s must be a list of globs" % (where, key))
        return []
    items: List[str] = []
    for position, item in enumerate(value[:MAX_LIST_ITEMS]):
        reason = check_glob(item)
        if reason:
            problems.append("%s: %s[%d] ignored: %s" % (where, key, position, reason))
        else:
            items.append(item)
    if len(value) > MAX_LIST_ITEMS:
        problems.append("%s: only the first %d items of %s are used" % (where, MAX_LIST_ITEMS, key))
    return items


def _check_condition(node: Any, variables: Dict[str, Any], where: str, problems: List[str], depth: int = 0) -> None:
    if depth > 8 or not isinstance(node, dict) or not node:
        problems.append("%s: a condition must be a small object" % where)
        return
    kinds = [key for key in node if key in ("all", "any", "not", "exists", "count", "text", "var")]
    if len(kinds) != 1:
        problems.append("%s: a condition needs exactly one of all, any, not, exists, count, text, var" % where)
        return
    kind = kinds[0]
    extra = set(node) - {kind} - ({"equals", "contains"} if kind == "var" else set())
    if extra:
        problems.append("%s: unknown condition key(s): %s" % (where, ", ".join(sorted(extra))))
    value = node[kind]
    if kind in ("all", "any"):
        if not isinstance(value, list) or not value:
            problems.append("%s: %s needs a non-empty list" % (where, kind))
            return
        for item in value:
            _check_condition(item, variables, where, problems, depth + 1)
    elif kind == "not":
        _check_condition(value, variables, where, problems, depth + 1)
    elif kind == "exists":
        for pattern in _as_list(value):
            reason = check_glob(pattern)
            if reason:
                problems.append("%s: %s" % (where, reason))
    elif kind == "count":
        if not isinstance(value, dict) or not isinstance(value.get("paths"), list) or not value["paths"]:
            problems.append("%s: count needs paths" % where)
            return
        for pattern in value["paths"]:
            reason = check_glob(pattern)
            if reason:
                problems.append("%s: %s" % (where, reason))
        if not any(isinstance(value.get(key), int) for key in ("equals", "at_least", "at_most")):
            problems.append("%s: count needs equals, at_least or at_most" % where)
    elif kind == "text":
        if not isinstance(value, dict) or not isinstance(value.get("files"), list) or not value["files"]:
            problems.append("%s: text needs files" % where)
            return
        for pattern in value["files"]:
            reason = check_glob(pattern)
            if reason:
                problems.append("%s: %s" % (where, reason))
        if ("contains" in value) == ("regex" in value):
            problems.append("%s: text needs exactly one of contains or regex" % where)
        if "regex" in value:
            try:
                re.compile(str(value["regex"]))
            except re.error as error:
                problems.append("%s: bad regex: %s" % (where, error))
    elif kind == "var":
        if value not in variables:
            problems.append("%s: unknown variable %r" % (where, value))


def _check_variable(name: str, spec: Any, variables: Dict[str, Any], problems: List[str]) -> None:
    where = "vars.%s" % name
    if not isinstance(spec, dict) or not _VAR_RE.match(name):
        problems.append("%s: a variable is an object with a lowercase name (letters, digits, underscore)" % where)
        return
    kinds = [key for key in spec if key in ("first", "labels", "json", "find")]
    if len(kinds) != 1:
        problems.append("%s: needs exactly one of first, labels, json, find" % where)
        return
    kind = kinds[0]
    if kind in ("first", "labels"):
        rules = spec[kind]
        if not isinstance(rules, list) or not rules:
            problems.append("%s: %s needs a non-empty list of [condition, text] pairs" % (where, kind))
            return
        for rule in rules:
            if not isinstance(rule, list) or len(rule) != 2 or not isinstance(rule[1], str):
                problems.append("%s: every rule is a [condition, text] pair" % where)
                continue
            _check_condition(rule[0], variables, where, problems)
            _check_placeholders(rule[1], variables, where, problems)
    elif kind == "json":
        target = spec["json"]
        if not (isinstance(target, list) and len(target) == 2 and all(isinstance(item, str) for item in target)):
            problems.append("%s: json needs [file, dotted.path]" % where)
        elif check_glob(target[0]):
            problems.append("%s: bad file glob" % where)
    else:
        found = spec["find"]
        if not isinstance(found, dict) or not isinstance(found.get("paths"), list) or not found["paths"]:
            problems.append("%s: find needs paths" % where)
        else:
            for pattern in found["paths"]:
                reason = check_glob(pattern)
                if reason:
                    problems.append("%s: %s" % (where, reason))


def _check_placeholders(text: str, variables: Dict[str, Any], where: str, problems: List[str]) -> None:
    for name in _PLACEHOLDER_RE.findall(text):
        if name not in variables:
            problems.append("%s: placeholder {%s} names no variable" % (where, name))


def validate_entry(raw: Any, builtin: bool = False, position: Optional[int] = None) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """``(normalised entry or None, problems)``. A custom entry keeps what is usable and reports the rest."""
    label = "detectors[%d]" % position if position is not None else "detector"
    if not isinstance(raw, dict):
        return None, ["%s is not an object" % label]
    problems: List[str] = []
    identifier = raw.get("id")
    if not isinstance(identifier, str) or not _ID_RE.match(identifier):
        return None, ["%s: id must be 1-40 letters, digits, '.', '_' or '-' (starting with a letter or digit)" % label]
    where = "%s (%s)" % (label, identifier)
    allowed = _BUILTIN_KEYS if builtin else _CUSTOM_KEYS
    unknown = sorted(set(raw) - allowed)
    if unknown:
        problems.append("%s: unsupported field(s) ignored: %s" % (where, ", ".join(str(key) for key in unknown)))
    markers = _glob_list(raw, "markers", problems, where, required=True)
    declared = raw.get("markers")
    if not isinstance(declared, list) or not declared or len(markers) != min(len(declared), MAX_LIST_ITEMS):
        if isinstance(declared, list):
            problems.append("%s: the detector is ignored (markers must be a non-empty list of usable globs)" % where)
        return None, problems
    minimum = raw.get("min_matches", 1)
    if isinstance(minimum, bool) or not isinstance(minimum, int) or not 1 <= minimum <= len(markers):
        return None, problems + ["%s: min_matches must be an integer from 1 to the number of markers (%d)" % (where, len(markers))]
    entry: Dict[str, Any] = {"id": identifier, "markers": markers, "min_matches": minimum}
    reason = _text_problem(raw.get("label"), "label", MAX_TEXT_FIELD)
    if reason:
        problems.append("%s: %s (ignored)" % (where, reason))
    elif raw.get("label") is not None:
        entry["label"] = raw["label"]
    entry["evidence"] = _glob_list(raw, "evidence", problems, where)
    entry["protected_paths"] = _glob_list(raw, "protected_paths", problems, where)
    entry["checks"] = _validate_checks(raw.get("checks"), builtin, problems, where, raw.get("vars") if builtin else None)
    if builtin:
        variables = raw.get("vars") or {}
        if not isinstance(variables, dict):
            problems.append("%s: vars must be an object" % where)
            variables = {}
        for name, spec in variables.items():
            _check_variable(name, spec, variables, problems)
        if variables:
            entry["vars"] = variables
        if raw.get("when") is not None:
            _check_condition(raw["when"], variables, where, problems)
            entry["when"] = raw["when"]
        for text in [entry.get("label", "")] + [check["command"] + " " + check.get("note", "") for check in entry["checks"]]:
            _check_placeholders(text, variables, where, problems)
    return entry, problems


def _validate_checks(value: Any, builtin: bool, problems: List[str], where: str, variables: Any) -> List[Dict[str, Any]]:
    if value is None:
        return []
    if not isinstance(value, list):
        problems.append("%s: checks must be a list" % where)
        return []
    allowed = _BUILTIN_CHECK_KEYS if builtin else _CUSTOM_CHECK_KEYS
    checks: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    for position, raw in enumerate(value[:MAX_LIST_ITEMS]):
        spot = "%s: checks[%d]" % (where, position)
        if not isinstance(raw, dict):
            problems.append("%s ignored: not an object" % spot)
            continue
        identifier = raw.get("id")
        if not isinstance(identifier, str) or not _ID_RE.match(identifier):
            problems.append("%s ignored: id must be 1-40 letters, digits, '.', '_' or '-'" % spot)
            continue
        reason = _text_problem(raw.get("command"), "command", MAX_COMMAND, required=True)
        if reason is None and "`" in raw["command"]:
            reason = "command must not contain backticks"
        reason = reason or _text_problem(raw.get("note"), "note", MAX_TEXT_FIELD)
        if reason:
            problems.append("%s ignored: %s" % (spot, reason))
            continue
        confidence = raw.get("confidence", "low")
        if confidence not in CONFIDENCES:
            problems.append("%s ignored: confidence must be one of %s" % (spot, ", ".join(CONFIDENCES)))
            continue
        if identifier in seen and not builtin:
            problems.append("%s ignored: duplicate check id %r" % (spot, identifier))
            continue
        seen.add(identifier)
        extra = sorted(set(raw) - allowed)
        if extra:
            problems.append("%s: unsupported field(s) ignored: %s" % (spot, ", ".join(str(key) for key in extra)))
        check: Dict[str, Any] = {"id": identifier, "command": raw["command"], "confidence": confidence, "note": raw.get("note") or ""}
        if builtin and raw.get("when") is not None:
            _check_condition(raw["when"], variables if isinstance(variables, dict) else {}, spot, problems)
            check["when"] = raw["when"]
        checks.append(check)
    if len(value) > MAX_LIST_ITEMS:
        problems.append("%s: only the first %d checks are used" % (where, MAX_LIST_ITEMS))
    return checks


def validate_registry(entries: Sequence[Dict[str, Any]]) -> List[str]:
    """Problems of a table of built-in entries (empty when it is sound); used by the tests."""
    problems: List[str] = []
    seen: Set[str] = set()
    for position, raw in enumerate(entries):
        entry, found = validate_entry(raw, builtin=True, position=position)
        problems.extend(found)
        if entry is not None:
            if entry["id"] in seen:
                problems.append("duplicate detector id %s" % entry["id"])
            seen.add(entry["id"])
    return problems


# --------------------------------------------------------------------------- the user's detectors file

def load_custom_detectors(root: Any) -> Tuple[List[Dict[str, Any]], List[str]]:
    """``(entries, problems)`` from ``.agent-workflow/detectors.json``; never raises, never executes anything."""
    path = Path(root) / DETECTORS_FILE
    try:
        if not os.path.lexists(str(path)):
            return [], []
        return _read_detectors(path)
    except Exception as error:  # a broken user file must never stop the discovery
        return [], ["%s could not be processed (%s: %s); it is ignored" % (DETECTORS_FILE, type(error).__name__, error)]


def _read_detectors(path: Path) -> Tuple[List[Dict[str, Any]], List[str]]:
    if is_link_like(path) or is_link_like(path.parent) or not path.is_file():
        return [], ["%s is not a regular file (or is reached through a link); it is ignored" % DETECTORS_FILE]
    if path.stat().st_size > MAX_DETECTORS_BYTES:
        return [], ["%s is larger than %d KB; it is ignored" % (DETECTORS_FILE, MAX_DETECTORS_BYTES // 1024)]
    try:
        data = json.loads(path.read_bytes().decode("utf-8-sig"))
    except (OSError, UnicodeDecodeError, ValueError) as error:
        return [], ["%s is not valid JSON (%s); it is ignored" % (DETECTORS_FILE, error)]
    if not isinstance(data, dict):
        return [], ["%s must be a JSON object with \"version\" and \"detectors\"; it is ignored" % DETECTORS_FILE]
    if data.get("version") != DETECTORS_VERSION:
        return [], ["%s: unsupported version %r (this tool understands %d); it is ignored" % (DETECTORS_FILE, data.get("version"), DETECTORS_VERSION)]
    raw_entries = data.get("detectors")
    if not isinstance(raw_entries, list):
        return [], ["%s: \"detectors\" must be a list; it is ignored" % DETECTORS_FILE]
    problems: List[str] = []
    entries: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    for position, raw in enumerate(raw_entries):
        if len(entries) >= MAX_CUSTOM_DETECTORS:
            problems.append("%s: only the first %d detectors are used" % (DETECTORS_FILE, MAX_CUSTOM_DETECTORS))
            break
        entry, found = validate_entry(raw, builtin=False, position=position)
        problems.extend("%s: %s" % (DETECTORS_FILE, item) for item in found)
        if entry is None:
            continue
        if entry["id"] in seen:
            problems.append("%s: detectors[%d]: duplicate id %r ignored" % (DETECTORS_FILE, position, entry["id"]))
            continue
        seen.add(entry["id"])
        entry["source"] = "custom"
        entries.append(entry)
    return entries, problems


def merge_registry(builtin: Sequence[Dict[str, Any]], custom: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Built-in entries followed by the custom ones; a custom entry with a built-in id replaces it in place."""
    replacements = {entry["id"]: entry for entry in custom}
    merged = [replacements.pop(entry["id"], entry) for entry in builtin]
    merged.extend(entry for entry in custom if entry["id"] in replacements)
    return merged
