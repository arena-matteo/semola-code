"""Test-result parsing for ``wf run-suite`` (JUnit XML and Visual Studio TRX). Parse only: nothing is executed."""
from __future__ import annotations

import hashlib
import os
import re
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Sequence, Set, Tuple

from wflib.common import WORKFLOW_DIR, STATE_DIR, WfError, git_available, run_git
from wflib.scf_common import bullet_list

MAX_FILES = 20000
TREE_SKIP = {".git", WORKFLOW_DIR, STATE_DIR, "__pycache__"}
TRX_PASS = {"passed", "passedbutrunaborted", "completed"}
TRX_SKIP = {"notexecuted", "skipped", "inconclusive", "notrunnable", "pending"}


def _local(tag: Any) -> str:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _load_xml(path: Path) -> ET.Element:
    try:
        data = path.read_bytes()
    except OSError as error:
        raise WfError("cannot read %s: %s" % (path, error)) from error
    if re.search(rb"<!ENTITY", data, re.IGNORECASE):
        raise WfError("%s declares XML entities; result files with entity declarations are not accepted" % path.name)
    try:
        return ET.fromstring(data)
    except ET.ParseError as error:
        raise WfError("%s is not well-formed XML: %s" % (path.name, error)) from error


def parse_junit(path: Path) -> List[Tuple[str, str]]:
    """``(id, status)`` for every ``<testcase>``; ids are ``classname::name`` (or ``name``)."""
    root = _load_xml(path)
    if _local(root.tag) not in ("testsuites", "testsuite"):
        raise WfError("%s is not a JUnit XML file (root element <%s>)" % (path.name, _local(root.tag)))
    tests: List[Tuple[str, str]] = []
    for element in root.iter():
        if _local(element.tag) != "testcase":
            continue
        classname = (element.get("classname") or "").strip()
        name = (element.get("name") or "").strip()
        identifier = "%s::%s" % (classname, name) if classname and name else (name or classname or "(unnamed)")
        status = "PASS"
        for child in element:
            tag = _local(child.tag)
            if tag in ("failure", "error"):
                status = "FAIL"
                break
            if tag == "skipped":
                status = "SKIP"
        tests.append((identifier, status))
    return tests


def _trx_results(node: ET.Element) -> List[Tuple[ET.Element, bool]]:
    """Leaf ``UnitTestResult`` elements; data-driven parents are replaced by their inner results."""
    found: List[Tuple[ET.Element, bool]] = []
    for child in node:
        if _local(child.tag) == "UnitTestResult":
            inner = [
                grand for holder in child if _local(holder.tag) == "InnerResults"
                for grand in holder if _local(grand.tag) == "UnitTestResult"
            ]
            if inner:
                found.extend((item, True) for item in inner)
            else:
                found.append((child, False))
        else:
            found.extend(_trx_results(child))
    return found


def parse_trx(path: Path) -> List[Tuple[str, str]]:
    """``(id, status)`` for every ``UnitTestResult`` joined with its ``UnitTest`` class and method."""
    root = _load_xml(path)
    if _local(root.tag) != "TestRun":
        raise WfError("%s is not a TRX file (root element <%s>)" % (path.name, _local(root.tag)))
    definitions: Dict[str, Tuple[str, str]] = {}
    for element in root.iter():
        if _local(element.tag) != "UnitTest":
            continue
        method = next((child for child in element if _local(child.tag) == "TestMethod"), None)
        if method is not None:
            class_name = (method.get("className") or "").split(",")[0].strip()
            definitions[element.get("id") or ""] = (class_name, method.get("name") or element.get("name") or "")
    tests: List[Tuple[str, str]] = []
    for result, inner in _trx_results(root):
        test_name = (result.get("testName") or "").strip()
        definition = definitions.get(result.get("testId") or "")
        if definition:
            class_name, method_name = definition
            name = test_name if inner and test_name else method_name
            identifier = "%s::%s" % (class_name, name) if class_name else name
        else:
            identifier = test_name or "(unnamed)"
        outcome = (result.get("outcome") or "").strip().lower()
        status = "PASS" if outcome in TRX_PASS else "SKIP" if outcome in TRX_SKIP else "FAIL"
        tests.append((identifier, status))
    return tests


def resolve_duplicates(tests: Sequence[Tuple[str, str]], dedupe: bool) -> List[Tuple[str, str]]:
    """Unique ids: duplicates are an error unless ``dedupe`` suffixes later occurrences ``#2``, ``#3``..."""
    counts = Counter(identifier for identifier, _ in tests)
    duplicated = sorted(identifier for identifier, count in counts.items() if count > 1)
    if not duplicated:
        return list(tests)
    if not dedupe:
        raise WfError(
            "duplicate test ids (pass --dedupe to suffix them #2, #3, ...):\n%s"
            % bullet_list(["%s (x%d)" % (identifier, counts[identifier]) for identifier in duplicated])
        )
    used: Set[str] = set(counts)
    seen: Dict[str, int] = {}
    unique: List[Tuple[str, str]] = []
    for identifier, status in tests:
        seen[identifier] = seen.get(identifier, 0) + 1
        if seen[identifier] == 1:
            unique.append((identifier, status))
            continue
        number = seen[identifier]
        while "%s#%d" % (identifier, number) in used:
            number += 1
        renamed = "%s#%d" % (identifier, number)
        used.add(renamed)
        unique.append((renamed, status))
    return unique


def executed_at(files: Sequence[Path]) -> str:
    """UTC time of the newest result file: parsing is not executing, so the run time is the file time."""
    newest = max(path.stat().st_mtime for path in files)
    return datetime.fromtimestamp(newest, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _dirty(root: Path) -> bool:
    result = run_git(root, "status", "--porcelain", "-z", "-uall", timeout=120)
    if result is None or result[0] != 0:
        return False
    tokens = result[1].split("\0")
    index = 0
    while index < len(tokens):
        token = tokens[index]
        index += 1
        if len(token) < 4:
            continue
        if token[0] in "RC":
            index += 1
        name = token[3:]
        if not name.startswith((WORKFLOW_DIR + "/", STATE_DIR + "/")):
            return True
    return False


def workspace_ref(root: Path) -> str:
    """``git:<HEAD>[+dirty]`` inside a git work tree with commits, else ``tree:<sha256 of the sorted file list>``."""
    if git_available(root):
        head = run_git(root, "rev-parse", "HEAD")
        if head and head[0] == 0 and head[1].strip():
            return "git:%s%s" % (head[1].strip(), "+dirty" if _dirty(root) else "")
    names: List[str] = []
    for current, directories, files in os.walk(str(root)):
        directories[:] = sorted(item for item in directories if item not in TREE_SKIP)
        for name in files:
            names.append((Path(current) / name).relative_to(root).as_posix())
        if len(names) > MAX_FILES:
            raise WfError("more than %d files: pass --workspace-ref explicitly" % MAX_FILES)
    digest = hashlib.sha256("\n".join(sorted(names)).encode("utf-8")).hexdigest()
    return "tree:%s" % digest


def build_run(
    *, phase: str, suite_id: str, command: str, tests: Sequence[Tuple[str, str]], executed: str, reference: str
) -> Dict[str, Any]:
    """The run file read by ``certify_change.py`` (see change-assurance, section C4)."""
    return {
        "phase": phase,
        "suite_id": suite_id,
        "command": command,
        "executed_at": executed,
        "workspace_ref": reference,
        "tests": [{"id": identifier, "status": status} for identifier, status in tests],
    }
